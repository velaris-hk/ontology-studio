import { randomUUID } from 'node:crypto'
import type { Job } from './studio-jobs.ts'
import type { Pool, DB } from './db.ts'
import { sendNotice } from './notify.ts'
import { unlock } from './local-secrets.ts'
import { ensure, Problem } from './shared.ts'
import { fingerprint, assertSafe } from './implementation.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { jobAccess } from './access.ts'
import { checkRequest } from './permissions.ts'
import { z } from 'zod'
import type { DirectBot } from './job-feishu.ts'

export const topics = ['progress', 'question', 'failure', 'completion'] as const
type Topic = (typeof topics)[number]
const captions: Record<Topic, string> = {
  progress: '任务进度',
  question: '等待答复',
  failure: '任务异常',
  completion: '任务完成',
}
export async function queueDelivery(tx: DB, j: Job, seq: string) {
  if (j.state === 'superseded') return
  const event: Topic =
    j.state === 'waiting'
      ? 'question'
      : j.state === 'failed' || j.state === 'retrying'
        ? 'failure'
        : j.state === 'done'
          ? 'completion'
          : 'progress'
  // Notify on phase changes. Keep individual Helix steps in the in-app timeline.
  if (event === 'progress') {
    const [last] =
      await tx`select phase,state from studio_job_events where space=${j.space} and job=${j.id} and seq<${seq} order by seq desc limit 1`
    if (last?.phase === j.phase && ['running', 'queued'].includes(last.state)) return
  }
  await tx`insert into studio_deliveries(space,job,seq,event,version,channel)
 select space,${j.id},${seq},${event},version,unnest(case when direct then array_append(channels,null::uuid) else channels end)
 from studio_subscriptions where space=${j.space} and issuer=${j.issuer} and member=${j.member} and author=${j.author} and ${event}=any(events)
 on conflict do nothing`
}
export const recipientKey = (bot: DirectBot, open: string) => fingerprint([bot.app, bot.tenant, open])
export const threadKey = (bot: DirectBot, chat: string, message: string) =>
  fingerprint([bot.app, bot.tenant, chat, message])
function content(j: Job, event: Topic, phase: string, message: string, privateChat: boolean) {
  const subject = '本体工作室 · ' + captions[event]
  const ref = '任务 ' + j.id.slice(0, 8)
  // Shared endpoints get no source text, user prompts, engine exceptions, questions or reply capabilities.
  const summary =
    event === 'question'
      ? '请在工作室查看待确认问题。'
      : event === 'failure'
        ? '执行遇到异常，请查看任务记录。'
        : event === 'completion'
          ? '结果已就绪，请在工作室查看。'
          : message
  let body = subject + '\n' + ref + ' · ' + summary
  if (privateChat && event === 'question' && j.question) {
    const q = j.question
    const guide =
      q.kind === 'confirm'
        ? '引用本消息回复「确认」继续验证。修改方案请回工作室。'
        : q.kind === 'clarify'
          ? '请引用本消息补充业务条件。'
          : '引用本消息，按顺序每行回复一项。'
    const question = [q.message, ...(q.prompts ?? [])].join('\n')
    if (Buffer.byteLength(question) < 12000)
      body = [subject, ref, question, guide, '回复不会送审或发布。'].join('\n')
    assertSafe(body)
  }
  return { subject, body, payload: { event: 'studio.' + event, task: j.id, phase, subject } }
}
async function claimDelivery(db: Pool) {
  const token = randomUUID()
  const [d] =
    await db`update studio_deliveries set status='sending',claim=${token},attempts=attempts+1,due_at=clock_timestamp()+interval '90 seconds'
 where (space,id)=(select space,id from studio_deliveries where status in ('queued','sending') and due_at<=clock_timestamp() order by seq,created_at for update skip locked limit 1)
 returning *`
  return d
}
export async function sendNext(db: Pool, c: Connection | null, bot?: DirectBot, transport = sendNotice) {
  const d = await claimDelivery(db)
  if (!d) return false
  let receipt = '发送失败',
    status = 'failed',
    thread: string | null = null
  try {
    // A crash on the final attempt has an unknown outcome. Require an explicit retry.
    if (d.attempts > 4) throw new Problem(502, '投递回执超时')
    const [j] = await db<Job[]>`select * from studio_jobs where space=${d.space} and id=${d.job}`
    const [r] = await db`select p.*,e.message,e.phase,e.state,n.kind,n.sealed,n.demo,n.enabled,
   (select max(seq)::text from studio_job_events where space=p.space and job=${d.job}) latest
   from studio_subscriptions p join studio_job_events e on e.space=p.space and e.seq=${d.seq} and e.job=${d.job}
   left join notice_channels n on n.space=p.space and n.id=${d.channel}
   where p.space=${d.space} and p.issuer=${j.issuer} and p.member=${j.member} and p.author=${j.author} and p.version=${d.version}`
    ensure(r && j.state !== 'superseded' && (d.channel ? r.enabled : r.direct), '渠道已关闭或设置已变更', 403)
    if (d.event === 'question') ensure(j.state === 'waiting' && r.latest === String(d.seq), '问题已结束', 403)
    if (d.event === 'progress' && ['done', 'waiting', 'failed'].includes(j.state))
      throw new Problem(403, '已有后续进展')
    if (d.event === 'failure' && !['retrying', 'failed'].includes(j.state)) throw new Problem(403, '异常已处理')
    await hostRequest.run({}, async () => {
      const a = await jobAccess(db, c, d.space, j)
      checkRequest(a.view.current, '/api/center/jobs')
    })
    // A directory lookup can outlive a revocation, a decision or a subscription edit.
    const [valid] = await db`select 1 from studio_jobs j join studio_subscriptions p
    on p.space=j.space and p.member=j.member and p.issuer=j.issuer and p.author=j.author
    where j.space=${d.space} and j.id=${d.job} and p.version=${d.version} and (j.state=${j.state} or (${d.event}='progress' and j.state in ('queued','running')))
    and j.grant_id is not distinct from ${j.grant_id ?? null}::uuid
    and (j.grant_id is null or exists(select 1 from studio_grants g where g.space=j.space and g.id=j.grant_id and g.revoked_at is null and g.expires_at>clock_timestamp()))
    and (${d.channel}::uuid is null or exists(select 1 from notice_channels n where n.space=j.space and n.id=${d.channel} and n.enabled))
    and (${d.event}<>'question' or ${d.seq}=(select max(seq) from studio_job_events where space=j.space and job=j.id))`
    ensure(valid, '投递条件已变化', 403)
    const { subject, body, payload } = content(j, d.event, r.phase, r.message, !d.channel)
    if (d.channel) {
      receipt = await transport(
        { id: d.id, channel: d.channel, kind: r.kind, demo: r.demo, sealed: r.sealed },
        subject,
        body,
        payload,
      )
    } else {
      ensure(bot && bot.space === j.space, '飞书应用不可用', 503)
      const target = z
        .object({ open: z.string(), chat: z.string() })
        .parse(await unlock('job-dm/' + r.recipient_hash, r.recipient))
      ensure(recipientKey(bot, target.open) === r.recipient_hash, '绑定已变更', 403)
      const ack = await bot.send(target.open, body, d.id)
      ensure(ack.chat === target.chat && ack.id, '私聊回执不匹配', 403)
      thread = threadKey(bot, ack.chat, ack.id)
      receipt = bot.demo ? '本机演练 · 私聊已接收' : '飞书应用已接收'
    }
    status = 'sent'
  } catch (e) {
    if (e instanceof Problem && e.status === 403) {
      status = 'canceled'
      receipt = e.message === '已有后续进展' ? '任务已有后续进展' : '授权、订阅或任务状态已变化'
    } else if (d.attempts < 4) {
      status = 'queued'
      receipt = '等待重新投递'
    }
  }
  await db`update studio_deliveries set status=${status},receipt=${receipt},thread=${thread},claim=null,
   due_at=clock_timestamp()+make_interval(secs=>${[5, 15, 45][d.attempts - 1] ?? 0})
   where space=${d.space} and id=${d.id} and claim=${d.claim}`
  return true
}
export function startDelivery(db: Pool, c: Connection | null, bot?: DirectBot) {
  let closed = false,
    timer: NodeJS.Timeout
  async function pump() {
    const more = await sendNext(db, c, bot).catch(() => false)
    if (!closed) timer = setTimeout(() => void pump(), more ? 50 : 1100)
  }
  void pump()
  return () => {
    closed = true
    clearTimeout(timer)
  }
}

import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { authority, locallyAllowed, requireDuty } from './org-access.ts'
import { dispatchRoles } from '../examples/dispatch.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { allow, roster } from '../integrations/zhimai/runtime.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import type { Message, Policy } from '../examples/dispatch.ts'
import { lock } from './catalog.ts'
import { writeIn, audit, type Pool, type DB } from './db.ts'
import { ensure, type Actor } from './shared.ts'
import { seal } from './local-secrets.ts'
import { checkSchedule, move, newChannel, publish } from './notice-schema.ts'
import { details, handle, tickTickets } from './tickets.ts'
import { sendDue } from './notify.ts'
import { viaAgent } from './ticket-gateway.ts'

const idInput = z.strictObject({ id: z.uuid() })
async function board(db: DB, s: string, a: Actor) {
  const admin = a.role === 'owner',
    post = a.post ?? null
  const tickets = await db`select t.*,p.version,p.config->>'subject' as subject,a.kind,f.node,f.title,
 (select count(*)::int from proof_impacts i join runs r on (r.space,r.id)=(i.space,i.run_id)
 where i.space=t.space and i.alert=t.alert and r.entry=t.entry) as total
 from incident_tickets t join notice_policies p on (p.space,p.id)=(t.space,t.policy)
 join proof_alerts a on (a.space,a.id)=(t.space,t.alert) join proof_feeds f on (f.space,f.id)=(a.space,a.feed)
 where t.space=${s} and (${post}::text is null or t.entry='native' and t.handler=${post})
 order by (t.closed_at is null) desc,t.changed_at desc`
  if (!admin) {
    const access = await authority(db, s)
    return {
      tickets: post
        ? tickets.filter((t) => locallyAllowed(access, post, t.escalated ? 'escalate' : 'handle', 'native'))
        : tickets,
      channels: [],
      policies: [],
      feeds: [],
      log: [],
    }
  }
  const channels =
    await db`select id,title,kind,demo,enabled from notice_channels where space=${s} order by created_at`
  const policies = await db`select * from (select distinct on(scope,entry) id,version,author,published_at,config
 from notice_policies where space=${s} order by scope,entry,version desc) p order by published_at desc`
  const feeds =
    await db`select id,title,node,(config->>'demo')::boolean as demo from proof_feeds where space=${s} order by node,title`
  const log =
    await db`select q.id,q.channel,q.payload,q.status,q.attempts,q.due_at,q.last_error,q.receipt,q.created_at,q.sent_at,
 (select jsonb_agg(jsonb_build_object('attempt',a.attempt,'state',a.state,'message',a.message,'at',a.created_at) order by a.attempt)
 from notice_attempts a where a.space=q.space and a.notice=q.id) as history
 from notice_queue q where q.space=${s} order by (q.status='failed') desc,q.created_at desc limit 200`
  return { tickets, channels, policies, feeds, log }
}

async function savePolicy(tx: DB, s: string, actor: string, input: unknown) {
  const { config: cfg, previous } = publish.parse(input)
  checkSchedule(cfg)
  const [prior] =
    await tx`select version from notice_policies where space=${s} and scope=${cfg.scope} and entry=${cfg.entry} order by version desc limit 1`
  ensure((prior?.version ?? 0) === previous, '策略版本已变化，请重新载入')
  const [f] = await tx`select config from proof_feeds where space=${s} and id::text=${cfg.scope}`
  ensure(cfg.scope === '*' || f, '来源不存在', 404)
  const ids = [...new Set([cfg, ...cfg.stages].flatMap((t) => t.channels))]
  const channels =
    await tx`select id,enabled,demo from notice_channels where space=${s} and id=any(${tx.array(ids)}::uuid[])`
  ensure(
    channels.length === ids.length && (!cfg.enabled || channels.every((c) => c.enabled)),
    '请使用本空间已启用的通知渠道',
    400,
  )
  ensure(new Set(channels.map((c) => c.demo)).size === 1, '一条策略请统一使用演练渠道或外部渠道', 400)
  ensure(!f?.config.demo || channels.every((c) => c.demo), '演练来源仅支持演练渠道', 400)
  const [p] = await tx`insert into notice_policies(space,scope,entry,config,version,author)
 values(${s},${cfg.scope},${cfg.entry},${tx.json(cfg as Policy)},${previous + 1},${actor}) returning id,version`
  await audit(tx, s, actor, '发布分派策略', p.id, {
    version: p.version,
    enabled: cfg.enabled,
    entry: cfg.entry,
  })
  return { id: p.id, version: p.version }
}
async function configure(tx: DB, s: string, actor: string, verb: string, input: unknown) {
  await lock(tx, s)
  if (verb === 'policy') return savePolicy(tx, s, actor, input)
  if (verb === 'channel') {
    const x = newChannel.parse(input),
      id = randomUUID()
    const sealed = x.destination ? await seal('notice/' + id, x.destination) : null
    await tx`insert into notice_channels(space,id,kind,title,demo,sealed,author) values(${s},${id},${x.kind},${x.title},${x.demo},${sealed},${actor})`
    await audit(tx, s, actor, '新增通知渠道', id, { kind: x.kind, demo: x.demo })
    return { id }
  }
  if (verb === 'retry') {
    const { id } = idInput.parse(input)
    const [job] = await tx`update notice_queue q set status='queued',due_at=now(),cycle=0,last_error=null
 from notice_channels c where q.space=${s} and q.id=${id} and q.status='failed' and c.space=q.space and c.id=q.channel and c.enabled returning q.id`
    ensure(job, '仅可重投已启用渠道的失败消息')
    await audit(tx, s, actor, '重新投递通知', id)
    return { id }
  }
  if (verb === 'toggle') {
    const { id, enabled } = idInput.extend({ enabled: z.boolean() }).parse(input)
    const [ok] =
      await tx`update notice_channels set enabled=${enabled} where space=${s} and id=${id} returning id`
    ensure(ok, '未找到渠道', 404)
    await audit(tx, s, actor, enabled ? '启用通知渠道' : '暂停通知渠道', id)
    return { id }
  }
  ensure(verb === 'test', '未找到该入口', 404)
  const { id } = idInput.parse(input)
  const [channel] = await tx`select id from notice_channels where space=${s} and id=${id} and enabled`
  ensure(channel, '请先启用通知渠道')
  const payload: Message = {
    event: 'test',
    ticket: 'TEST',
    entry: 'local',
    node: '连通性测试',
    count: 0,
    at: new Date().toISOString(),
    subject: 'Ontology Studio',
    severity: '测试',
    handler: 'ops',
  }
  const [job] =
    await tx`insert into notice_queue(space,channel,payload) values(${s},${id},${tx.json(payload)}) returning id`
  await audit(tx, s, actor, '发送测试通知', id, { notice: job.id })
  return { id: job.id }
}

export async function dispatch(
  db: Pool,
  s: string,
  a: Actor,
  c: Connection | null | undefined,
  verb: string,
  input: unknown,
  transaction?: DB,
) {
  ensure(!transaction || verb === 'policy', '事务仅支持更新通知策略')
  ensure(s === pilotSpace && (a.role === 'owner' || a.role === 'reviewer'), '无工单权限', 403)
  if (a.post) {
    ensure(c && a.role === 'reviewer', '须连接智脉岗位', 403)
    await allow(c, 'native', a.post)
    await requireDuty(db, s, a.post, 'handle', 'native', c.companyId)
  }
  if (verb === 'board') return board(db, s, a)
  if (verb === 'detail') {
    const { id } = idInput.parse(input),
      t = await details(db, s, id)
    ensure(!a.post || (t.entry === 'native' && t.handler === a.post), '无权查看该工单', 403)
    if (a.post && t.escalated) await requireDuty(db, s, a.post, 'escalate', 'native', c?.companyId)
    const events =
      await db`select kind,handler,severity,note,created_at,heartbeat is not null as agent from ticket_events where space=${s} and ticket=${id} order by created_at`
    return { events, revision: t.revision, fresh: t.fresh }
  }
  if (verb !== 'move') {
    ensure(a.role === 'owner', '请切换为建模管理员', 403)
    if (verb === 'policy' && !c) {
      const { config } = publish.parse(input)
      ensure(
        [config, ...config.stages].every((x) => Object.hasOwn(dispatchRoles, x.handler)),
        '无此演练岗位',
        400,
      )
    }
    if (verb === 'policy' && c) {
      const { config } = publish.parse(input)
      if (config.enabled && config.entry !== 'local') {
        const roles = await roster(c)
        for (const level of [config, ...config.stages]) {
          const member = roles.find((r) => r.role === level.handler)
          for (const entry of config.entry === 'all' ? ['native', 'agent'] : [config.entry])
            await requireDuty(
              transaction ?? db,
              s,
              level.handler,
              level === config ? 'handle' : 'escalate',
              entry,
              c.companyId,
            )
          ensure(
            member && (config.entry === 'native' || member.agent) && (config.entry === 'agent' || member.board),
            '该入口的处理岗位未获授权，请先核对智脉岗位绑定',
            403,
          )
        }
      }
    }
    return writeIn(db, transaction, (tx) => configure(tx, s, a.id, verb, input))
  }
  const x = move.parse(input),
    t = await details(db, s, x.ticket)
  ensure(t.entry === 'native' ? a.post === t.handler : a.role === 'owner', '请使用当前指定入口和岗位', 403)
  ensure(t.revision === x.revision && !t.closed_at, '工单状态已更新，请刷新')
  if (t.entry === 'local' && x.to) ensure(Object.hasOwn(dispatchRoles, x.to), '无此演练岗位', 400)
  if (t.entry !== 'local') {
    ensure(c, '请连接智脉', 403)
    await requireDuty(db, s, t.handler, t.escalated ? 'escalate' : 'handle', t.entry, c.companyId)
    if (x.action === 'transfer' && x.to) await allow(c, t.entry, x.to)
  }
  const apply = (actor: string, heartbeat: string | null) =>
    db.begin(async (tx) => {
      await lock(tx, s)
      return handle(tx, s, x, t.handler, t.entry, actor, heartbeat)
    })
  if (t.entry === 'agent') return viaAgent(c!, t.handler, x, apply)
  return apply(a.id, null)
}

export function scheduleDispatch(db: Pool, c?: Connection | null) {
  let timersBusy = false,
    senderBusy = false
  const timer = setInterval(() => {
    if (!timersBusy) {
      timersBusy = true
      void tickTickets(db, c)
        .catch(() => console.error('工单计时处理失败'))
        .finally(() => (timersBusy = false))
    }
    if (!senderBusy) {
      senderBusy = true
      void sendDue(db)
        .catch(() => console.error('通知队列处理失败'))
        .finally(() => (senderBusy = false))
    }
  }, 2000)
  timer.unref()
  return timer
}

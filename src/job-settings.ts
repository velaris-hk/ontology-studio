import { z } from 'zod'
import { type Access } from './access.ts'
import { type Pool, audit } from './db.ts'
import { checkRequest } from './permissions.ts'
import { ensure } from './shared.ts'
import { grantStatus, mine } from './job-grants.ts'
import { topics } from './job-outbox.ts'
import { issueChallenge, type DirectBot } from './job-feishu.ts'
const input = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({
    action: z.literal('save'),
    version: z.int().positive(),
    channels: z.array(z.uuid()).max(8),
    direct: z.boolean(),
    events: z.array(z.enum(topics)).max(4),
    external: z.boolean(),
  }),
  z.strictObject({ action: z.enum(['pair', 'unlink']), version: z.int().positive() }),
  z.strictObject({ action: z.literal('resend'), id: z.uuid() }),
])
export async function jobSettings(db: Pool, s: string, a: Access, bot: DirectBot | undefined, params: unknown) {
  checkRequest(a.view.current, '/api/center/communication')
  const x = input.parse(params)
  const current = bot?.space === s ? bot : undefined
  return db.begin(async (tx) => {
    await tx`insert into studio_subscriptions(space,issuer,member,author) values(${s},${a.identity.issuer},${a.identity.user.key},${a.actor.id}) on conflict do nothing`
    const [p] =
      await tx`select version,channels,events,direct,recipient is not null paired from studio_subscriptions where ${mine(tx, s, a)} for update`
    const options =
      await tx`select id,title,kind,demo from notice_channels where space=${s} and enabled order by kind,title`
    if (x.action === 'read') {
      const log =
        await tx`select d.id,d.job,d.event,d.status,d.attempts,d.created_at,d.receipt,d.replied_at,coalesce(n.title,'飞书私聊') title from studio_deliveries d
     join studio_jobs j on j.space=d.space and j.id=d.job left join notice_channels n on n.space=d.space and n.id=d.channel
     where j.space=${s} and j.issuer=${a.identity.issuer} and j.member=${a.identity.user.key} and j.author=${a.actor.id} order by d.seq desc,d.created_at desc limit 40`
      return { policy: p, options, grant: await grantStatus(tx, s, a), bot: current?.status() ?? 'off', log }
    }
    if (x.action === 'resend') {
      const [saved] =
        await tx`update studio_deliveries d set status='queued',attempts=0,due_at=clock_timestamp(),receipt=null
    from studio_jobs j where d.space=${s} and d.id=${x.id} and d.status='failed' and d.version=${p.version}
    and j.space=d.space and j.id=d.job and j.issuer=${a.identity.issuer} and j.member=${a.identity.user.key} and j.author=${a.actor.id} returning d.id`
      ensure(saved, '投递已变化或订阅已更新')
      await audit(tx, s, a.actor.id, '重新投递任务通知', x.id)
      return { ok: true }
    }
    ensure(p.version === x.version, '订阅已变化，请刷新')
    if (x.action === 'pair') {
      ensure(current && !p.paired, '请先启用应用机器人或解除原有绑定')
      return { code: await issueChallenge(tx, s, a, current) }
    }
    if (x.action === 'unlink') {
      await tx`update studio_subscriptions set recipient_hash=null,recipient=null,direct=false,challenge=null,deadline=null,version=version+1 where ${mine(tx, s, a)}`
    } else if (x.action === 'save') {
      const channels = options.filter((ch) => x.channels.includes(ch.id))
      ensure(
        channels.length === x.channels.length && new Set(x.events).size === x.events.length,
        '请选择有效且不重复的渠道与事件',
        400,
      )
      ensure(!x.direct || (current && p.paired), '请先绑定飞书私聊', 400)
      const modes = new Set(channels.map((t) => t.demo))
      if (x.direct) modes.add(current!.demo)
      ensure(modes.size <= 1, '演练渠道与外部渠道不能混用', 400)
      ensure(!modes.has(false) || x.external, '请明确确认外部投递', 400)
      ensure(!!(channels.length || x.direct) === !!x.events.length, '请同时选择通知渠道和事件，或全部取消', 400)
      await tx`update studio_subscriptions set channels=${tx.array(x.channels)}::uuid[],direct=${x.direct},events=${tx.array(x.events)}::text[],
    version=version+1,changed_at=clock_timestamp() where ${mine(tx, s, a)}`
    }
    await audit(tx, s, a.actor.id, '更新后台任务订阅', x.action, { version: p.version + 1 })
    return { ok: true }
  })
}

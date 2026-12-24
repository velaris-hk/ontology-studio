import { authority, versionAt, locallyAllowed, requireDuty } from './org-access.ts'
import { routeFor } from '../examples/organization.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { roster } from '../integrations/zhimai/runtime.ts'
import type { DB, Pool } from './db.ts'
import { audit } from './db.ts'
import type { Message, Moment, Policy, DispatchRole } from '../examples/dispatch.ts'
import type { Move } from './notice-schema.ts'
import { ensure } from './shared.ts'

const system = '告警分派'
export async function details(tx: DB, s: string, id: string, locked = false) {
  const [t] = await tx`select t.*,p.config,p.version,a.feed,a.kind,a.closed_at as cleared_at,f.title,f.node,
 (f.enabled and f.claim is null and f.fault is null and f.last_success+make_interval(mins=>(f.config->>'maxAge')::int)>now()) as fresh,
 (f.config->>'demo')::boolean as demo,
 (select count(*)::int from proof_impacts i join runs r on (i.space,i.run_id)=(r.space,r.id)
 where i.space=t.space and i.alert=t.alert and r.entry=t.entry) as total
 from incident_tickets t join notice_policies p on (p.space,p.id)=(t.space,t.policy)
 join proof_alerts a on (a.space,a.id)=(t.space,t.alert) join proof_feeds f on (f.space,f.id)=(a.space,a.feed)
 where t.space=${s} and t.id=${id} ${locked ? tx`for update of t` : tx``}`
  ensure(t, '工单不存在', 404)
  return t
}
type Ticket = Awaited<ReturnType<typeof details>>
async function emit(
  tx: DB,
  s: string,
  t: Ticket,
  event: Moment,
  note: string,
  actor = system,
  heartbeat: string | null = null,
) {
  const cfg: Policy = t.config
  const level = t.tier ? cfg.stages[t.tier - 1] : cfg
  const [e] = await tx`insert into ticket_events(space,ticket,actor,kind,severity,handler,note,heartbeat)
 values(${s},${t.id},${actor},${event},${t.severity},${t.handler},${note},${heartbeat}) returning id,created_at`
  if (
    event === 'closed' ||
    event === 'transferred' ||
    event === 'escalated' ||
    (event === 'claimed' && cfg.until === 'claim')
  ) {
    await tx`update notice_queue set status='canceled',due_at=null,last_error='工单已流转，停止催办'
 where space=${s} and status in ('queued','failed','sending') and event in
 (select id from ticket_events where space=${s} and ticket=${t.id} and kind='reminded')`
  }
  if (!cfg.events.includes(event)) return
  const message: Message = {
    event,
    subject: cfg.subject,
    ticket: 'WO-' + String(t.number).padStart(4, '0'),
    node: t.node,
    entry: t.entry,
    handler: t.handler,
    severity: t.severity,
    count: t.total,
    at: e.created_at.toISOString(),
  }
  // Demo sources can only enqueue loopback notifications, including through wildcard policies.
  await tx`insert into notice_queue(space,channel,event,payload,status,due_at,last_error)
 select ${s},c.id,${e.id},${tx.json(message)},case when c.enabled then 'queued' else 'failed' end,
 case when c.enabled then now() end,case when not c.enabled then '渠道已暂停，启用后可重新投递' end
 from notice_channels c where c.space=${s} and c.id=any(${tx.array(level.channels)}::uuid[]) and (c.demo or not ${t.demo})`
}

export async function openTickets(tx: DB, s: string, alert: string) {
  const [source] = await tx`select a.feed,a.kind,f.node,f.config->>'demo' as demo from proof_alerts a
 join proof_feeds f on (f.space,f.id)=(a.space,a.feed) where a.space=${s} and a.id=${alert}`
  const entries =
    await tx`select distinct r.entry from runs r join proof_impacts i on (i.space,i.run_id)=(r.space,r.id) where i.space=${s} and i.alert=${alert}`
  const org = await authority(tx, s)
  for (const { entry } of entries.length ? entries : [{ entry: 'local' }]) {
    const [p] = await tx<
      { id: string; config: Policy; version: number }[]
    >`select id,config,version from notice_policies where space=${s} and scope in ('*',${source.feed}) and entry in ('all',${entry})
 order by (scope<>'*') desc,(entry<>'all') desc,version desc limit 1`
    if (!p) continue
    const cfg: Policy = p.config
    if (!cfg.enabled || !cfg.kinds.includes(source.kind)) continue
    if (source.demo === 'true') {
      const [ok] =
        await tx`select 1 from notice_channels where space=${s} and demo and id=any(${tx.array(cfg.channels)}::uuid[]) limit 1`
      if (!ok) continue
    }
    // A standalone preview cannot assign real host work, including after a connector is added.
    const route =
      org?.directory.source === 'zhimai' ? routeFor(org.config ?? undefined, source.node, entry) : undefined
    const handler = route?.handler ?? cfg.handler
    const [added] =
      await tx`insert into incident_tickets(space,alert,policy,entry,org_version,handler,severity,remind_at,escalate_at)
 values(${s},${alert},${p.id},${entry},${route ? org!.version : null},${handler},${cfg.severity},
 case when ${cfg.limit > 0} then now()+make_interval(secs=>${cfg.remind}) end,
 now()+make_interval(secs=>${cfg.stages[0]?.after ?? null}))
 on conflict(space,alert,entry) do nothing returning id`
    if (added)
      await emit(
        tx,
        s,
        await details(tx, s, added.id),
        'opened',
        '按分派策略 V' + p.version + (route ? ' 与组织方案 V' + org!.version : '') + ' 建单',
      )
  }
}

// The feed and the impact table are authoritative. An operator cannot assert verification in a ticket.
export async function refreshTickets(tx: DB, s: string, alert: string) {
  const rows =
    await tx`select t.id,t.recovered_at,t.verified_at,a.recovered_at as restored,a.closed_at as cleared
 from incident_tickets t join proof_alerts a on (a.space,a.id)=(t.space,t.alert)
 where t.space=${s} and t.alert=${alert} and t.closed_at is null order by t.id for update of t`
  for (const r of rows) {
    if (!!r.recovered_at === !!r.restored && !!r.verified_at === !!r.cleared) continue
    await tx`update incident_tickets set recovered_at=${r.restored},verified_at=${r.cleared},revision=revision+1,changed_at=clock_timestamp()
 where space=${s} and id=${r.id}`
    const t = await details(tx, s, r.id)
    if (!r.restored || (r.verified_at && !r.cleared))
      await emit(tx, s, t, 'reopened', '来源或关联案件需重新核对')
    if (r.restored && !r.recovered_at) await emit(tx, s, t, 'recovered', '来源同步已恢复')
    if (r.cleared) await emit(tx, s, t, 'verified', t.total ? '关联案件全部通过重验' : '无待重验案件')
  }
}

export async function handle(
  tx: DB,
  s: string,
  x: Move,
  role: DispatchRole,
  entry: string,
  actor: string,
  heartbeat: string | null,
) {
  const t = await details(tx, s, x.ticket, true)
  ensure(
    t.entry === entry && t.handler === role && (entry === 'agent') === !!heartbeat,
    '请使用当前指定入口和岗位',
    403,
  )
  ensure(t.revision === x.revision && !t.closed_at, '工单状态已更新，请刷新')
  await requireDuty(tx, s, role, t.escalated ? 'escalate' : 'handle', entry)
  if (x.action === 'transfer') {
    await requireDuty(tx, s, role, 'transfer', entry)
    if (x.to) await requireDuty(tx, s, x.to, 'handle', entry)
  }
  const cfg: Policy = t.config
  const claim = x.action === 'claim',
    close = x.action === 'close'
  ensure(claim ? t.status === 'open' : t.status === 'working' && t.claimed_by === actor, '请先由当前岗位接单')
  if (close) ensure(t.fresh && t.cleared_at && t.verified_at, '请先恢复来源并完成全部关联案件的重验与重算')
  if (x.action === 'transfer') ensure(x.to && x.to !== role, '请选择其他接收岗位', 400)
  const stop = close || (claim && cfg.until === 'claim')
  const status = claim ? 'working' : close ? 'closed' : 'open'
  await tx`update incident_tickets set changed_at=clock_timestamp(),revision=revision+1,status=${status},
 escalated=case when ${x.action === 'transfer'} then false else escalated end,blocked_reason=null,handler=${x.action === 'transfer' ? x.to! : role},closed_at=case when ${close} then clock_timestamp() end,
 claimed_at=case when ${claim} then clock_timestamp() when ${close} then claimed_at end,
 claimed_by=case when ${claim} then ${actor} when ${close} then claimed_by end,
 remind_at=case when ${stop} or reminders>=${cfg.limit} then null when ${claim} then remind_at else now()+make_interval(secs=>${cfg.remind}) end,
 escalate_at=case when not ${stop} then created_at+make_interval(secs=>${cfg.stages[t.tier]?.after ?? null}) end
 where space=${s} and id=${t.id}`
  const event = claim ? 'claimed' : close ? 'closed' : 'transferred'
  await emit(tx, s, await details(tx, s, t.id), event, x.note, actor, heartbeat)
  await audit(tx, s, actor, '异常工单 · ' + event, t.id, { entry, role, revision: x.revision })
  return { id: t.id }
}

export async function tickTickets(db: Pool, c?: Connection | null) {
  const [check] =
    await db`select 1 from incident_tickets where closed_at is null and escalate_at<=now() and entry<>'local' limit 1`
  const live = check && c ? await roster(c).catch(() => []) : []
  await db.begin(async (tx) => {
    const due = await tx`select t.*,p.config,(t.escalate_at<=now()) as elevate from incident_tickets t
 join notice_policies p on (p.space,p.id)=(t.space,t.policy)
 where t.closed_at is null and (t.escalate_at<=now() or t.remind_at<=now())
 order by least(t.remind_at,t.escalate_at) limit 40 for update of t skip locked`
    for (const t of due) {
      const cfg: Policy = t.config,
        s = t.space
      if (t.elevate) {
        // A ticket can fall due between the roster preflight and this transaction.
        if (!check && t.entry !== 'local') continue
        const stage = cfg.stages[t.tier]
        const org = await authority(tx, s)
        const source = await details(tx, s, t.id)
        const frozen = await versionAt(tx, s, t.org_version)
        const handler = (!t.tier && routeFor(frozen, source.node, t.entry)?.escalation) || stage.handler
        if (
          !locallyAllowed(org, handler, 'escalate', t.entry) ||
          (t.entry !== 'local' &&
            (!c ||
              (org && org.company !== c.companyId) ||
              !live.some((r) => r.role === handler && (t.entry === 'native' ? r.board : r.agent))))
        ) {
          await tx`update incident_tickets set blocked_reason='升级岗位未获授权，保留原岗位，一分钟后重试',escalate_at=now()+interval '1 minute' where space=${s} and id=${t.id}`
          continue
        }
        await tx`update incident_tickets set handler=${handler},escalated=true,blocked_reason=null,severity=${stage.severity},tier=tier+1,
 status='open',claimed_at=null,claimed_by=null,revision=revision+1,changed_at=clock_timestamp(),
 escalate_at=created_at+make_interval(secs=>${cfg.stages[t.tier + 1]?.after ?? null}),
 remind_at=case when reminders<${cfg.limit} then now()+make_interval(secs=>${cfg.remind}) end
 where space=${s} and id=${t.id}`
        await emit(tx, s, await details(tx, s, t.id), 'escalated', '建单满 ' + stage.after + ' 秒，重新分派')
      } else {
        await tx`update incident_tickets set reminders=reminders+1,changed_at=clock_timestamp(),
 remind_at=case when reminders+1<${cfg.limit} then now()+make_interval(secs=>${cfg.remind}) end where space=${s} and id=${t.id}`
        await emit(tx, s, await details(tx, s, t.id), 'reminded', '第 ' + (t.reminders + 1) + ' 次催办')
      }
    }
  })
}

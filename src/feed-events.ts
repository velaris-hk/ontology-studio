import { openTickets, refreshTickets } from './tickets.ts'
import type { FeedConfig } from '../examples/feeds.ts'
import type { DB } from './db.ts'
import { audit } from './db.ts'
import type { Issued } from './recognition.ts'
import { isDeepStrictEqual } from 'node:util'

export function onFailure(config: FeedConfig, failures: number) {
  const enabled = config.failure !== 'pause'
  const wait = config.failure === 'retry' && failures <= 3 ? [1, 5, 15][failures - 1] : config.every
  return { enabled, wait: enabled ? wait : 0 }
}
export type Trace = {
  trigger: 'manual' | 'create' | 'scheduled' | 'retry' | 'compensate' | 'drill' | 'monitor'
  start?: number
  retry?: number
  wait?: number
  note?: string
  alert?: string
}

export async function record(
  tx: DB,
  s: string,
  id: string,
  actor: string,
  result: string,
  message: string,
  batch: string | null = null,
  count: number | null = null,
  trace: Trace = { trigger: 'manual' },
) {
  await tx`insert into proof_sync_log(space,feed,actor,result,message,batch,count,trigger_kind,elapsed_ms,retry_no,retry_at,note,alert)
 values(${s},${id},${actor},${result},${message},${batch},${count},${trace.trigger},
 ${trace.start ? Math.max(0, Date.now() - trace.start) : null},${trace.retry ?? null},
 case when ${trace.wait ?? 0}::int>0 then now()+make_interval(mins=>${trace.wait ?? 0}) end,${trace.note ?? null},${trace.alert ?? null})`
}

export function changedDigests(before: Issued[], after: Issued[]) {
  const next = new Map(after.map((t) => [t.sha256, t]))
  return before.filter((t) => !isDeepStrictEqual(t, next.get(t.sha256))).map((t) => t.sha256)
}

// Select by the exact connection in the submitted policy, never by node name or order number alone.
async function collect(tx: DB, s: string, id: string, changes: string[] | null) {
  if (changes?.length === 0) return []
  return tx`select distinct r.id from runs r
 left join receipt_supplements p on p.space=r.space and p.run_id=r.id and p.state<>'rejected'
 and p.plan#>>'{policy,source}'=${id}
 left join voucher_files v on v.space=p.space and v.run_id=p.run_id and v.id=p.file_id
 where r.space=${s} and r.entry in ('native','agent') and r.source_mode='synthetic'
 and r.state in ('accepted','need','running','waiting')
 and ( (p.id is not null and (${changes === null} or v.digest=any(${tx.array(changes ?? [])}::text[])))
 or (${changes === null} and r.state='need' and r.resumable and r.recovery#>>'{plan,policy,source}'=${id}) )`
}

export async function finishAlert(tx: DB, s: string, alert: string) {
  await tx`update proof_alerts set closed_at=clock_timestamp() where space=${s} and id=${alert} and closed_at is null
 and recovered_at is not null and not exists(select 1 from proof_impacts where space=${s} and alert=${alert} and state<>'verified')`
  await refreshTickets(tx, s, alert)
}

// The caller owns the feed row lock. Changes, the alert and the list of affected cases commit together.
export async function incident(
  tx: DB,
  s: string,
  id: string,
  kind: 'failure' | 'expired' | 'timeout' | 'changed' | 'success',
  message: string,
  changes: string[] | null = null,
) {
  const [prior] =
    await tx`select * from proof_alerts where space=${s} and feed=${id} and closed_at is null for update`
  const restored = kind === 'success' || kind === 'changed'
  const recovering = prior && !prior.recovered_at && restored
  if (kind === 'success' && !recovering) return
  const items = await collect(tx, s, id, recovering ? null : changes)
  if (kind === 'changed' && !items.length && !recovering) return
  const alert =
    prior?.id ??
    (
      await tx`insert into proof_alerts(space,feed,kind,message)
 values(${s},${id},${kind},${message}) returning id`
    )[0].id
  await tx`update proof_alerts set last_at=clock_timestamp(), rev=rev+${prior ? 1 : 0},
 attempts=attempts+${kind === 'failure' || kind === 'timeout' ? 1 : 0},
 kind=case when ${!!recovering} then kind else ${kind} end,
 message=case when ${!!recovering} then message else ${message} end,
 recovered_at=case when ${restored} then clock_timestamp() end,
 acknowledged_at=case when ${!!prior?.recovered_at && !restored} then null else acknowledged_at end,
 acknowledged_by=case when ${!!prior?.recovered_at && !restored} then null else acknowledged_by end
 where space=${s} and id=${alert}`
  if (items.length)
    await tx`insert into proof_impacts(space,alert,run_id)
 select ${s},${alert},x from unnest(${tx.array(items.map((t) => t.id))}::uuid[]) as x
 on conflict(space,alert,run_id) do update set state='queued',detail=null,replay=null,changed_at=clock_timestamp()`
  await openTickets(tx, s, alert)
  if (restored) await finishAlert(tx, s, alert)
  else await refreshTickets(tx, s, alert)
  await audit(tx, s, '验真运维', restored ? '验真来源可用，核对影响范围' : '验真来源告警', id, {
    alert,
    count: items.length,
    kind,
  })
  return String(alert)
}

export async function watch(db: import('./db.ts').Pool) {
  await db.begin(async (tx) => {
    const rows = await tx`select f.space,f.id,f.claim,f.lease_until,f.config,f.failures,
 (f.lease_until<=now() and f.claim is not null) as timed_out from proof_feeds f
 where (f.claim is not null and f.lease_until<=now()) or (f.enabled and f.claim is null and
 (f.fault is not null or f.last_success+make_interval(mins=>(f.config->>'maxAge')::int)<=now())
 and not exists(select 1 from proof_alerts a where a.space=f.space and a.feed=f.id and a.closed_at is null and a.recovered_at is null))
 order by f.last_success limit 30 for update skip locked`
    for (const row of rows) {
      const { space: s, id } = row
      const kind = row.timed_out ? 'timeout' : 'expired'
      const msg = row.timed_out ? '同步超时，执行租约已失效' : '同步数据已过期或上次同步未完成'
      let wait = 0
      if (row.timed_out) {
        const next = onFailure(row.config, row.failures + 1)
        wait = next.wait
        await tx`update proof_feeds set claim=null,lease_until=null,enabled=${next.enabled},fault=${msg},failures=failures+1,
 next_at=case when ${wait}::int>0 then now()+make_interval(mins=>${wait}) end where space=${s} and id=${id}`
      }
      const alert = await incident(tx, s, id, kind, msg)
      await record(tx, s, id, '同步监控', row.timed_out ? 'failed' : 'expired', msg, null, null, {
        trigger: 'monitor',
        wait,
        alert,
      })
    }
  })
}

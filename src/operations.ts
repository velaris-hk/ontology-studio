import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { z } from 'zod'
import { audit, type Pool, type DB } from './db.ts'
import { ensure, type Actor } from './shared.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { sync } from './feeds.ts'
import { alertRef, replay, reason } from './feed-replay.ts'

const query = z.strictObject({
  feed: z.uuid().optional(),
  window: z.union([z.literal(60), z.literal(1440)]).default(60),
  filter: z.enum(['all', 'ok', 'failed', 'retry', 'compensate', 'control']).default('all'),
  before: z
    .string()
    .regex(/^[1-9]\d{0,17}$/)
    .optional(),
  alert: z.uuid().optional(),
})
const drill = z.strictObject({ feed: z.uuid(), reason })
const compensate = alertRef.extend({ reason })
const detail = z.strictObject({ alert: z.uuid() })

async function overview(tx: DB, s: string, q: z.infer<typeof query>) {
  const feeds = await tx`select f.id,f.title,f.node,f.config->>'kind' kind,(f.config->>'demo')::boolean demo,
 (f.config->>'every')::int as every,f.config->>'failure' as failure,f.enabled,f.failures,f.last_success,f.next_at,f.fault,
 f.last_success+make_interval(mins=>(f.config->>'maxAge')::int)<=now() stale,
 f.current_batch as batch,jsonb_array_length(b.records) as count,coalesce(f.lease_until>now(),false) as syncing
 from proof_feeds f join proof_feed_batches b on (b.space,b.feed,b.id)=(f.space,f.id,f.current_batch)
 where f.space=${s} order by f.node,f.title`
  const [clock] =
    await tx`select now() as asof, date_trunc('minute',now())-make_interval(mins=>${q.window - 1}::int) as start`
  const buckets =
    await tx`select feed,floor(extract(epoch from(created_at-${clock.start}::timestamptz))/${q.window})::int as slot,
 count(*) filter(where result in ('updated','same'))::int as ok,
 count(*) filter(where result='failed')::int as failed,max(elapsed_ms) as slowest,
 count(*) filter(where trigger_kind='retry')::int as retries
 from proof_sync_log where space=${s} and result in ('updated','same','failed') and created_at>=${clock.start}
 group by feed,slot order by slot`
  const alerts =
    await tx`select a.*,count(i.run_id)::int as total,count(i.run_id) filter(where i.state<>'verified')::int as pending,
 count(i.run_id) filter(where i.state='blocked')::int as blocked from proof_alerts a
 left join proof_impacts i on i.space=a.space and i.alert=a.id where a.space=${s}
 and (a.closed_at is null or a.id=${q.alert ?? null} or a.id in (select id from proof_alerts where space=${s}
 and closed_at is not null order by closed_at desc limit 50))
 group by a.space,a.id order by a.closed_at is null desc,a.recovered_at is null desc,a.last_at desc`
  const mode = q.filter
  const rows =
    await tx`select id::text id,feed,actor,result,message,batch,count,created_at,trigger_kind,elapsed_ms,retry_no,retry_at,note,alert
 from proof_sync_log l where space=${s}
 and (${q.feed ?? null}::uuid is null or feed=${q.feed ?? null}) and (${q.before ?? null}::bigint is null or l.id<${q.before ?? null})
 and (${mode === 'all'} or (${mode === 'ok'} and result in ('same','updated')) or
 (${mode === 'failed'} and result in ('failed','expired')) or (${mode === 'control'} and result in ('pause','resume')) or
 (${mode === 'retry' || mode === 'compensate'} and trigger_kind=${mode})) order by l.id desc limit 21`
  return { ...clock, feeds, buckets, alerts, logs: rows.slice(0, 20), more: rows.length > 20 }
}

export async function operations(
  db: Pool,
  s: string,
  a: Actor,
  c: Connection | null | undefined,
  verb: string,
  input: unknown,
) {
  ensure(s === pilotSpace && !a.post && ['owner', 'reviewer'].includes(a.role), '无权访问验真运维', 403)
  if (verb === 'badge') {
    const [row] =
      await db`select count(*)::int as active from proof_alerts where space=${s} and closed_at is null`
    return row
  }
  if (verb === 'overview') {
    const q = query.parse(input)
    return db.begin('isolation level repeatable read read only', (tx) => overview(tx, s, q))
  }
  if (verb === 'detail') {
    const { alert } = detail.parse(input)
    return db.begin('isolation level repeatable read read only', async (tx) => {
      const [event] = await tx`select id,rev from proof_alerts where space=${s} and id=${alert}`
      ensure(event, '找不到告警', 404)
      const cases =
        await tx`select i.state,i.run_id as id,i.changed_at,i.replay,i.detail,r.scenario,r.entry,r.state as status,r.case_id,r.rule_rev,
 coalesce((select plan->'targets' from receipt_supplements p where p.space=i.space and p.run_id=i.run_id
 and p.state<>'rejected' and p.plan#>>'{policy,source}'=e.feed::text order by p.attempt desc limit 1),r.recovery#>'{plan,targets}','[]') as targets
 from proof_impacts i join runs r on (r.space,r.id)=(i.space,i.run_id)
 join proof_alerts e on e.space=i.space and e.id=i.alert
 where i.space=${s} and i.alert=${alert} and r.source_mode='synthetic'
 order by i.state='verified',r.scenario,r.entry desc,r.created_at desc`
      const history =
        await tx`select id,author,reason,batch,results,created_at from proof_replays where space=${s} and alert=${alert}
 order by created_at desc`
      // Reviewers may inspect outcomes but cannot open or correlate file digests.
      if (a.role === 'reviewer') {
        for (const item of cases) if (item.detail) item.detail.sources = []
        for (const job of history) for (const result of job.results) result.sources = []
      }
      return { event, cases, history }
    })
  }
  ensure(a.role === 'owner', '仅建模管理员可处置告警和执行重算', 403)
  if (verb === 'replay') {
    ensure(c, '当前未连接智脉，无法核对签收记录')
    return replay(db, s, a, c, input)
  }
  if (verb === 'ack') {
    const x = alertRef.parse(input)
    return db.begin(async (tx) => {
      const [row] =
        await tx`update proof_alerts set acknowledged_by=${a.id},acknowledged_at=clock_timestamp(),rev=rev+1
 where space=${s} and id=${x.alert} and rev=${x.rev} and closed_at is null and acknowledged_at is null returning id,rev`
      ensure(row, '该告警已更新或已认领，请刷新')
      await audit(tx, s, a.id, '认领验真告警', x.alert)
      return row
    })
  }
  if (verb === 'compensate') {
    const x = compensate.parse(input)
    const [f] =
      await db`select f.node,f.id from proof_feeds f join proof_alerts e on e.space=f.space and e.feed=f.id
 where f.space=${s} and e.id=${x.alert}`
    ensure(f, '告警不属于当前空间')
    return sync(db, s, f.node, f.id, a.id, false, {
      mode: 'compensate',
      alert: x.alert,
      rev: x.rev,
      note: x.reason,
    })
  }
  ensure(verb === 'drill', '未知的运维操作', 404)
  const x = drill.parse(input)
  const [f] =
    await db`select node from proof_feeds where space=${s} and id=${x.feed} and (config->>'demo')::boolean`
  ensure(f, '仅支持本地演练数据源', 403)
  return sync(db, s, f.node, x.feed, a.id, false, { mode: 'drill', note: x.reason })
}

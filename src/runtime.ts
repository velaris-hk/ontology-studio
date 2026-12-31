import { z } from 'zod'
import { sandboxMode, sandboxReadiness } from '../modules/sandbox.ts'
import type { Access } from './access.ts'
import { audit, type DB, type Pool } from './db.ts'
import { ensure, text } from './shared.ts'
import { checkRequest } from './permissions.ts'
import { workspaceAccess, hash } from './module-access.ts'
import { lock } from './catalog.ts'
import { defaults, serviceRules, type ServiceRules } from './runtime-metrics.ts'

const revision = z.int().nonnegative()
const commands = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('status'),
    offset: z.int().min(0).max(100000).default(0),
    trace: z.uuid().optional(),
  }),
  z.strictObject({ action: z.literal('propose'), revision, rules: serviceRules }),
  z.strictObject({ action: z.literal('review'), revision, approve: z.boolean(), reason: text }),
  z.strictObject({ action: z.literal('withdraw'), revision }),
])
type Policy = {
  revision: number
  policy: number
  author: string
  actor: string
  reason: string
  state: string
  rules: ServiceRules
}
export type TraceRow = {
  id: string
  trace_id: string
  parent: string | null
  kind: string
  label: string
  state: string
  started: string
  ms: number | null
  wait_ms: number | null
  tokens: number | null
  micros: string | null
  revision: number
  evidence?: string
  worker?: string
}
type Metrics = {
  total: number
  ok: number
  lost: number
  containers: number
  failedCalls: number
  duration: number | null
  wait: number | null
  models: number
  modules: number
  tokens: number
  unknown: number
  unpriced: number
  micros: string
}
type Lane = { running: number; queued: number; oldest: number; expired: number }
export type RuntimeStatus = {
  revision: number
  active: number
  rules: ServiceRules
  pending?: ServiceRules
  stale: boolean
  reason: string
  sandbox: string
  sandboxReady: boolean
  workers: number
  inconsistent: number
  slots: number
  capacity: number
  lane: Lane
  metrics: Metrics
  alerts: string[]
  traces: TraceRow[]
  detail: TraceRow[]
  more: boolean
}

async function report(db: DB, s: string, issuer: string, rules: ServiceRules, offset: number, trace?: string) {
  const tenant = db`space=${s} and issuer=${issuer}`
  const window = db`${tenant} and started>clock_timestamp()-interval '24 hours'`
  const [lane] = await db<Lane[]>`select count(*) filter(where state='queued')::int queued,
 count(*) filter(where state='running' and expires_at>clock_timestamp())::int running,
 count(*) filter(where state='running' and expires_at<=clock_timestamp())::int expired,
 coalesce(extract(epoch from clock_timestamp()-min(queued_at) filter(where state='queued')),0)::int oldest
 from flow_tasks where ${tenant} and state in ('queued','running')`
  // Only pool capacity is shared. Occupancy, task IDs, costs and wait times are tenant-local.
  const [pool] = await db<
    { workers: number; slots: number; capacity: number; inconsistent: number }[]
  >`select count(*)::int workers,
 count(*) filter(where sandbox<>${sandboxMode()})::int inconsistent,coalesce(sum(slots),0)::int slots,coalesce(sum(capacity),0)::int capacity
 from runtime_workers where not draining and (scope is null or scope=${s}) and heartbeat>clock_timestamp()-interval '15 seconds'`
  const [metrics] = await db<Metrics[]>`select
 count(*) filter(where kind='task' and state in ('ok','failed','lost'))::int total,
 count(*) filter(where kind='task' and state='ok')::int ok,
 count(*) filter(where kind='task' and state='lost')::int lost,
 percentile_disc(0.95) within group(order by ms) filter(where kind='task' and state in ('ok','failed','lost')) duration,
 percentile_disc(0.95) within group(order by wait_ms) filter(where kind='task') wait,
 count(*) filter(where kind='module' and label='container' and state='ok')::int containers,
 count(*) filter(where kind in ('model','module') and state in ('failed','lost'))::int "failedCalls",
 count(*) filter(where kind='model')::int models,count(*) filter(where kind='module')::int modules,
 coalesce(sum(tokens),0)::float8 tokens,count(*) filter(where kind='model' and tokens is null)::int unknown,
 count(*) filter(where kind in ('module','model') and micros is null)::int unpriced,coalesce(sum(micros),0)::text micros
 from runtime_spans where ${window}`
  const cols = db`id,trace_id,parent,kind,label,state,started,ms,wait_ms,tokens,micros::text,revision,evidence,left(worker::text,8) worker`
  const rows = await db<TraceRow[]>`select * from (select distinct on (trace_id) ${cols} from runtime_spans
 where ${window} and parent is null order by trace_id,started desc,id) roots order by started desc,id limit 13 offset ${offset}`
  const detail = trace
    ? await db<
        TraceRow[]
      >`select ${cols} from runtime_spans where ${tenant} and trace_id=${trace} order by started,id limit 500`
    : []
  if (trace) ensure(detail.length, '找不到这条调用链', 404)
  const alerts: string[] = []
  if (pool.inconsistent) alerts.push('执行器与工作台的沙箱模式不同')
  if (!pool.workers) alerts.push('当前没有在线执行器')
  if (lane.expired) alerts.push('有任务等待故障接管')
  if (lane.oldest > rules.waitSeconds || (metrics.wait ?? 0) > rules.waitSeconds * 1000)
    alerts.push('排队等待超过目标')
  if ((metrics.duration ?? 0) > rules.durationSeconds * 1000) alerts.push('任务耗时超过目标')
  if (metrics.total && metrics.ok * 100 < metrics.total * rules.success) alerts.push('任务成功率未达标')
  if (rules.dailyYuan && Number(metrics.micros) >= rules.dailyYuan * 1000000)
    alerts.push('已达到 24 小时费用提醒线')
  const sandbox = await sandboxReadiness()
  if (sandbox.mode === 'blocked') alerts.push('未固定沙箱镜像，已阻止本机指标执行')
  else if (!sandbox.ready) alerts.push('容器运行环境或固定镜像不可用，已阻止容器指标执行')
  return {
    ...pool,
    lane,
    metrics,
    alerts,
    traces: rows.slice(0, 12),
    more: rows.length > 12,
    detail,
    sandbox: sandbox.mode,
    sandboxReady: sandbox.ready,
  }
}

export async function runtime(db: Pool, s: string, u: Access, body: unknown) {
  const x = commands.parse(body)
  checkRequest(u.view.current, '/api/runtime', x)
  const { current, member } = workspaceAccess(s, u),
    issuer = u.identity.issuer,
    actor = u.actor.id,
    policy = u.view.version
  return db.begin(async (tx) => {
    if (x.action !== 'status') await lock(tx, s)
    await current(tx)
    const rows = await tx<
      Policy[]
    >`select * from runtime_policies where space=${s} and issuer=${issuer} order by revision desc`
    const active = rows.find((r) => r.state === 'approved'),
      rules = active?.rules ?? defaults,
      last = rows[0],
      revision = last?.revision ?? 0,
      pending = last?.state === 'pending' ? last : undefined
    if (x.action === 'status')
      return {
        revision,
        active: active?.revision ?? 0,
        rules,
        pending: pending?.rules,
        stale: !!pending && pending.policy !== policy,
        reason: last?.reason ?? '',
        ...(await report(tx, s, issuer, rules, x.offset, x.trace)),
      } satisfies RuntimeStatus
    ensure(x.revision === revision, '服务等级已更新，请刷新')
    if (x.action === 'propose') {
      ensure(!pending && hash(x.rules) !== hash(rules), '已有待审策略或未修改服务等级')
      await tx`insert into runtime_policies(space,issuer,revision,policy,actor,author,rules,state)values(${s},${issuer},${revision + 1},${policy},${actor},${member},${tx.json(x.rules)},'pending')`
      await audit(tx, s, actor, '申请调整企业服务等级', String(revision + 1), x.rules)
      return { state: 'pending' }
    }
    ensure(pending, '申请已处理')
    if (x.action === 'review') {
      ensure(pending.actor !== actor && pending.author !== member, '请由独立审核人处理', 403)
      if (x.approve) {
        ensure(pending.policy === policy, '授权已变更，请重新申请')
        await tx`select 1 from runtime_lanes where space=${s} and issuer=${issuer} for update`
      }
    } else ensure(member === pending.author || pending.policy !== policy, '请由发起人撤回', 403)
    const state = x.action === 'withdraw' ? 'withdrawn' : x.approve ? 'approved' : 'rejected'
    await tx`update runtime_policies set state=${state},reviewer=${x.action === 'review' ? member : null},reason=${x.action === 'review' ? x.reason : null},decided_at=clock_timestamp()
    where space=${s} and issuer=${issuer} and revision=${revision} and state='pending'`
    await audit(tx, s, actor, '企业服务等级 · ' + state, String(revision))
    return { state }
  })
}

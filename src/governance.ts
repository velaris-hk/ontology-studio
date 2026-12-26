import { startTrace } from './runtime-metrics.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { audit, type DB, type Pool } from './db.ts'
import { lock } from './catalog.ts'
import { jobAccess, type Access } from './access.ts'
import { currentGrant } from './job-grants.ts'
import { checkRequest } from './permissions.ts'
import { workspaceAccess, hash } from './module-access.ts'
import { ensure, text } from './shared.ts'
import { execute } from './flow-runtime.ts'
import { directory } from './capabilities.ts'
import {
  expireClaims,
  createRollout,
  scope,
  safeguards,
  validated,
  observe,
  measurement,
  stopExperiment,
  type Rollout,
  type Sample,
} from './rollout.ts'
import type { Flow } from './routing.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import { pilotSpace } from '../integrations/zhimai/pilot.ts'

const ref = { id: z.uuid(), revision: z.int().positive() }
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('watch'), id: z.uuid(), version: z.int().positive(), config: safeguards }),
  z.strictObject({ action: z.literal('inspect'), ...ref }),
  z.strictObject({
    action: z.literal('propose'),
    ...ref,
    intent: z.enum(['expand', 'promote', 'rollback', 'finish']),
  }),
  z.strictObject({ action: z.literal('withdraw'), ...ref }),
  z.strictObject({
    action: z.literal('review'),
    ...ref,
    evidence: z.string().length(64),
    approve: z.boolean(),
    reason: text,
  }),
])
type Results = {
  edition: number
  source: 'traffic' | 'probe'
  n: number
  failed: number
  incidents: number
  ms: number
  warnings: number
  latest: string
}
type Event = Sample & { source: 'traffic' | 'probe'; at: string }
type Card = Rollout & {
  title: string
  change: string
  engine: string
  inspected: boolean
  probe_alert: boolean
  fresh: boolean
  trial_warnings: number
  trial_ms: number
  nodes: string[]
}
const running = (r: Rollout) => ['watch', 'canary', 'full'].includes(r.state)
type Phase = { edition: number; n: number; incidents: number; ms: number; warnings: number }
async function reports(tx: DB, s: string, issuer: string, rows: Card[]) {
  if (!rows.length) return []
  const ids = rows.map((r) => r.id)
  const totals = await tx<
    (Results & { rollout: string })[]
  >`select rollout,edition,source,count(*)::int n,count(*) filter(where failed)::int failed,
 count(*) filter(where issue<>'')::int incidents,round(avg(ms))::int ms,round(avg(warnings),2)::float warnings,max(at) latest
 from rollout_samples where space=${s} and issuer=${issuer} and rollout in ${tx(ids)} group by rollout,edition,source order by edition,source`
  const phases = await tx<
    (Phase & { rollout: string })[]
  >`select b.rollout,b.edition,count(*)::int n,count(*) filter(where b.issue<>'')::int incidents,
 round(avg(b.ms))::int ms,round(avg(b.warnings),2)::float warnings from rollout_samples b join flow_rollouts r
 on (b.space,b.issuer,b.rollout,b.percent)=(r.space,r.issuer,r.id,r.percent) where b.space=${s} and b.issuer=${issuer}
 and b.rollout in ${tx(ids)} and b.source='traffic' group by b.rollout,b.edition order by b.edition`
  const recent = await tx<
    (Event & { rollout: string })[]
  >`select r.id as rollout,b.* from flow_rollouts r cross join lateral(
   select at,edition,source,failed,ms,warnings,issue from rollout_samples
   where (space,issuer,rollout)=(r.space,r.issuer,r.id) order by at desc limit 12) b
   where r.space=${s} and r.issuer=${issuer} and r.id in ${tx(ids)} order by b.at desc`
  return rows.map((r) =>
    report(
      r,
      totals.filter((t) => t.rollout === r.id),
      phases.filter((t) => t.rollout === r.id),
      recent.filter((t) => t.rollout === r.id),
    ),
  )
}
function report(r: Card, metrics: Results[], current: Phase[], events: Event[]) {
  const alert = r.probe_alert
  const enough =
    current.length === (r.state === 'canary' ? 2 : 1) &&
    current.every((m) => m.n >= r.config.minimum && !m.incidents)
  const ready = !!(r.inspected && r.fresh && !alert && enough)
  const action = r.state === 'canary' ? (r.percent < 50 ? 'expand' : 'promote') : 'finish'
  const suggestion =
    r.state === 'blocked'
      ? '巡检中断，先核对权限、依赖和原版可用性'
      : r.state === 'watch'
        ? '核对告警和耗时，可从运行优化发起对照实验'
        : r.state === 'rolled'
          ? '已回到原版，请复核异常记录和触发条件'
          : !running(r)
            ? r.note
            : !r.fresh || !r.inspected
              ? '等待最新巡检'
              : alert || current.some((t) => t.incidents)
                ? '检测到异常，请暂停扩大并核对原因'
                : !enough
                  ? '本阶段正常运行样本不足，继续观察'
                  : action === 'expand'
                    ? '已达到观察门槛，可申请扩大至 50%'
                    : action === 'promote'
                      ? '可申请全量发布，继续保留回滚保护'
                      : '达到观察门槛，可申请结束保护'
  return {
    id: r.id,
    title: r.title,
    flow: r.flow,
    baseline: r.baseline,
    candidate: r.candidate,
    revision: r.revision,
    state: r.state,
    intent: r.intent,
    config: r.config,
    percent: r.percent,
    note: r.note,
    checked: r.inspected || !running(r) ? r.checked_at : null,
    due: r.due,
    change: r.change,
    engine: r.engine,
    trialWarnings: r.trial_warnings,
    trialMs: r.trial_ms,
    nodes: r.nodes,
    metrics,
    current,
    events,
    suggestion,
    ready,
    action,
    evidence: hash([r.seal, r.revision, r.intent, metrics, current, r.note]),
  }
}
export type RolloutView = Awaited<ReturnType<typeof report>>
async function cards(tx: DB, s: string, issuer: string, id?: string) {
  return tx<
    Card[]
  >`select r.*,r.checked_at>clock_timestamp()-(((r.config->>'minutes')::int*2+1)*interval '1 minute') fresh,
 coalesce((select bool_or(issue<>'') from rollout_samples where space=r.space and issuer=r.issuer and rollout=r.id and id=(
  select id from rollout_samples where space=r.space and issuer=r.issuer and rollout=r.id and source='probe' order by at desc limit 1)),false) probe_alert,
 exists(select from rollout_samples sm where (sm.space,sm.issuer,sm.rollout,sm.percent)=(r.space,r.issuer,r.id,r.percent) and sm.source='probe') inspected,
 v.graph->>'title' title,coalesce(v.optimization->>'reason','在用版本持续巡检') as change,
 v.optimization->>'engine' engine,(v.optimization->>'trialWarnings')::int trial_warnings,(v.optimization->>'trialMs')::int trial_ms,
 array(select coalesce(n->>'pack',n->>'use') from jsonb_array_elements(v.graph->'nodes') n) nodes
 from flow_rollouts r join composition_versions v on (v.space,v.issuer,v.id,v.version)=(r.space,r.issuer,r.flow,coalesce(r.candidate,r.baseline))
 where r.space=${s} and r.issuer=${issuer} and (${id ?? null}::uuid is null or r.id=${id ?? null})
 order by (r.intent is not null) desc,(r.due is not null) desc,r.changed_at desc limit 60`
}
export async function governance(db: Pool, s: string, u: Access, body: unknown, host: Flow | null = null) {
  const x = command.parse(body)
  checkRequest(u.view.current, '/api/governance', x)
  const { member, current } = workspaceAccess(s, u),
    issuer = u.identity.issuer,
    actor = u.actor.id
  return db.begin(async (tx) => {
    await lock(tx, s)
    await current(tx)
    if (x.action === 'status') {
      const rows = await cards(tx, s, issuer)
      return {
        items: await reports(
          tx,
          s,
          issuer,
          rows.filter(
            (r) => r.policy === u.view.version || u.view.current.key === 'owner' || r.intent === 'rollback',
          ),
        ),
      }
    }
    if (x.action === 'watch') {
      return {
        id: await createRollout(tx, s, u, await directory(tx, s, u, host), x.id, x.version, null, x.config),
      }
    }
    const [r] = await cards(tx, s, issuer, x.id)
    ensure(r, '本工作区没有这项巡检', 404)
    ensure(r.revision === x.revision, '决策状态已变化')
    const where = scope(tx, r)
    if (x.action === 'inspect') {
      ensure(running(r) && r.policy === u.view.version && !r.lease, '当前无法发起巡检')
      ensure(
        r.author === actor && r.member === u.identity.user.key && r.grant_id === (await currentGrant(tx, s, u)),
        '请使用已授权的发起人',
        403,
      )
      await tx`update flow_rollouts set due=clock_timestamp(),revision=revision+1 where ${where}`
      return { state: 'queued' }
    }
    const [result] = await reports(tx, s, issuer, [r])
    if (x.action === 'propose') {
      ensure(!r.intent && (running(r) || r.state === 'blocked'), '已有待审决策或实验已结束')
      ensure(
        x.intent === 'rollback'
          ? !!r.candidate
          : r.state === 'watch'
            ? x.intent === 'finish'
            : result.ready && result.action === x.intent,
        '未达到本阶段批准条件',
      )
      await tx`update flow_rollouts set intent=${x.intent},proposer=${actor},subject=${member},revision=revision+1,changed_at=now() where ${where}`
      await audit(tx, s, actor, '提交灰度决策', r.id, { intent: x.intent })
      return { state: 'pending' }
    }
    ensure(r.intent, '没有待审决策')
    const withdraw = x.action === 'withdraw'
    if (withdraw)
      ensure(
        (r.proposer === actor && r.subject === member) || r.policy !== u.view.version,
        '仅发起人可撤回',
        403,
      )
    else {
      ensure(
        r.subject !== member &&
          r.proposer !== actor &&
          r.author !== actor &&
          (r.member !== u.identity.user.key ||
            (u.identity.user.local && ['demo', 'local_implicit'].includes(u.view.mode))),
        '请由独立审核人确认',
        403,
      )
      ensure(x.evidence === result.evidence, '评估结果已变化，请刷新再审')
    }
    const note = withdraw ? '已撤回' : x.reason
    const approve = !withdraw && x.approve
    if (!approve) {
      if (r.intent === 'start' && r.candidate)
        await tx`update composition_versions set state=${withdraw ? 'archived' : 'rejected'},reviewer=${withdraw ? null : member},reason=${note},changed_at=now()
        where space=${s} and issuer=${issuer} and id=${r.flow} and version=${r.candidate} and state='pending'`
      await tx`update flow_rollouts set intent=null,state=case when state='pending' then 'rejected' else state end,
      revision=revision+1,changed_at=now(),note=${note} where ${where}`
    } else if (r.intent === 'rollback') {
      await stopExperiment(tx, r, note, actor)
    } else {
      if (r.intent !== 'finish' || r.candidate) {
        await validated(tx, r, await directory(tx, s, u, host), u)
        if (r.grant_id) {
          const [ok] =
            await tx`select 1 from studio_grants where space=${s} and issuer=${issuer} and id=${r.grant_id}
          and author=${r.author} and member=${r.member} and revoked_at is null and expires_at>clock_timestamp() for share`
          ensure(ok, '委托授权已失效')
        }
      }
      if (r.intent !== 'start' && r.candidate)
        ensure(result.ready && result.action === r.intent, '当前样本或巡检状态不满足要求')
      const [busy] =
        await tx`select 1 from composition_runs where space=${s} and issuer=${issuer} and flow=${r.flow} and state='running' and created_at>now()-interval '10 minutes'`
      ensure(!busy, '仍有执行中的请求，请稍后再审')
      if (r.intent === 'start' && r.candidate) {
        await tx`update flow_rollouts set state='finished',due=null,lease=null,intent=null,revision=revision+1,note='已转入对照实验'
       where space=${s} and issuer=${issuer} and flow=${r.flow} and state='watch'`
        await tx`update composition_versions set reviewer=${member},reason=${note} where space=${s} and issuer=${issuer} and id=${r.flow} and version=${r.candidate}`
      }
      if (r.intent === 'promote') {
        await tx`update composition_versions set state='archived' where space=${s} and issuer=${issuer} and id=${r.flow} and version=${r.baseline}`
        await tx`update composition_versions set state='published',reviewer=${member},reason=${note},changed_at=now() where space=${s} and issuer=${issuer} and id=${r.flow} and version=${r.candidate}`
      }
      const state =
        r.intent === 'finish' ? 'finished' : !r.candidate ? 'watch' : r.intent === 'promote' ? 'full' : 'canary'
      const percent =
        r.intent === 'start'
          ? r.candidate
            ? r.config.percent
            : 0
          : r.intent === 'expand'
            ? 50
            : r.candidate
              ? 100
              : 0
      await tx`update flow_rollouts set state=${state},percent=${percent},intent=null,assigned=0,checked_at=case when ${state === 'full' || state === 'finished'} then checked_at else null end,
     due=case when ${state === 'finished'} then null else clock_timestamp() end,lease=null,expires_at=null,revision=revision+1,
     changed_at=now(),note=${note} where ${where}`
    }
    await audit(tx, s, actor, approve ? '批准运营决策' : '退回或撤回运营决策', r.id, {
      intent: r.intent,
      note,
      evidence: result.evidence,
    })
    return { state: approve ? 'approved' : 'cancelled' }
  })
}

export async function inspectNext(
  db: Pool,
  resolve: (r: Rollout) => Promise<Access>,
  connection: Connection | null,
  space?: string,
) {
  const [r] = await db<Rollout[]>`with chosen as (select space,issuer,id from flow_rollouts
   where due<=clock_timestamp() and (lease is null or expires_at<=clock_timestamp()) and (${space ?? null}::text is null or space=${space ?? null})
   order by due for update skip locked limit 1)
   update flow_rollouts r set lease=${randomUUID()},expires_at=clock_timestamp()+interval '90 seconds'
   from chosen c where (r.space,r.issuer,r.id)=(c.space,c.issuer,c.id) returning r.*`
  if (!r) return false
  const s = r.space
  const key = (tx: DB) => tx`${scope(tx, r)} and lease=${r.lease} and expires_at>clock_timestamp()`
  try {
    await db.begin(async (tx) => {
      await lock(tx, s)
      await expireClaims(tx, s, r.issuer)
    })
    const u = await resolve(r)
    const { member, current } = workspaceAccess(s, u)
    const guard = async (tx: DB) => {
      await lock(tx, s)
      await current(tx)
      checkRequest(u.view.current, '/api/governance', { action: 'inspect' })
      ensure(
        r.author === u.actor.id &&
          r.member === u.identity.user.key &&
          r.issuer === u.identity.issuer &&
          r.grant_id === (await currentGrant(tx, s, u)),
        '委托失效',
        403,
      )
      const [ok] = await tx`select id from flow_rollouts where ${key(tx)} for update`
      ensure(ok, '巡检已交接')
      const d = await directory(tx, s, u, s === pilotSpace ? connection : null)
      return { d, rows: await validated(tx, r, d, u) }
    }
    const { d, rows } = await db.begin(guard)
    const samples: Sample[] = []
    const recheck = async () => {
      await db.begin(guard)
    }
    for (const v of rows) {
      await recheck()
      const out = await startTrace(db, s, r.issuer, 'inspection', 'probe', () =>
        execute(db, s, u, member, d, v.graph, undefined, recheck),
      )
      samples.push(measurement(r, v, out.trace, !!out.error))
    }
    await db.begin(async (tx) => {
      await guard(tx)
      await observe(tx, r, r.lease!, 'probe', samples)
      await tx`update flow_rollouts set lease=null,expires_at=null,checked_at=clock_timestamp(),due=clock_timestamp()+${r.config.minutes}::int*interval '1 minute'
      where ${key(tx)}`
    })
  } catch {
    await db.begin(async (tx) => {
      await lock(tx, s)
      const [ok] =
        await tx`update flow_rollouts set state=${r.candidate ? 'blocked' : 'finished'},intent=null,note='授权、依赖或巡检服务已变化，已停止自动运行',
      lease=null,due=null,expires_at=null,revision=revision+1,changed_at=now() where ${key(tx)} returning id`
      if (ok) await audit(tx, s, r.author, '巡检暂停', r.id, { flow: r.flow })
    })
  }
  return true
}
export function startInspections(db: Pool, c: Connection | null) {
  let stopped = false,
    timer: NodeJS.Timeout | undefined
  async function tick() {
    const more = await hostRequest
      .run({}, () => inspectNext(db, (r) => jobAccess(db, c, r.space, r), c))
      .catch(() => false)
    if (!stopped) timer = setTimeout(() => void tick(), more ? 200 : 5000)
  }
  void tick()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

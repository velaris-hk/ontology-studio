import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { audit, type DB } from './db.ts'
import type { Access } from './access.ts'
import { plan, type Resources } from './capabilities.ts'
import { workspaceAccess, hash } from './module-access.ts'
import { ensure } from './shared.ts'
import { currentGrant } from './job-grants.ts'
import { summarize } from './flow-health.ts'
import type { Diagram, Step } from '../modules/flow.ts'

export const safeguards = z.strictObject({
  minutes: z.int().min(1).max(1440),
  percent: z.union([z.literal(10), z.literal(25), z.literal(50)]),
  minimum: z.int().min(1).max(10000),
  warnings: z.int().min(0).max(500),
  ms: z.int().min(100).max(120000),
})
export type Safeguards = z.infer<typeof safeguards>
export type Release = {
  id: string
  version: number
  graph: Diagram
  author: string
  state: string
  policy: number
  seal: string
  trial: string
  actor: string
}
export type Rollout = {
  space: string
  issuer: string
  id: string
  flow: string
  baseline: number
  candidate: number | null
  policy: number
  author: string
  member: string
  grant_id: string | null
  config: Safeguards
  seal: string
  revision: number
  state: 'pending' | 'watch' | 'canary' | 'full' | 'rolled' | 'finished' | 'rejected' | 'blocked'
  intent: 'start' | 'expand' | 'promote' | 'finish' | 'rollback' | null
  proposer: string
  subject: string
  percent: number
  assigned: number
  note: string
  checked_at: string | null
  due: string | null
  lease: string | null
}

export function stamp(
  d: Resources,
  s: string,
  issuer: string,
  policy: number,
  r: Pick<Release, 'id' | 'version' | 'graph' | 'author'>,
) {
  const { id, version, graph, author } = r
  return hash({ s, issuer, policy, id, version, author, graph, pins: plan(d, graph).pins })
}

export const scope = (tx: DB, r: Pick<Rollout, 'space' | 'issuer' | 'id'>) =>
  tx`space=${r.space} and issuer=${r.issuer} and id=${r.id}`
export async function editions(
  tx: DB,
  r: Pick<Rollout, 'space' | 'issuer' | 'flow' | 'baseline' | 'candidate'>,
) {
  const rows = await tx<
    Release[]
  >`select * from composition_versions where space=${r.space} and issuer=${r.issuer} and id=${r.flow}
 and version in (${r.baseline},${r.candidate}) order by version`
  ensure(rows.length === (r.candidate ? 2 : 1), '编排版本已变化')
  return rows
}
function pin(r: Pick<Rollout, 'config' | 'space' | 'issuer' | 'policy'>, d: Resources, rows: Release[]) {
  return hash([
    r.config,
    rows.map((v) => {
      ensure(
        v.policy === r.policy && stamp(d, r.space, r.issuer, r.policy, v) === v.seal,
        '版本、依赖或权限已更新',
      )
      ensure(
        !v.graph.nodes.some((n) => ['upload', 'extract'].includes(n.use) || d.hub.entries.get(n.use)?.remote),
        '定时巡检仅允许在用本体或已固定的方案包，不能自动调用外部模块',
      )
      return [v.seal, v.trial]
    }),
  ])
}
export async function validated(tx: DB, r: Rollout, d: Resources, u: Access) {
  const rows = await editions(tx, r)
  const full = r.state === 'full'
  ensure(
    r.policy === u.view.version &&
      rows[0].state === (full ? 'archived' : 'published') &&
      (!rows[1] || rows[1].state === (full ? 'published' : 'pending')) &&
      r.seal === pin(r, d, rows),
    '巡检版本或策略已失效',
  )
  return rows
}
export async function createRollout(
  tx: DB,
  s: string,
  u: Access,
  d: Resources,
  flow: string,
  baseline: number,
  candidate: number | null,
  config: Safeguards,
) {
  const issuer = u.identity.issuer,
    policy = u.view.version,
    author = u.actor.id,
    member = u.identity.user.key
  const id = randomUUID(),
    grant = await currentGrant(tx, s, u)
  const rows = await editions(tx, { space: s, issuer, flow, baseline, candidate })
  ensure(
    rows[0].state === 'published' && (!candidate || rows[1].state === 'pending'),
    '需要已发布的原版和已试跑的候选',
  )
  if (!candidate) {
    const [pending] =
      await tx`select 1 from composition_versions where space=${s} and issuer=${issuer} and id=${flow} and state in ('draft','pending')`
    ensure(!pending, '请先处理当前修订')
  }
  const seal = pin({ space: s, issuer, policy, config }, d, rows)
  const [busy] = await tx`select 1 from flow_rollouts where space=${s} and issuer=${issuer} and flow=${flow}
  and state in ('pending','watch','canary','full','blocked') and (${!candidate} or candidate is not null or state='pending')`
  ensure(!busy, '请先处理现有巡检或灰度申请')
  await tx`insert into flow_rollouts(space,issuer,id,flow,baseline,candidate,policy,author,member,grant_id,config,seal,state,intent,proposer,subject,note)
 values(${s},${issuer},${id},${flow},${baseline},${candidate},${policy},${author},${member},${grant},${tx.json(config)},${seal},'pending','start',${author},${workspaceAccess(s, u).member},'等待独立审核')`
  await audit(tx, s, author, '提交持续巡检', id, { flow, baseline, candidate: candidate ?? 0, seal })
  return id
}

// The caller already holds the workspace lock. Only 'run' of the public edition can enter this allocator.
export async function routeRun(tx: DB, s: string, u: Access, d: Resources, flow: string, version: number) {
  const [r] = await tx<
    Rollout[]
  >`select * from flow_rollouts where space=${s} and issuer=${u.identity.issuer} and flow=${flow}
  and state in ('canary','full','blocked','watch') for update`
  if (!r) return
  // Keep the approved original serving during warm-up or suspension of a candidate.
  if ((r.state === 'blocked' || (r.state === 'canary' && !r.checked_at)) && version === r.baseline) return
  ensure(r.state !== 'blocked', '巡检授权或版本失效，已停止分流，请先恢复原版')
  const rows = await validated(tx, r, d, u)
  ensure(version === (r.state === 'full' ? r.candidate : r.baseline), '请从当前已发布版本运行')
  if (r.candidate) {
    const [fresh] =
      await tx`select 1 from flow_rollouts where ${scope(tx, r)} and checked_at>clock_timestamp()-(${r.config.minutes * 2 + 1}::int*interval '1 minute')`
    if (!fresh && r.state === 'canary') return
    ensure(fresh, '请等待最新一轮巡检通过')
  }
  // The server owns assignment. A user-selected request UUID cannot force a particular arm.
  const [slot] = await tx`update flow_rollouts set assigned=assigned+1 where ${scope(tx, r)} returning assigned`
  const experimental = (slot.assigned * r.percent) % 100 < r.percent
  return { id: r.id, edition: rows[experimental ? 1 : 0] }
}
export async function stopExperiment(tx: DB, r: Rollout, note: string, actor: string) {
  if (r.candidate) {
    const [v] = await tx`update composition_versions set state='archived',
     reviewer=coalesce(reviewer,${actor}),reason=${note},changed_at=now() where space=${r.space} and issuer=${r.issuer} and id=${r.flow}
     and version=${r.candidate} and state in ('pending','published') returning state`
    ensure(v, '候选状态已变化')
    const [base] = await tx`update composition_versions set state='published',changed_at=now()
    where space=${r.space} and issuer=${r.issuer} and id=${r.flow} and version=${r.baseline} and state in ('published','archived') returning version`
    ensure(base, '原版已变化')
  }
  await tx`update flow_rollouts set state=${r.candidate ? 'rolled' : 'finished'},percent=0,intent=null,due=null,lease=null,expires_at=null,
    revision=revision+1,note=${note},changed_at=now() where ${scope(tx, r)}`
  await audit(tx, r.space, actor, '停止试用并恢复原版', r.id, { note, baseline: r.baseline })
}
export type Sample = { edition: number; failed: boolean; ms: number; warnings: number; issue: string }
export function measurement(
  r: Rollout,
  v: Pick<Release, 'version' | 'graph'>,
  steps: Step[],
  failed: boolean,
): Sample {
  const h = summarize(v.graph, [{ state: failed ? 'failed' : 'done', steps, id: '' }])
  const issue = failed
    ? '执行失败'
    : h.warnings > r.config.warnings
      ? '告警超过上限'
      : h.meanMs > r.config.ms
        ? '耗时超过上限'
        : ''
  return { edition: v.version, failed, ms: h.meanMs, warnings: h.warnings, issue }
}
export async function observe(tx: DB, r: Rollout, id: string, source: 'probe' | 'traffic', samples: Sample[]) {
  for (const sample of samples) {
    const { edition, failed, warnings, ms, issue } = sample
    await tx`insert into rollout_samples(space,issuer,rollout,id,edition,source,percent,failed,warnings,ms,issue)
    values(${r.space},${r.issuer},${r.id},${id},${edition},${source},${r.percent},${failed},${warnings},${ms},${issue}) on conflict do nothing`
  }
  const alert = samples.find((t) => t.issue && t.edition === r.candidate) ?? samples.find((t) => t.issue)
  if (alert) {
    const note =
      'V' + alert.edition + ' ' + alert.issue + ' · ' + alert.warnings + ' 条告警 · ' + alert.ms + ' ms'
    await audit(tx, r.space, r.author, '巡检发现异常', r.id, { source, note })
    if (r.candidate === alert.edition) {
      await stopExperiment(tx, r, '触发预授权回滚，' + note, r.author)
      return
    }
    await tx`update flow_rollouts set note=${note},changed_at=now() where ${scope(tx, r)}`
  } else if (source === 'probe') {
    await tx`update flow_rollouts set note='巡检通过',changed_at=now() where ${scope(tx, r)}`
  }
}
export async function observeRun(
  tx: DB,
  s: string,
  issuer: string,
  id: string,
  rollout: string,
  v: Pick<Release, 'version' | 'graph'>,
  steps: Step[],
  failed: boolean,
) {
  const [r] = await tx<
    Rollout[]
  >`select * from flow_rollouts where space=${s} and issuer=${issuer} and id=${rollout} for update`
  if (r && ['watch', 'canary', 'full'].includes(r.state))
    await observe(tx, r, id, 'traffic', [measurement(r, v, steps, failed)])
}

// Caller holds the same workspace lock as the allocator. A lost process must count as a failed
// observation even when there is no more foreground traffic.
export async function expireClaims(tx: DB, s: string, issuer: string) {
  const lost = await tx`update composition_runs set state='failed',error='运行超时，请发起新的一次运行'
    where space=${s} and issuer=${issuer} and state='running' and created_at<=now()-interval '10 minutes' returning id,version,rollout`
  for (const missed of lost) {
    if (!missed.rollout) continue
    const [r] = await tx<
      Rollout[]
    >`select * from flow_rollouts where space=${s} and issuer=${issuer} and id=${missed.rollout} for update`
    if (r && ['canary', 'full', 'watch'].includes(r.state))
      await observe(tx, r, missed.id, 'traffic', [
        { edition: missed.version, failed: true, ms: 600000, warnings: 0, issue: '执行超时' },
      ])
  }
}

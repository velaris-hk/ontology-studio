import { z } from 'zod'
import { audit, type DB } from './db.ts'
import { authority, type Authority } from './org-access.ts'
import { ensure } from './shared.ts'
import { fingerprint } from './implementation.ts'
import { observations, type Observation } from './knowledge-analytics.ts'
import { allocate, evaluatePhase } from './trial-evaluation.ts'
import type { Identity } from './knowledge-signals.ts'
import type { Access } from './access.ts'
import type { Row } from './knowledge.ts'
import type { Report } from '../examples/governance.ts'
import type { Trial, TrialPlan, TrialScope, DirectoryOptions } from '../examples/knowledge-trial.ts'

const field = z.string().max(128)
export const rolloutSchema = z.strictObject({
  scenario: field.nullable(),
  unit: field,
  post: field,
  profile: field,
  orgVersion: z.number().int().nonnegative(),
  percent: z.number().int().min(1).max(99),
  minimum: z.number().int().min(2).max(100000),
  limit: z.number().int().min(1).max(100),
})
const stamp = z.string().regex(/^[a-f0-9]{64}$/)
const base = { id: z.uuid(), cursor: stamp, trial: z.uuid(), request: z.uuid(), stamp }
export const decisionActions = [
  z.strictObject({
    action: z.literal('requestTrial'),
    ...base,
    step: z.enum(['expand', 'promote', 'rollback', 'revise']),
    percent: z.number().int().min(1).max(99).optional(),
    reason: z.string().trim().min(3).max(240),
  }),
  z.strictObject({
    action: z.literal('decideTrial'),
    ...base,
    step: z.enum(['approve', 'reject', 'cancel']),
    note: z.string().trim().min(3).max(240),
  }),
] as const
type DecisionCommand = z.infer<(typeof decisionActions)[number]>

export function trialOptions(
  auth: Authority | undefined,
  issuer: string,
  audience: string[],
): DirectoryOptions {
  const cfg = auth?.company === issuer ? auth.config : null
  return {
    version: cfg ? auth!.version : 0,
    units: cfg?.units.map((x) => ({ id: x.id, name: x.name })) ?? [],
    posts:
      cfg?.posts
        .filter((x) => x.enabled && auth!.directory.positions.some((p) => p.key === x.key && p.active))
        .map((x) => ({ id: x.key, name: x.title })) ?? [],
    profiles: audience.filter((x) => x === 'operator' || x === 'owner'),
  }
}
export function planFor(input: TrialScope, options: DirectoryOptions, scenario: string | null): TrialPlan {
  ensure(input.scenario === scenario && input.orgVersion === options.version, '对应场景或组织方案已变化')
  const unit = options.units.find((x) => x.id === input.unit),
    post = options.posts.find((x) => x.id === input.post)
  ensure(
    (!input.unit || unit) &&
      (!input.post || post) &&
      (!input.profile || options.profiles.includes(input.profile)) &&
      options.profiles.length,
    '试用范围未获授权',
    403,
  )
  return { ...input, unitName: unit?.name ?? '全部组织', postName: post?.name ?? '全部岗位' }
}
export function included(plan: TrialScope, u: Access, auth: Authority | undefined, scenario: string) {
  const { user, issuer } = u.identity
  if (
    !plan.scenario ||
    plan.scenario !== scenario ||
    !['owner', 'operator'].includes(u.view.current.key) ||
    (plan.profile && plan.profile !== u.view.current.key) ||
    user.status !== 'active'
  )
    return false
  if (!plan.unit && !plan.post) return true
  if (auth?.company !== issuer || auth.version !== plan.orgVersion) return false
  const local = auth.config?.people.find((m) => m.key === user.key)
  const member = auth.directory.members.find((m) => m.key === user.key && m.status === 'active')
  if (!local || !member || (plan.unit && local.unit !== plan.unit)) return false
  return (
    !plan.post ||
    !!(
      user.roles.includes(plan.post) &&
      member.roles.includes(plan.post) &&
      !local.denied.includes(plan.post) &&
      auth.config?.posts.some((p) => p.key === plan.post && p.enabled) &&
      auth.directory.positions.some((p) => p.key === plan.post && p.active)
    )
  )
}

type Session = {
  id: string
  lesson_id: string
  original: number
  candidate: number
  phase: number
  state: Trial['state']
  percent: number
  rollout: TrialPlan
  policy: number
  fee: number | null
  oldText: string
  newText: string
  edition: number
  started_at: Date
  expired: boolean
  expires: Date
  seed: string
}
async function trials(tx: DB, space: string, issuer: string, ids: string[], running = false) {
  if (!ids.length) return []
  return tx<Session[]>`select t.*, c.rollout,c.policy,(c.impact->'settings'->>'unitCostFen')::int as fee,
 b.guidance as "oldText", b.edition, n.guidance as "newText",b.valid_until as expires,b.valid_until<=now() as expired
 from lesson_trials t join lesson_changes c on (c.space,c.issuer,c.lesson_id,c.id)=(t.space,t.issuer,t.lesson_id,t.id)
 join lesson_editions b on (b.space,b.issuer,b.lesson_id,b.revision)=(t.space,t.issuer,t.lesson_id,t.original)
 join lesson_editions n on (n.space,n.issuer,n.lesson_id,n.revision)=(t.space,t.issuer,t.lesson_id,t.candidate)
 where t.space=${space} and t.issuer=${issuer} and t.lesson_id in ${tx(ids)} and (not ${running} or t.state='running') and t.state<>'withdrawn' order by t.started_at desc`
}
const blocked = (t: Session, policy: number, options: DirectoryOptions) => {
  if (t.expired) return '原版已过期，暂停分配'
  if (t.policy !== policy || options.version !== t.rollout.orgVersion) return '授权或组织方案已变化'
  if (t.rollout.post && !options.posts.some((x) => x.id === t.rollout.post)) return '岗位已停用'
  return ''
}

// No candidate content is exposed through general search during a case trial.
export async function defaults(tx: DB, who: Identity, rows: Row[]) {
  const list = await trials(
    tx,
    who.space,
    who.issuer,
    rows.filter((x) => x.state === 'published').map((r) => r.id),
    true,
  )
  return rows.map((r) => {
    const t = list.find((t) => t.lesson_id === r.id)
    return t
      ? {
          ...r,
          revision: t.original,
          guidance: t.oldText,
          valid_until: t.expires,
          expired: r.expired || t.expired,
        }
      : r
  })
}

// Called only during first insert under the workspace lock. Out-of-scope records do not count as controls.
export async function allocation(
  tx: DB,
  s: string,
  u: Access,
  row: { id: string; revision: number; scenario: string },
  entry: string,
) {
  const issuer = u.identity.issuer
  const [t] = await trials(tx, s, issuer, [row.id], true)
  if (!t) return { revision: row.revision }
  if (t.expired) return
  const fallback = { revision: t.original }
  const auth = await authority(tx, s)
  if (blocked(t, u.view.version, trialOptions(auth, issuer, [])) || !included(t.rollout, u, auth, row.scenario))
    return fallback
  const who = {
    space: s,
    issuer,
    member: u.identity.user.key,
    policy: u.view.version,
    profile: u.view.current.key,
  }
  const rows = (await observations(tx, who, [row.id])).filter((x) => x.trial_id === t.id)
  if (evaluatePhase(rows, t.rollout, t.fee, t.phase).paused) return fallback
  const index = rows.filter((x) => x.entry === entry && x.phase === t.phase).length
  const arm = allocate(t.seed + ':' + t.phase + ':' + entry, t.percent, index)
  return { revision: arm === 'variant' ? t.candidate : t.original, trial: t.id, arm, phase: t.phase }
}

export async function trialReports(
  tx: DB,
  who: Identity,
  ids: string[],
  samples: Observation[],
  options: DirectoryOptions,
  share: boolean,
  curate: boolean,
) {
  const { space, issuer, member, policy } = who
  const list = await trials(tx, space, issuer, ids)
  const decisions = list.length
    ? await tx`select * from trial_decisions where space=${space} and issuer=${issuer} and lesson_id in ${tx(ids)} order by submitted_at desc`
    : []
  return list.map((t) => {
    const rows = samples.filter((r) => r.trial_id === t.id && r.lesson_id === t.lesson_id)
    const result = evaluatePhase(
      rows,
      t.rollout,
      t.fee,
      t.phase,
      t.state === 'running' ? blocked(t, policy, options) : '',
    )
    const stamp = fingerprint([
      space,
      issuer,
      t.id,
      t.phase,
      t.percent,
      t.candidate,
      t.rollout,
      policy,
      result,
      rows.map((r) => [r.trace, r.state, r.invalid, r.resolved, r.arm, r.phase, r.revision, r.entry]),
    ])
    const records = decisions.filter((d) => d.trial_id === t.id && d.lesson_id === t.lesson_id)
    const p = records.find((x) => x.state === 'pending')
    const trial: Trial = {
      id: t.id,
      phase: t.phase,
      state: t.state,
      base: t.edition,
      version: t.edition + 1,
      started: t.started_at.toISOString(),
      original: t.oldText,
      wording: t.newText,
      plan: t.rollout,
      percent: t.percent,
      result,
      stamp,
      canRequest: share && !p && t.state === 'running',
      pending: p
        ? {
            id: p.id,
            action: p.action,
            reason: p.reason,
            percent: p.percent ?? undefined,
            stale: p.snapshot !== stamp,
            canReview: curate && p.author !== member,
            canCancel: p.author === member,
          }
        : undefined,
      history: records
        .filter((d) => d.state !== 'pending')
        .map((d) => ({
          action: d.action,
          percent: d.percent ?? undefined,
          state: d.state,
          reason: d.reason,
          note: d.note,
          at: d.decided_at.toISOString(),
          comparison: d.comparison.stage?.all ?? d.comparison.all,
        })),
    }
    return { lesson: t.lesson_id, trial }
  })
}

export async function handleDecision(tx: DB, who: Identity, actor: string, r: Report, x: DecisionCommand) {
  const { space, issuer, member } = who,
    t = r.trial
  ensure(t && t.state === 'running' && t.id === x.trial, '没有可操作的试用', 403)
  const validateGrowth = (action: string, percent?: number) => {
    const grow = action === 'expand'
    ensure(
      grow ? percent && percent > t.percent : percent === undefined,
      '扩大比例必须高于当前试用比例，其他决定不能修改比例',
    )
    if (grow || action === 'promote')
      ensure(t.plan.scenario && t.result.safeToGrow, '有效样本不足或存在风险，不能扩大发布')
  }
  if (x.action === 'requestTrial') {
    const [prior] =
      await tx`select * from trial_decisions where space=${space} and issuer=${issuer} and id=${x.request}`
    if (prior) {
      ensure(
        prior.author === member &&
          prior.trial_id === t.id &&
          prior.action === x.step &&
          prior.reason === x.reason &&
          prior.snapshot === x.stamp &&
          prior.percent === (x.percent ?? null),
        '重复申请内容已变化',
      )
      return
    }
    ensure(t.canRequest, '当前岗位不能提交试用决定或已有待审申请', 403)
    ensure(t.stamp === x.stamp, '实验样本或方案已变化，请刷新后重新核对')
    validateGrowth(x.step, x.percent)
    await tx`insert into trial_decisions(space,issuer,lesson_id,trial_id,id,phase,action,percent,author,reason,snapshot,comparison)
   values(${space},${issuer},${x.id},${t.id},${x.request},${t.phase},${x.step},${x.percent ?? null},${member},${x.reason},${x.stamp},${tx.json(t.result)})`
    await audit(tx, space, actor, '提交知识试用决定', x.id, {
      request: x.request,
      step: x.step,
      phase: t.phase,
    })
    return
  }
  const p = t.pending
  ensure(
    p && p.id === x.request && (x.step === 'cancel' ? p.canCancel : p.canReview),
    '没有可处理的申请或不能自行审核',
    403,
  )
  const next = x.step === 'approve' ? 'approved' : x.step === 'reject' ? 'rejected' : 'cancelled'
  if (x.step === 'approve') {
    ensure(!p.stale && x.stamp === t.stamp, '试用依据或样本已变化，请退回后重新核对')
    validateGrowth(p.action, p.percent)
    if (p.action === 'expand') {
      await tx`update lesson_trials set percent=${p.percent!},phase=phase+1 where space=${space} and issuer=${issuer} and lesson_id=${x.id} and id=${t.id} and state='running'`
    } else {
      if (p.action !== 'promote') {
        // Append a restorative edition. Neither prior edition nor any pinned case is overwritten.
        const [restored] =
          await tx`update enterprise_lessons l set revision=l.revision+1,guidance=e.guidance,valid_until=e.valid_until
     from lesson_editions e where (l.space,l.issuer,l.id)=(${space},${issuer},${r.id}) and l.state='published' and l.revision=${r.revision}
     and (e.space,e.issuer,e.lesson_id,e.edition)=(l.space,l.issuer,l.id,${t.base}) returning l.revision,l.guidance,l.valid_until`
        ensure(restored, '知识已变化，不能覆盖当前版本')
        await tx`insert into lesson_editions(space,issuer,lesson_id,revision,edition,guidance,author,reviewer,note,published_at,valid_until)
     select space,issuer,lesson_id,${restored.revision},${t.version + 1},${restored.guidance},author,${member},${x.note},now(),${restored.valid_until}
     from trial_decisions where space=${space} and issuer=${issuer} and id=${p.id}`
      }
      await tx`update lesson_trials set state=${p.action},ended_at=now() where space=${space} and issuer=${issuer} and lesson_id=${x.id} and id=${t.id} and state='running'`
    }
  }
  const [done] =
    await tx`update trial_decisions set state=${next},reviewer=${member},note=${x.note},decided_at=now()
 where space=${space} and issuer=${issuer} and lesson_id=${r.id} and trial_id=${t.id} and id=${p.id} and state='pending' returning id`
  ensure(done, '决定已处理')
  await audit(tx, space, actor, '处理知识试用决定', r.id, { request: p.id, step: p.action, state: next })
}

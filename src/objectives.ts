import { routeFor } from '../examples/organization.ts'
import { z } from 'zod'
import {
  type Assignment,
  type GoalDesk,
  type GoalSpec,
  type Goal,
  type Plan,
  type Proposal,
  type Reading,
  type Step,
  goalQuestion,
  metrics,
} from '../examples/objectives.ts'
import { toolsFor } from '../examples/workspace.ts'
import { can, inRange } from '../examples/access.ts'
import type { Governance } from '../examples/governance.ts'
import type { Access } from './access.ts'
import type { Scope } from './workspace-data.ts'
import { audit, type DB, type Pool } from './db.ts'
import { verifyAccess } from './foundry-workbench.ts'
import { currentGrant, type Owner } from './job-grants.ts'
import { ensure, Problem } from './shared.ts'
import { assertSafe, fingerprint } from './implementation.ts'
import { authority, locallyAllowed } from './org-access.ts'
import { lock } from './catalog.ts'
import { objectiveIntent, request, day } from './objective-measures.ts'
import { readMetric, readingStamp } from './objective-sources.ts'
import { keyFor } from './objective-planner.ts'
import type { Identity } from './knowledge-signals.ts'

const stamp = z.string().regex(/^[0-9a-f]{64}$/)
const note = z.string().trim().min(3).max(240)
const edit = { id: z.uuid(), revision: z.number().int().positive() }
export const goalActions = [
  z.strictObject({ action: z.literal('submitGoal'), id: z.uuid(), cursor: stamp, token: stamp }),
  z.strictObject({
    action: z.literal('decideGoal'),
    ...edit,
    cursor: stamp,
    step: z.enum(['approve', 'return', 'pause', 'resume', 'finish']),
    note,
  }),
  z.strictObject({ action: z.literal('scanGoal'), ...edit, cursor: stamp, report: z.boolean() }),
  z.strictObject({
    action: z.literal('goalPlan'),
    ...edit,
    goal: z.uuid(),
    cursor: stamp,
    step: z.enum(['approve', 'return', 'complete']),
    note,
  }),
] as const
type Command = z.infer<(typeof goalActions)[number]>
export function isGoal(c: { action: string }): c is Command {
  return goalActions.some((x) => x.shape.action.value === c.action)
}
export type RecordGoal = Owner & {
  space: string
  id: string
  submitted: string
  policy: number
  revision: number
  spec: GoalSpec
  stage: Goal['stage']
  baseline: Reading
  basis: string
  starts: Date
  deadline: Date
  report_at: Date
  next_at: Date
  lease?: string
  lease_until?: Date
  issue?: string
  note?: string
}
type StoredPlan = {
  space: string
  issuer: string
  objective: string
  id: string
  revision: number
  seq: number
  segment: string
  stage: Plan['stage']
  basis: string
  proposal: Proposal
  completed: Plan['completed']
  note?: string
}
type Context = { tx: DB; who: Identity; u: Access; v: Scope; g?: Governance }
export const at = (tx: DB, r: RecordGoal) => tx`space=${r.space} and issuer=${r.issuer} and id=${r.id}`
export const child = (tx: DB, r: RecordGoal) =>
  tx`space=${r.space} and issuer=${r.issuer} and objective=${r.id}`
function visible(r: RecordGoal, g?: Governance) {
  return (
    metrics[r.spec.metric].source === 'graph' ||
    r.baseline.segments.every((x) =>
      g?.reports.some(
        (k) => k.id === x.id && !k.findings.some((i) => ['outdated', 'expired'].includes(i.kind)),
      ),
    )
  )
}
function own(r: RecordGoal, u: Access, who: Identity) {
  return (
    r.member === u.identity.user.key &&
    r.author === u.actor.id &&
    r.submitted === who.member &&
    u.view.current.key === 'owner'
  )
}
function next(p: StoredPlan) {
  return p.proposal.steps[p.completed.length]
}
async function advance(tx: DB, r: RecordGoal, p: StoredPlan, actor: string, note: string) {
  ensure(
    r.stage === 'active' && r.deadline.getTime() > Date.now() && p.stage === 'working' && next(p),
    '这项协作已经结束。',
  )
  const done = p.completed.length + 1 === p.proposal.steps.length
  await tx`update objective_plans set completed=completed||${tx.json([{ note, at: new Date().toISOString() }])}::jsonb,revision=revision+1,
 stage=${done ? 'measuring' : 'working'},changed_at=now() where ${child(tx, r)} and id=${p.id}`
  if (done)
    await tx`update objectives set next_at=now(),lease=null,lease_until=null,revision=revision+1 where ${at(tx, r)}`
  await audit(tx, r.space, actor, '目标协作交接', p.id, { step: p.completed.length + 1, objective: r.id })
}
async function draft(ctx: Context, q: string) {
  const intent = request(q)
  const baseline = await readMetric(ctx, intent.metric, '', Date.now(), undefined, q)
  ensure(
    baseline.n && baseline.value != null,
    metrics[intent.metric].source === 'graph'
      ? '请先登记对象并发布适用的模型。'
      : '近 30 天缺少有效签收记录。可先设定本体的资料覆盖率目标。',
  )
  const scope = baseline.segments.map((x) => x.id).join(',')
  const spec = intent.resolve(baseline.value, scope)
  return { spec, baseline, token: fingerprint([ctx.who, spec, readingStamp(baseline)]) }
}
export async function objectives(ctx: Context, q: string, x?: Command): Promise<GoalDesk | undefined> {
  const { tx, who, u, g } = ctx,
    { space, issuer, policy, member } = who
  const tools = toolsFor(u.view.current)
  if (!tools.includes('govern') || !g) {
    ensure(!x, '当前身份未获目标管理权限', 403)
    return
  }
  const canCreate = u.view.current.key === 'owner' && tools.includes('share')
  const canReview = tools.includes('curate')
  const desk: GoalDesk = { canCreate, items: [] }
  if (canCreate && goalQuestion(q) && objectiveIntent(q) && (!x || x.action === 'submitGoal')) {
    try {
      desk.preview = await draft(ctx, q)
    } catch (e) {
      if (!(e instanceof Problem) || e.status !== 409) throw e
      desk.hint = e.message
    }
  }
  if (x?.action === 'submitGoal') {
    ensure(canCreate, '请由持有后台授权的建模管理员提交目标。', 403)
    const d = desk.preview
    ensure(d && d.token === x.token, '目标或基线已变化，请重新描述目标。')
    const grant = await currentGrant(tx, space, u)
    const [created] =
      await tx`insert into objectives(space,issuer,id,member,author,submitted,policy,grant_id,spec,baseline,basis)
  values(${space},${issuer},${x.id},${u.identity.user.key},${u.actor.id},${member},${policy},${grant},${tx.json(d.spec)},${tx.json(d.baseline)},${readingStamp(d.baseline)})
  on conflict do nothing returning id`
    ensure(created, '相同范围和指标已有目标，请先处理原目标。')
    await audit(tx, space, u.actor.id, '提交运营目标', x.id)
    delete desk.preview
  } else if (x) {
    const id = x.action === 'goalPlan' ? x.goal : x.id
    const [r] = await tx<
      RecordGoal[]
    >`select * from objectives where space=${space} and issuer=${issuer} and policy=${policy} and id=${id} for update`
    ensure(r && visible(r, g), '目标不在当前授权范围', 403)
    const mine = canCreate && own(r, u, who)
    const reviewer = canReview && r.submitted !== member
    if (x.action === 'goalPlan') {
      const [p] = await tx<
        StoredPlan[]
      >`select * from objective_plans where ${child(tx, r)} and id=${x.id} for update`
      ensure(
        p && p.revision === x.revision && r.stage === 'active' && r.deadline.getTime() > Date.now(),
        '实验已更新或目标未运行。',
      )
      if (x.step === 'complete') {
        ensure(next(p)?.profile === who.profile && mine, '请由指定负责人办理。', 403)
        await advance(tx, r, p, u.actor.id, x.note)
      } else {
        ensure(reviewer && p.stage === 'pending', '请由独立审核人处理当前实验。', 403)
        if (x.step === 'approve') {
          const fresh = await readMetric(ctx, r.spec.metric, r.spec.scope, Date.now(), r.starts.getTime())
          const segment = fresh.segments.find((t) => t.id === p.segment)
          // Reviewers may not have authoring rights on a draft, so compare the pinned evidence, not draft visibility.
          ensure(
            segment &&
              fresh.rev === r.baseline.rev &&
              fresh.source === r.baseline.source &&
              keyFor({ ...segment, brief: p.proposal.brief }, r.spec) === p.basis,
            '依据或执行岗位已变化，请重新巡检。',
          )
          if (p.proposal.brief) {
            const [brief] =
              await tx`select snapshot from optimization_briefs b where b.space=${space} and b.issuer=${issuer} and b.lesson_id=${p.segment} and b.snapshot=${p.proposal.brief} and b.dismissed_by is null
              and not exists(select 1 from lesson_changes c where (c.space,c.issuer,c.lesson_id,c.brief)=(b.space,b.issuer,b.lesson_id,b.snapshot))`
            ensure(brief, '原实验草案已处理，请重新巡检。')
          }
        }
        await tx`update objective_plans set stage=${x.step === 'approve' ? 'working' : 'returned'},reviewer=${member},note=${x.note},revision=revision+1,changed_at=now() where ${child(tx, r)} and id=${p.id}`
        await audit(tx, space, u.actor.id, '审核目标实验', p.id, { decision: x.step, objective: r.id })
      }
    } else {
      ensure(x.revision === r.revision, '目标已更新，请刷新。')
      if (x.action === 'scanGoal') {
        ensure(mine && r.stage === 'active', '请由当前目标负责人安排巡检。', 403)
        ensure(!r.lease || r.lease_until!.getTime() <= Date.now(), '正在巡检，请稍后刷新。')
        await tx`update objectives set next_at=now(),report_at=case when ${x.report} then now() else report_at end,revision=revision+1 where ${at(tx, r)}`
        await audit(tx, space, u.actor.id, '安排目标巡检', id, { report: x.report })
      } else {
        const step = x.step
        if (step === 'approve' || step === 'return') {
          ensure(reviewer && r.stage === 'pending', '请由其他审核人核对目标。', 403)
          if (step === 'approve') {
            const fresh = await readMetric(ctx, r.spec.metric, r.spec.scope, Date.now())
            ensure(readingStamp(fresh) === r.basis, '审批时基线已变化，请退回并重新提交。')
          }
          await tx`update objectives set stage=${step === 'approve' ? 'active' : 'returned'},note=${x.note},reviewer=${member},
      starts=now(),deadline=now()+${r.spec.days * day}*interval '1 millisecond',next_at=now(),
      report_at=now()+${r.spec.reportDays * day}*interval '1 millisecond',revision=revision+1 where ${at(tx, r)}`
        } else {
          ensure(mine, '仅目标负责人可管理巡检。', 403)
          ensure(
            step === 'pause'
              ? r.stage === 'active'
              : step === 'resume'
                ? ['paused', 'blocked'].includes(r.stage)
                : ['blocked', 'active', 'paused', 'pending'].includes(r.stage),
            '目标状态已变化。',
          )
          if (step === 'resume') {
            const [conflict] =
              await tx`select id from objectives where space=${space} and issuer=${issuer} and policy=${policy} and id<>${r.id} and stage in ('pending','active','paused')
             and spec->>'metric'=${r.spec.metric} and spec->>'scope'=${r.spec.scope}`
            ensure(!conflict, '相同范围已有新目标，请先结束其中一个。')
          }
          const grant = step === 'resume' ? await currentGrant(tx, space, u) : r.grant_id
          await tx`update objectives set stage=${step === 'pause' ? 'paused' : step === 'resume' ? 'active' : 'finished'},
      grant_id=${grant ?? null},note=${x.note},next_at=now(),issue=null,lease=null,lease_until=null,failures=0,revision=revision+1 where ${at(tx, r)}`
        }
        await audit(tx, space, u.actor.id, '运营目标决策', id, { step, note: x.note })
      }
    }
  }
  const goals = await tx<
    RecordGoal[]
  >`select * from objectives where space=${space} and issuer=${issuer} and policy=${policy}
 order by stage in ('returned','finished'),created_at desc`
  for (const r of goals) {
    if (!visible(r, g)) continue
    const mine = canCreate && own(r, u, who),
      review = canReview && r.submitted !== member,
      live = r.stage === 'active' && r.deadline.getTime() > Date.now()
    if (
      desk.preview &&
      ['active', 'paused', 'pending'].includes(r.stage) &&
      r.spec.metric === desk.preview.spec.metric &&
      r.spec.scope === desk.preview.spec.scope
    )
      delete desk.preview
    const checks =
      await tx`select seq,observed_at,result,recap from objective_checks where ${child(tx, r)} order by seq desc limit 16`
    const reports =
      await tx`select seq,observed_at,result,recap from objective_checks where ${child(tx, r)} and recap is not null order by seq desc limit 8`
    const plans = await tx<
      StoredPlan[]
    >`select * from objective_plans where ${child(tx, r)} order by stage not in ('pending','working'),seq desc,segment`
    desk.items.push({
      id: r.id,
      stage: r.stage,
      spec: r.spec,
      revision: r.revision,
      baseline: r.baseline,
      mine,
      canReview: review && r.stage === 'pending',
      note: r.note,
      issue: r.issue,
      busy: r.stage === 'active' && (!!r.lease || r.next_at.getTime() <= Date.now()),
      starts: r.starts?.toISOString(),
      deadline: r.deadline?.toISOString(),
      next: r.next_at?.toISOString(),
      reportAt: r.report_at?.toISOString(),
      checks: [...checks, ...reports.filter((t) => !checks.some((c) => c.seq === t.seq))].map((c) => ({
        ...c.result,
        seq: c.seq,
        time: c.observed_at.toISOString(),
        recap: c.recap,
      })),
      plans: plans.map((p) => ({
        id: p.id,
        revision: p.revision,
        stage: p.stage,
        seq: p.seq,
        segment: p.segment,
        note: p.note,
        completed: p.completed,
        proposal: p.proposal,
        canReview: live && review && p.stage === 'pending',
        canAct: live && mine && p.stage === 'working' && next(p)?.profile === who.profile,
      })),
    })
  }
  return desk
}

// A post can acknowledge only its own current handoff, without seeing a goal or financial measures.
export async function assignments(db: Pool, space: string, u: Access, input: unknown) {
  const x = z
    .discriminatedUnion('action', [
      z.strictObject({ action: z.literal('list') }),
      z.strictObject({ action: z.literal('complete'), ...edit, goal: z.uuid(), note }),
    ])
    .parse(input)
  assertSafe(x)
  const p = u.view.current,
    issuer = u.identity.issuer
  ensure(
    p.post &&
      can(p, 'claim') &&
      can(p, 'close') &&
      u.spaces.some((s) => s.id === space) &&
      u.identity.user.status === 'active',
    '当前岗位无办理权限',
    403,
  )
  return db.begin(async (tx) => {
    await lock(tx, space)
    await verifyAccess(tx, space, u)
    ensure(u.session.selected.get(space) === p.key, '请刷新岗位', 403)
    const org = await authority(tx, space)
    const items: Assignment[] = []
    const active = await tx<
      RecordGoal[]
    >`select * from objectives where space=${space} and issuer=${issuer} and policy=${u.view.version} and stage='active' and deadline>now() for update`
    let handled = false
    for (const r of active) {
      const plans = await tx<
        StoredPlan[]
      >`select * from objective_plans where ${child(tx, r)} and stage='working' for update`
      for (const plan of plans) {
        const step: Step | undefined = next(plan)
        if (
          !step?.post ||
          step.post !== p.post ||
          !step.entry ||
          !step.scenario ||
          !inRange(p, step.scenario, step.entry) ||
          !org?.config ||
          org.company !== issuer ||
          !locallyAllowed(org, step.post, 'handle', step.entry)
        )
          continue
        const [route] =
          await tx`select origin->>'node' as node from enterprise_lessons where space=${space} and issuer=${issuer} and id=${plan.segment} and scenario=${step.scenario} and state='published' and valid_until>now()`
        if (!route || routeFor(org.config, route.node, step.entry)?.handler !== step.post) continue
        if (x.action === 'complete' && x.goal === r.id && x.id === plan.id) {
          ensure(x.revision === plan.revision, '任务已交接，请刷新')
          await advance(tx, r, plan, u.actor.id, x.note)
          handled = true
        } else
          items.push({
            goal: r.id,
            id: plan.id,
            revision: plan.revision,
            title: step.title,
            name: step.name,
            entry: step.entry,
            work: plan.proposal.name,
          })
      }
    }
    ensure(x.action === 'list' || handled, '任务不属于当前岗位或已处理', 403)
    return items
  })
}

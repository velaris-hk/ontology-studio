import {
  isQuality,
  type Indicator,
  type Reading,
  type Snapshot,
  type ReportKind,
} from '../examples/semantic-goals.ts'
import type { Idea, Tuning } from '../examples/semantic-trial.ts'
import type { DB } from './db.ts'
import { ensure } from './shared.ts'
import type { Identity } from './knowledge-signals.ts'
import type { GoalRow } from './semantic-goals.ts'
import { measure } from './semantic-targets.ts'
import { businessRisk } from '../examples/semantic-operations.ts'

export async function inspectGoal(tx: DB, w: Identity) {
  const scope = tx`space=${w.space} and issuer=${w.issuer} and policy=${w.policy}`
  const [g] = await tx<
    (GoalRow & { clock: Date; finished: boolean; due: boolean })[]
  >`select *,now() as clock,deadline<=now() as finished,next_report<=now() as due
 from semantic_goals where ${scope} and stage='active' for update`
  if (!g) return
  ensure(g.submitted === w.member, '后台授权已变化', 403)
  const [latest] = await tx<
    { snapshot: Snapshot }[]
  >`select snapshot from semantic_goal_samples where ${scope} and goal=${g.id} order by observed_at desc limit 1`
  const { readings, signals, linked } = await measure(tx, w, g.spec, { start: g.started_at, end: g.deadline })
  const previous = latest?.snapshot.readings ?? []
  // A cold start can use an observed baseline gap to plan, never to claim a new result.
  const focus = g.finished
    ? []
    : readings
        .map((r, i) => (r.value === null ? g.baseline[i] : r))
        .filter((r) => r.gap !== null && r.gap > 0)
        .sort((a, b) => rank(b, g) - rank(a, g))
        .map((r) => r.metric)
  const report: ReportKind | null = g.finished
    ? 'final'
    : !latest
      ? 'opening'
      : g.due
        ? 'scheduled'
        : g.report_requested
          ? 'requested'
          : null
  return { g, readings, signals, previous, focus, report, linked, last: latest?.snapshot }
}
function rank(r: Reading, g: GoalRow) {
  const target = g.spec.targets.find((t) => t.metric === r.metric)!
  return (r.gap ?? 0) / Math.max(1, Math.abs(target.value))
}
type Check = NonNullable<Awaited<ReturnType<typeof inspectGoal>>>
export function aligned(ideas: Idea[], focus: Indicator[]) {
  const flags = ideas.flatMap((i) => i.signals)
  return focus.filter((k) =>
    k === 'recall'
      ? flags.includes('miss')
      : k === 'coverage'
        ? flags.includes('unknown')
        : k === 'accuracy'
          ? flags.some((s) => s === 'unknown' || s === 'wrong' || s === 'repeat')
          : true,
  )
}
// A business deviation can only prioritize a hypothesis when matching outcomes exist.
export function forScope(check: Check, metrics: Indicator[], scenarios: string[], relations: string[]) {
  return metrics.filter(
    (k) =>
      isQuality(k) ||
      check.linked.some((e) =>
        k === 'publication'
          ? e.kind === 'link' && relations.includes(e.scenario)
          : e.kind === 'run' &&
            e.synthetic === check.g.spec.simulation &&
            scenarios.includes(e.scenario) &&
            (k === 'contribution' ? e.amountCount > 0 : k === 'completion' || e.closed > 0),
      ),
  )
}

export async function recordGoalCheck(
  tx: DB,
  w: Identity,
  inspection: string,
  c: Check,
  view: Tuning,
  plans: Snapshot['plans'],
  planner: Snapshot['planner'],
) {
  const { g, report, readings, signals, previous, focus } = c
  const { space, issuer, policy } = w
  const linked = view.trials.filter((t) => t.goalId === g.id)
  // Keep the last suggested order for proposals still awaiting review, without creating another proposal.
  const waiting = new Set(linked.filter((t) => t.state === 'pending').map((t) => t.id))
  const continuing = c.last?.plans.filter((p) => waiting.has(p.id)) ?? []
  const snapshot: Snapshot = {
    at: g.clock.toISOString(),
    report,
    readings,
    previous,
    focus,
    plans: plans.length ? plans : continuing,
    signals,
    planner: plans.length || !continuing.length ? planner : c.last!.planner,
    pending: waiting.size + plans.length,
    running: linked.filter((t) => t.state === 'running').length,
    promoted: linked.filter((t) => t.state === 'promoted').length,
    risks: linked.filter(
      (t) =>
        ['running', 'promoted'].includes(t.state) &&
        (t.stale || t.results.losses || t.monitor?.losses || businessRisk(t.effects)),
    ).length,
  }
  await tx`insert into semantic_goal_samples(space,issuer,policy,goal,inspection,snapshot,report)
   values(${space},${issuer},${policy},${g.id},${inspection},${tx.json(snapshot)},${report})`
  const scope = tx`space=${space} and issuer=${issuer} and policy=${policy}`
  // A manual recap never defers the scheduled one. Missed periods yield one current reading.
  if (report)
    await tx`update semantic_goals set report_requested=false,
   next_report=case when ${g.finished} then null when next_report<=now() then least(deadline,now()+make_interval(days=>${g.spec.reportDays})) else next_report end,
   stage=case when ${g.finished} then 'finished' else stage end,
   changed_at=now(),revision=revision+1 where ${scope} and id=${g.id}`
  if (g.finished)
    await tx`update semantic_patrols set stage='paused',managed_goal=null where ${scope} and managed_goal=${g.id}`
  else
    await tx`update semantic_patrols set due=least(due,${g.deadline},(select next_report from semantic_goals where ${scope} and id=${g.id})) where ${scope}`
}

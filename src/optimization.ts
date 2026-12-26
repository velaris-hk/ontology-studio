import type { Report } from '../examples/governance.ts'
import type { Trial } from '../examples/knowledge-trial.ts'
import type { Evidence, Operations, Period, Totals } from '../examples/optimization.ts'
import type { Observation } from './knowledge-analytics.ts'
import { impactRows } from './knowledge-impact.ts'

type Signed = ReturnType<typeof impactRows>[number]
type Case = {
  scenario: string
  entry: Observation['entry']
  closed: number
  contribution: number
  elapsed: number
  rework: boolean
  steps: Set<string>
  trial?: Signed
  overlap: boolean
}

function groups<T>(rows: T[], get: (row: T) => string) {
  const result = new Map<string, T[]>()
  for (const row of rows) {
    const key = get(row)
    const items = result.get(key)
    if (items) items.push(row)
    else result.set(key, [row])
  }
  return result
}
const sum = <T>(rows: T[], f: (row: T) => number) => rows.reduce((total, r) => total + f(r), 0)

// Newcombe hybrid score interval for p(variant) - p(control), independent groups.
export function reworkInterval(a: number, n: number, b: number, m: number) {
  function wilson(count: number, size: number) {
    const p = count / size,
      z = 1.959963984540054
    const center = (count + (z * z) / 2) / (size + z * z)
    const radius = (z * Math.sqrt(size * p * (1 - p) + (z * z) / 4)) / (size + z * z)
    return { p, lower: p - center + radius, upper: center + radius - p }
  }
  if (!n || !m) return
  const base = wilson(a, n),
    test = wilson(b, m),
    d = test.p - base.p
  return {
    change: d * 100,
    interval: [
      (d - Math.hypot(test.lower, base.upper)) * 100,
      (d + Math.hypot(test.upper, base.lower)) * 100,
    ] as [number, number],
  }
}
function evidence(t: Trial, raw: Observation[], cases: Case[]): Evidence[] {
  const stages = new Set([t.phase, ...raw.map((r) => r.phase!)])
  return [...stages]
    .sort((a, b) => b - a)
    .flatMap((phase) =>
      (['native', 'agent'] as const).map((entry) => {
        const assigned = raw.filter((r) => r.entry === entry && r.phase === phase)
        const paired = cases.flatMap((c) =>
          !c.overlap && c.trial?.trial_id === t.id && c.trial.phase === phase && c.entry === entry
            ? [c.trial]
            : [],
        )
        const a = paired.filter((r) => r.arm === 'control'),
          b = paired.filter((r) => r.arm === 'variant')
        const ci = reworkInterval(
          a.filter((x) => x.rework).length,
          a.length,
          b.filter((x) => x.rework).length,
          b.length,
        )
        const caveats: string[] = []
        if (assigned.length !== paired.length) caveats.push('有未办结、无效或重叠案件')
        if (paired.some((x) => x.trace.synthetic)) caveats.push('演练数据')
        if (!ci) caveats.push('缺少对照')
        if (ci && ci.interval[0] <= 0 && ci.interval[1] >= 0) caveats.push('区间包含零')
        const missing = Math.max(0, t.plan.minimum - a.length) + Math.max(0, t.plan.minimum - b.length)
        if (missing) caveats.push('本入口距每组 ' + t.plan.minimum + ' 案还差 ' + missing + ' 案')
        if (t.result.paused) caveats.push('有未解除的风险')
        return {
          id: t.id,
          phase,
          label: entry === 'native' ? '工作流' : 'Agent',
          control: a.length,
          variant: b.length,
          minimum: t.plan.minimum,
          ...ci,
          caveats,
        }
      }),
    )
}

function totals(cases: Case[], fees: Map<string, number | null>): Totals {
  let delta = 0,
    reviewSaving = 0,
    paired = 0,
    priced = 0
  const trials = cases.flatMap((c) => (c.trial && !c.overlap ? [c.trial] : []))
  // Weight by actual exposed cases. Never extrapolate to unexposed cases or mix phases.
  for (const rows of groups(trials, (r) => [r.trial_id, r.phase, r.entry].join(':')).values()) {
    const a = rows.filter((r) => r.arm === 'control'),
      b = rows.filter((r) => r.arm === 'variant')
    if (!a.length || !b.length) continue
    const diff = (get: (r: Signed) => number) => sum(b, get) - (sum(a, get) * b.length) / a.length
    paired += b.length
    delta += diff((r) => r.trace.contribution!)
    const fee = fees.get(rows[0].trial_id!)
    if (fee != null) {
      priced += b.length
      reviewSaving -= fee * diff((r) => r.trace.checks.length)
    }
  }
  return {
    cases: cases.length,
    contribution: cases.length ? sum(cases, (c) => c.contribution) : null,
    rework: cases.filter((c) => c.rework).length,
    seconds: cases.length ? Math.round(sum(cases, (c) => c.elapsed) / cases.length / 100) / 10 : null,
    native: cases.filter((c) => c.entry === 'native').length,
    agent: cases.filter((c) => c.entry === 'agent').length,
    paired,
    delta: paired ? Math.round(delta) : null,
    priced,
    reviewSaving: priced ? Math.round(reviewSaving) : null,
  }
}

export function performance(reports: Report[], samples: Observation[], now = Date.now()): Operations {
  const names = new Map<string, string>()
  const allowed = new Map<string, string>()
  const trials: Trial[] = []
  const fees = new Map<string, number | null>()
  for (const r of reports) {
    if (!r.scenario) continue
    names.set(r.scenario, r.title.split(' · ')[0])
    allowed.set(r.id, r.scenario)
    for (const trial of [...(r.trial ? [r.trial] : []), ...(r.pastTrials ?? [])]) {
      trials.push(trial)
      fees.set(
        trial.id,
        r.versions.find((v) => v.number === trial.version)?.tracking?.forecast.settings.unitCostFen ?? null,
      )
    }
  }
  const raw = samples.filter((r) => allowed.has(r.lesson_id))
  const population = impactRows(raw)
  const enrolled = groups(
    raw.filter((x) => x.trial_id && x.trace),
    (x) => x.trace!.key,
  )
  const index = new Map<string, Case>()
  for (const r of population) {
    const c: Case = index.get(r.trace.key) ?? {
      scenario: allowed.get(r.lesson_id)!,
      entry: r.entry,
      closed: r.closed!,
      steps: new Set<string>(),
      elapsed: r.trace.elapsedMs,
      contribution: r.trace.contribution!,
      rework: false,
      overlap: (enrolled.get(r.trace.key)?.length ?? 0) > 1,
    }
    if (r.arm && r.trial_id && fees.has(r.trial_id)) {
      c.trial = r
    }
    c.rework ||= r.rework
    for (const step of r.steps ?? []) c.steps.add(step)
    index.set(r.trace.key, c)
  }
  const all = [...index.values()]
  const windows = [7, 30, 0].map((days): Period => {
    const rows = days ? all.filter((c) => c.closed >= now - days * 86400000) : all
    const byScenario = [...names]
      .map(([scenario, name]) => ({
        scenario,
        name,
        totals: totals(
          rows.filter((c) => c.scenario === scenario),
          fees,
        ),
      }))
      .sort((a, b) => b.totals.cases - a.totals.cases || a.scenario.localeCompare(b.scenario))
    const trend = [...groups(rows, (c) => new Date(c.closed + 8 * 3600000).toISOString().slice(0, 10))]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([date, list]) => ({ date, cases: list.length, contribution: sum(list, (c) => c.contribution) }))
    const shared = [...new Set(rows.flatMap((c) => [...c.steps]))]
      .sort()
      .flatMap((step) => {
        const list = rows.filter((c) => c.steps.has(step))
        const scenarios = [...new Set(list.map((c) => c.scenario))]
        return scenarios.length < 2
          ? []
          : [
              {
                step,
                scenarios,
                cases: list.length,
                rework: list.filter((c) => c.rework).length,
                contribution: sum(list, (c) => c.contribution),
              },
            ]
      })
      .sort((a, b) => b.cases - a.cases)
    const previous = days
      ? totals(
          all.filter((c) => c.closed >= now - days * 2 * 86400000 && c.closed < now - days * 86400000),
          fees,
        )
      : undefined
    return { days, total: totals(rows, fees), previous, byScenario, trend, shared }
  })
  return {
    asOf: new Date(now).toISOString(),
    source: !population.length ? 'empty' : population[0].trace.synthetic ? 'synthetic' : 'business',
    excluded: new Set(raw.filter((r) => r.trace && !index.has(r.trace.key)).map((r) => r.trace!.key)).size,
    windows,
    evidence: trials.flatMap((t) =>
      evidence(
        t,
        raw.filter((x) => x.trial_id === t.id),
        all,
      ),
    ),
    briefs: [],
  }
}

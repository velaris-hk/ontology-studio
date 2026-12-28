import type { Confidence } from '../examples/semantic-operations.ts'
import { reworkInterval } from './optimization.ts'
import { allocate } from './trial-evaluation.ts'
import { fingerprint } from './implementation.ts'
import { empty, queryTerms, score } from './term-impact.ts'
import { normalize, resolveTerms, type Asset } from '../examples/semantics.ts'
import {
  covers,
  topic,
  type Change,
  type Exposure,
  type Comparison,
  type Experiment,
} from '../examples/semantic-trial.ts'
import type { DB } from './db.ts'
import type { Identity } from './knowledge-signals.ts'
import type { Recall } from './workspace-query.ts'
import type { Knowledge } from '../examples/knowledge.ts'
import type { Sample, Assessment } from '../examples/learning.ts'

export type TrialRow = {
  goal_id: string | null
  goal_metrics: import('../examples/semantic-goals.ts').Indicator[]
  origin: Experiment['origin']
  patrol_key?: string
  id: string
  author: string
  seed: string
  percent: number
  plan: Change
  evidence: Assessment
  state: Experiment['state']
  revision: number
  request_hash: string
}
export function references(plan: Change) {
  return [plan.target, ...plan.expected, ...plan.articles.map((id) => 'knowledge:' + id)]
}
export function basis(assets: Asset[], plan: Change) {
  const targets = references(plan).map((id) => {
    const a = assets.find((t) => t.id === id)
    return a && !a.stale ? [a.id, a.stamp, a.version] : null
  })
  if (targets.some((t) => !t)) return
  const matches = plan.phrases.map((p) => {
    const r = resolveTerms(assets, p)
    return [r.ids.sort(), r.ambiguous]
  })
  return fingerprint([targets, matches])
}

// The workspace lock serializes the first eligible query from each principal.
// Switching language or an authorized role does not reroll the member's assignment.
export async function routeQuery(
  tx: DB,
  who: Identity,
  assets: Asset[],
  turn: Recall,
  memory: Knowledge | undefined,
  writing: boolean,
) {
  const fallback = () => ({ ...queryTerms(assets, turn, memory), exposure: undefined, optimized: false })
  if (!topic(turn.question) || !['records', 'memory', 'knowledge'].includes(turn.intent.type)) return fallback()
  const { space, issuer, policy, member } = who
  const rows = await tx<TrialRow[]>`select * from semantic_trials where space=${space} and issuer=${issuer}
 and policy=${policy} and state in ('running','promoted') order by changed_at desc`
  const row = rows.find((r) => covers(r.plan, turn.question) && basis(assets, r.plan) === r.plan.basis)
  if (!row) return fallback()
  const rollout = row.state === 'promoted'
  const trial = row.id
  const key = tx`space=${space} and issuer=${issuer} and trial=${trial}`
  const [prior] = rollout
    ? [{ arm: 'variant' }]
    : await tx`select arm from semantic_assignments where ${key} and member=${member}`
  if (!prior && !writing) return fallback()
  let arm: Exposure['arm'] = prior?.arm
  if (!prior) {
    const [seq] = await tx`select count(*)::int as n from semantic_assignments where ${key}`
    arm = allocate(row.seed, row.percent, seq.n)
    await tx`insert into semantic_assignments(space,issuer,trial,member,arm) values(${space},${issuer},${trial},${member},${arm})`
  }
  const alternate = memory && { ...memory, matched: [...memory.matched] }
  const other = queryTerms(assets, turn, alternate, arm === 'control' ? row.plan : undefined)
  const actual = queryTerms(assets, turn, memory, arm === 'variant' ? row.plan : undefined)
  const phrase = row.plan.phrases.findIndex((p) => normalize(p) === normalize(topic(turn.question)!))
  const exposure: Exposure = {
    trial,
    arm,
    alternative: {
      rollout,
      phrase,
      predicted: other.match.ids,
      ambiguous: other.match.ambiguous,
      recalled: alternate?.matched ?? [],
    },
  }
  return { ...actual, exposure, optimized: arm === 'variant' }
}

type Observed = Omit<Sample, 'question'> & Exposure & { member: string }
function quality(outcome: Exposure['alternative'], truth: Observed) {
  const missed = (truth.relevant ?? []).filter((k) => !outcome.recalled.includes(k)).length
  const incorrect =
    truth.expected != null &&
    (outcome.ambiguous ||
      truth.expected.length !== outcome.predicted.length ||
      truth.expected.some((id) => !outcome.predicted.includes(id)))
  return { missed, incorrect: Number(incorrect) }
}
// Assignment is per member. Keep only that member's first labeled lookup for
// the interval, even if a later query is in another language or role.
export function confidence(
  rows: Pick<Observed, 'member' | 'arm' | 'expected' | 'predicted' | 'ambiguous'>[],
): Confidence {
  const seen = new Set<string>()
  let a = 0,
    b = 0,
    n = 0,
    m = 0
  for (const row of rows) {
    if (row.expected == null || seen.has(row.member)) continue
    seen.add(row.member)
    const correct = Number(
      !row.ambiguous &&
        row.expected.length === row.predicted.length &&
        row.expected.every((id) => row.predicted.includes(id)),
    )
    if (row.arm === 'control') {
      a += correct
      n++
    } else {
      b += correct
      m++
    }
  }
  const delta = reworkInterval(a, n, b, m)
  const verdict =
    !delta || Math.min(n, m) < 5
      ? 'insufficient'
      : delta.interval[0] > 0
        ? 'better'
        : delta.interval[1] < 0
          ? 'worse'
          : 'uncertain'
  return { control: n, variant: m, controlCorrect: a, variantCorrect: b, ...delta, verdict }
}
export function compareExposure(rows: Observed[], required: number, size: number, rehearsal = false) {
  const result: Comparison = {
    control: empty(),
    variant: empty(),
    covered: 0,
    controlMembers: 0,
    variantMembers: 0,
    wins: 0,
    losses: 0,
    scored: 0,
    required,
    recommendation: 'observe',
  }
  const covered = new Set<number>()
  const members = { control: new Set<string>(), variant: new Set<string>() }
  for (const r of rows) {
    score(result[r.arm], r)
    if (r.expected == null && !r.relevant?.length) continue
    result.scored++
    if (r.alternative.phrase != null) covered.add(r.alternative.phrase)
    members[r.arm].add(r.member)
    // Compare both resolvers on each labeled question, without serving the shadow answer.
    const base = quality(r.arm === 'control' ? r : r.alternative, r)
    const next = quality(r.arm === 'variant' ? r : r.alternative, r)
    if (next.missed > base.missed || next.incorrect > base.incorrect) result.losses++
    else if (next.missed < base.missed || next.incorrect < base.incorrect) result.wins++
  }
  result.confidence = confidence(rows)
  result.covered = covered.size
  result.controlMembers = members.control.size
  result.variantMembers = members.variant.size
  if (result.losses || result.confidence.verdict === 'worse') result.recommendation = 'rollback'
  else if (
    result.wins &&
    ((rehearsal && required === 1) || result.confidence.verdict === 'better') &&
    result.covered === size &&
    Math.min(result.controlMembers, result.variantMembers) >= required
  )
    result.recommendation = 'promote'
  return result
}

export async function measurement(tx: DB, who: Identity, row: TrialRow, rehearsal = false) {
  const { space, issuer, policy } = who
  const records = await tx<
    Observed[]
  >`select id,member,predicted,ambiguous,recalled,expected,relevant,arm,alternative
 from term_observations where space=${space} and issuer=${issuer} and policy=${policy} and trial=${row.id}
 and observed_at>=now()-interval '30 days' order by observed_at,id`
  const resolve = (rows: Observed[]) =>
    compareExposure(rows, row.plan.minimum, row.plan.phrases.length, rehearsal)
  const results = resolve(records.filter((r) => !r.alternative.rollout))
  const monitor = row.state === 'promoted' ? resolve(records.filter((r) => r.alternative.rollout)) : undefined
  const check = fingerprint([
    row.id,
    row.revision,
    row.state,
    records.map((r) => [r.id, r.expected, r.relevant]),
    results,
    monitor,
  ])
  return { check, results, monitor }
}

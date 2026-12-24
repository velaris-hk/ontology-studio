import type { Model } from './shared.ts'
import type { Spec } from './rulebook.ts'
import type { Change } from './studio-contract.ts'
import { triggered, type Trace } from './history-replay.ts'
import { threshold } from './studio-catalog.ts'

export const nodes = ['O04', 'O09', 'R12'] as const
export type NodeCode = (typeof nodes)[number]
export const entries = ['native', 'agent'] as const
export type Episode = {
  trace: Trace
  gross?: number
  variable?: number
  signed?: number
  reviews: { node: string; rejected: boolean; seconds: number }[]
}
type Source = { node: string; every: number; enabled: boolean; fault: boolean }
export type Inputs = {
  model: Model
  program: Spec[]
  samples: Episode[]
  backlog: { node: string; overdue: boolean }[]
  sources: Source[]
  previous?: { rev: number; cap: number }
}
const baseline = { minCases: 6, rate: 50, minReviews: 5, returnRate: 25, sla: 1800, drift: 500 }
type Constraint = { field: string; op: 'eq' | 'gte' | 'lte'; value: string | number | boolean }

// Only compare predicates that must all hold on the same entry and actual source field.
// A disjunction, an advisory rule or an unsupported expression is never proof of a conflict.
function constraints(rule: Spec) {
  const b = rule.binding!
  const tests: Constraint[] = [...(b.recovery?.conditions ?? [])]
  const literal = /^([a-zA-Z]\w*\.\w+)\s*(==|>=|<=|>|<)\s*(true|false|-?\d+|"[^"\\]*")$/
  for (const part of rule.expression.split('&&')) {
    if (rule.expression.includes('||')) break
    const m = literal.exec(part.trim())
    if (!m || !b.map[m[1]]) continue
    const value = m[3].startsWith('"')
      ? m[3].slice(1, -1)
      : ['true', 'false'].includes(m[3])
        ? m[3] === 'true'
        : Number(m[3])
    if (typeof value === 'number' && !Number.isSafeInteger(value)) continue
    if (m[2] !== '==' && typeof value !== 'number') continue
    tests.push({
      field: b.map[m[1]],
      op: m[2] === '==' ? 'eq' : m[2].startsWith('>') ? 'gte' : 'lte',
      value: m[2] === '>' ? Number(value) + 1 : m[2] === '<' ? Number(value) - 1 : value,
    })
  }
  return tests
}
function incompatible(a: Constraint, b: Constraint) {
  if (a.field !== b.field) return false
  if (a.op === 'eq' && b.op === 'eq') return a.value !== b.value
  if (typeof a.value !== 'number' || typeof b.value !== 'number') return false
  return (
    (a.op !== 'lte' && b.op !== 'gte' && a.value > b.value) ||
    (a.op !== 'gte' && b.op !== 'lte' && a.value < b.value)
  )
}
export function conflictFields(program: Spec[], node: NodeCode, entry: (typeof entries)[number]) {
  const fields = new Set<string>()
  const active = program.filter(
    (r) => r.binding?.node === node && r.binding.entries.includes(entry) && r.binding.fail !== 'record',
  )
  const required = active.flatMap(constraints)
  for (let i = 0; i < required.length; i++) {
    if (required.slice(i + 1).some((x) => incompatible(required[i], x))) fields.add(required[i].field)
  }
  if (active.filter((r) => r.binding?.pass === 'resume').length > 1) fields.add('重叠的续办规则')
  return [...fields]
}
function difference(sample: Episode) {
  const { trace, signed, gross, variable } = sample
  const original = trace.facts['Allocation.variable']
  if (
    trace.issue ||
    !trace.visited?.includes('R12') ||
    typeof original !== 'number' ||
    signed == null ||
    gross == null ||
    variable == null ||
    ![signed, gross, variable, original].every(Number.isSafeInteger)
  )
    return
  return { variance: signed - (gross - original), mismatch: signed !== gross - variable }
}
// Compare subsequent signed runs to the original gate. The financial observation is
// an absolute variance in signed records, never a causal revenue estimate.
export function followUp(samples: Episode[], model: Model, prior: Spec[], program: Spec[]) {
  const signed = samples.filter((s) => !s.trace.issue)
  let comparable = 0,
    newChecks = 0,
    changed = 0,
    absolute = 0
  for (const s of signed) {
    const t = s.trace
    const variance = difference(s)
    if (
      !variance ||
      variance.mismatch ||
      ![prior, program].every((p) =>
        p.some(
          (r) =>
            r.binding?.node === 'R12' &&
            r.binding.pass === 'resume' &&
            r.binding.entries.some((e) => e === t.entry),
        ),
      )
    )
      continue
    try {
      const before = triggered(model, prior, 'R12', t)
      const current = triggered(model, program, 'R12', t)
      comparable++
      if (before || !current || !t.observed?.includes('R12')) continue
      newChecks++
      if (Math.abs(variance.variance) >= baseline.drift) {
        changed++
        absolute += Math.abs(variance.variance)
      }
    } catch {
      continue
    }
  }
  return {
    native: signed.filter((s) => s.trace.entry === 'native').length,
    agent: signed.filter((s) => s.trace.entry === 'agent').length,
    comparable,
    newChecks,
    changed,
    absolute,
  }
}
function contribution(samples: Episode[]) {
  const measured = samples.flatMap((s) => {
    const x = difference(s)
    return x ? [x] : []
  })
  const changed = measured.filter((t) => !t.mismatch && Math.abs(t.variance) >= baseline.drift)
  return {
    compared: measured.length,
    changed: changed.length,
    mismatch: measured.filter((t) => t.mismatch).length,
    lower: changed.filter((t) => t.variance < 0).length,
    absolute: changed.reduce((n, t) => n + Math.abs(t.variance), 0),
  }
}
function nodeStats(input: Inputs, node: NodeCode) {
  const valid = input.samples.filter((t) => !t.trace.issue && t.trace.visited?.includes(node))
  const decided = valid.flatMap((t) => t.reviews.filter((x) => x.node === node))
  const times = decided.map((t) => t.seconds).sort((a, b) => a - b)
  const p90 = times[Math.ceil(times.length * 0.9) - 1] ?? 0
  const rejected = decided.filter((t) => t.rejected).length
  const queue = input.backlog.filter((t) => t.node === node)
  const overdue = queue.filter((t) => t.overdue).length
  const slow = overdue > 0 || (times.length >= baseline.minReviews && p90 >= baseline.sla)
  const rework = times.length >= baseline.minReviews && rejected * 100 >= times.length * baseline.returnRate
  const conflicts = entries.flatMap((e) =>
    conflictFields(input.program, node, e).map((field) => ({ entry: e, field })),
  )
  const needs = valid.filter((t) => t.trace.observed?.includes(node))
  const high = valid.length >= baseline.minCases && needs.length * 100 >= baseline.rate * valid.length
  const gates = input.program.filter((r) => r.binding?.node === node && r.binding.pass === 'resume')
  const checked = valid.flatMap((t) => {
    if (!gates.some((r) => r.binding!.entries.some((e) => e === t.trace.entry))) return []
    try {
      return [{ row: t, need: triggered(input.model, input.program, node, t.trace) }]
    } catch {
      return []
    }
  })
  const missed = checked.filter((t) => !t.need && t.row.trace.observed?.includes(node)).length
  const extra = checked.filter((t) => t.need && !t.row.trace.observed?.includes(node)).length
  const reasons = needs.filter((t) => {
    const f = t.trace.facts
    if (node === 'O04') return f['ReturnParcel.matched'] === false
    if (node === 'O09')
      return (
        typeof f['Receipt.paidBack'] === 'number' &&
        typeof f['Approval.proposed'] === 'number' &&
        f['Receipt.paidBack'] !== f['Approval.proposed']
      )
    return f['Allocation.estimate'] === '是'
  }).length
  const byEntry = entries.map((entry) => ({
    entry,
    visited: valid.filter((t) => t.trace.entry === entry).length,
    needs: needs.filter((t) => t.trace.entry === entry).length,
  }))
  return {
    node,
    visited: valid.length,
    needs: needs.length,
    reasons,
    high,
    byEntry,
    review: { decided: times.length, rejected, p90, pending: queue.length, overdue, slow, rework },
    conflicts,
    compared: checked.length,
    active: checked.filter((t) => t.need).length,
    missed,
    extra,
  }
}
export type NodeStats = ReturnType<typeof nodeStats>
export type Option = {
  key: 'sync' | 'coverage' | 'both'
  title: string
  changes: Change[]
  waitMinutes: number
  polls: number
  extraReviews: number
  covered: number
  coveredFen: number
  previous?: { rev: number; cap: number }
}
function options(input: Inputs, stats: NodeStats[], mismatch: number) {
  const options: Option[] = []
  if (stats.some((t) => t.conflicts.length) || mismatch) return options
  const sync: Option = {
    key: 'sync',
    title: '缩短验真等待',
    waitMinutes: 0,
    polls: 0,
    changes: [],
    extraReviews: 0,
    covered: 0,
    coveredFen: 0,
  }
  // Compare scheduling at a fixed workload. Do not count a saved review or money as a result.
  for (const t of stats) {
    const feed = input.sources.find((f) => f.node === t.node)
    if (!feed?.enabled || feed.fault || !t.high || t.compared !== t.visited || !t.active) continue
    const every = t.active * 4 >= t.compared * 3 ? 3 : 10
    if (feed.every <= every) continue
    sync.changes.push({ kind: 'feed', node: t.node, every })
    sync.waitMinutes += (t.active * (feed.every - every)) / 2
    sync.polls += Math.ceil(1440 / every) - Math.ceil(1440 / feed.every)
  }
  if (sync.changes.length) options.push(sync)
  const prev = input.previous
  const target = stats.find((t) => t.node === 'R12')!
  const rule = input.program.find((r) => r.binding?.node === 'R12' && r.binding.pass === 'resume')
  if (
    !prev ||
    !rule ||
    !(threshold(rule.expression) > prev.cap) ||
    target.compared < baseline.minCases ||
    target.compared !== target.visited
  )
    return options
  const proposed = structuredClone(input.program)
  proposed.find((r) => r.step === rule.step)!.expression = 'Allocation.unallocated <= ' + prev.cap
  const risk: Option = {
    key: 'coverage',
    title: '加强成本复核',
    waitMinutes: 0,
    polls: 0,
    previous: prev,
    changes: [{ kind: 'route', node: 'R12', thresholdFen: prev.cap }],
    extraReviews: 0,
    covered: 0,
    coveredFen: 0,
  }
  for (const sample of input.samples) {
    const { trace } = sample
    if (trace.issue || !trace.visited?.includes('R12')) continue
    if (triggered(input.model, input.program, 'R12', trace) || !triggered(input.model, proposed, 'R12', trace))
      continue
    risk.extraReviews++
    const x = difference(sample)
    if (trace.observed?.includes('R12') && x && !x.mismatch && Math.abs(x.variance) >= baseline.drift) {
      risk.covered++
      risk.coveredFen += Math.abs(x.variance)
    }
  }
  if (risk.covered) {
    options.push(risk)
    if (sync.changes.length)
      options.push({
        ...risk,
        key: 'both',
        title: '加快验真并加强复核',
        waitMinutes: sync.waitMinutes,
        polls: sync.polls,
        changes: [...sync.changes, ...risk.changes],
      })
  }
  return options
}
export function measure(input: Inputs) {
  const stats = nodes.map((n) => nodeStats(input, n))
  const money = contribution(input.samples)
  return {
    baseline,
    total: input.samples.length,
    excluded: input.samples.filter((t) => t.trace.issue).length,
    stats,
    money,
    options: options(input, stats, money.mismatch),
  }
}
export type Metrics = ReturnType<typeof measure>

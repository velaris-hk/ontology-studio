import { goalPrompt } from './semantic-goals.ts'
import type { Counts } from './learning.ts'
import type { Signal } from './semantic-trial.ts'

export type Confidence = {
  control: number
  variant: number
  controlCorrect: number
  variantCorrect: number
  change?: number
  interval?: [number, number]
  verdict: 'insufficient' | 'uncertain' | 'better' | 'worse'
}
export type Tracking = {
  id: string
  link: boolean
  cases: string[]
  selection?: { kind: 'run' | 'link'; scenario?: string }
}
export type Effect = {
  kind: 'run' | 'link'
  scenario: string
  entry: 'native' | 'agent' | 'graph'
  synthetic: boolean
  group: 'control' | 'variant' | 'rollout'
  total: number
  closed: number
  rework: number
  failed: number
  elapsedMs: number
  contribution: number
  amountCount: number
}
// Never pool industries, sources or entry points. Post-rollout values are descriptive only.
export function compareOutcome(row: Effect, rows: Effect[]) {
  if (row.group === 'control') return
  const base = rows.find(
    (b) =>
      b.group === 'control' &&
      b.kind === row.kind &&
      b.scenario === row.scenario &&
      b.entry === row.entry &&
      b.synthetic === row.synthetic,
  )
  if (!base?.total || !row.total) return
  const diff = (a: number, n: number, b: number, m: number, scale = 1) =>
    n && m ? (a / n - b / m) * scale : undefined
  return {
    closed: diff(row.closed, row.total, base.closed, base.total, 100)!,
    seconds: diff(row.elapsedMs, row.closed, base.elapsedMs, base.closed, 0.001),
    rework: row.kind === 'run' ? diff(row.rework, row.closed, base.rework, base.closed, 100) : undefined,
    amount: diff(row.contribution, row.amountCount, base.contribution, base.amountCount, 0.01),
  }
}
export function businessRisk(rows: Effect[]) {
  return rows.some((e) => {
    if (e.failed) return true
    const delta = compareOutcome(e, rows)
    return (
      !!delta &&
      (delta.closed < 0 || (delta.seconds ?? 0) > 0 || (delta.rework ?? 0) > 0 || (delta.amount ?? 0) < 0)
    )
  })
}
export type Health = {
  total: Counts
  zh: Counts
  en: Counts
  other: Counts
  signals: Record<Signal, number>
}
export type Check = {
  at: string
  quality: Health
  proposed: number
  risks: number
  records: number
  published: number
  linked: number
  closed: number
  model?: 'used' | 'unavailable' | 'unresolved'
}
export type Operations = {
  goals?: import('./semantic-goals.ts').Goals
  quality: Health
  checks: Check[]
  patrol: {
    stage: 'off' | 'active' | 'paused' | 'blocked'
    revision: number
    personal: boolean
    mine: boolean
    hours: number
    due?: string
    working?: boolean
    failures?: number
  }
}
export const semanticOperationsQuestion = (q: string) =>
  goalPrompt(q) ||
  /^(?:(?:打开|查看|进入)?(?:企业(?:级)?)?(?:AI\s*)?语义运营(?:中心|看板)?|(?:open )?(?:ai )?semantic operations(?: center)?)$/i.test(
    q.trim(),
  )

import type { TrialScope } from './knowledge-trial.ts'
export const optimizationQuestion = (q: string) =>
  /\b(?:business optimization|experiment results|optimization experiments?)\b/i.test(q) ||
  /业务优化|优化运营|运营中心|收益看板|企业收益|经营收益|优化实验|跨场景影响|集中审核|统计可信度|实验收益|经营贡献看板|试用可信度|实验可信度/.test(
    q,
  )

export type Totals = {
  cases: number
  contribution: number | null
  rework: number
  seconds: number | null
  native: number
  agent: number
  paired: number
  delta: number | null
  reviewSaving: number | null
  priced: number
}
export type Period = {
  days: number
  previous?: Totals
  total: Totals
  byScenario: { scenario: string; name: string; totals: Totals }[]
  trend: { date: string; cases: number; contribution: number }[]
  shared: { step: string; cases: number; scenarios: string[]; rework: number; contribution: number }[]
}
export type Evidence = {
  id: string
  phase: number
  label: string
  control: number
  variant: number
  change?: number
  interval?: [number, number]
  minimum: number
  caveats: string[]
}
export type Brief = {
  key: string
  id: string
  cases: number
  rework: number
  shared: number
  trigger: 'rework' | 'contribution'
  scope: TrialScope
  draft?: { wording: string; reason: string; source: 'model' | 'local' }
}
export type Operations = {
  asOf: string
  source: 'synthetic' | 'business' | 'empty'
  excluded: number
  windows: Period[]
  evidence: Evidence[]
  briefs: Brief[]
}

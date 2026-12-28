export type Assumptions = {
  prevention: number
  checkSeconds: number
  unitCostFen: number | null
}
// An editable sensitivity scenario. No company price is inferred.
export const defaultAssumptions: Assumptions = { prevention: 50, checkSeconds: 0, unitCostFen: null }
export type Measures = {
  cases: number
  reworkPct: number | null
  seconds: number | null
  reviews: number | null
  costFen: number | null
  contributionFen: number | null
}
export type Entry = 'native' | 'agent'
export type Estimate = { before: Measures; projected: Measures; covered: number }
export type Impact = Estimate & {
  stamp: string
  edition: number
  settings: Assumptions
  added: string[]
  removed: string[]
  byEntry: Record<Entry, Estimate>
  excluded: number
  synthetic: boolean
  suggestions: string[]
}
export type FollowUp = {
  forecast: Impact
  actual: Measures
  byEntry: Record<Entry, Measures>
  excluded: number
  alerts: string[]
  next: string
}
export type ImpactPreview = {
  impact: Impact
  advice?: string
  display?: import('../src/response-language.ts').Pair
}

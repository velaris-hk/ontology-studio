import type { Measures } from './knowledge-impact.ts'
export type Arm = 'control' | 'variant'
export const actionNames = {
  expand: '扩大试用',
  promote: '向全部授权岗位发布',
  revise: '停止试用并修订',
  rollback: '回滚至原版',
}
export type TrialAction = keyof typeof actionNames
export type TrialScope = {
  scenario: string | null
  unit: string
  post: string
  profile: string
  percent: number
  minimum: number
  limit: number
  orgVersion: number
}
export type TrialPlan = TrialScope & { unitName: string; postName: string }
export type DirectoryOptions = {
  version: number
  units: { id: string; name: string }[]
  posts: { id: string; name: string }[]
  profiles: string[]
}
export type Outcome = Measures & { assigned: number; failed: number; pending: number; excluded: number }
export type Pair = Record<Arm, Outcome>
export type Result = {
  stage?: { all: Pair; native: Pair; agent: Pair }
  all: Pair
  native: Pair
  agent: Pair
  synthetic: boolean
  risks: string[]
  paused: boolean
  safeToGrow: boolean
  advice: TrialAction | 'wait'
  summary: string
}
export type Decision = {
  id: string
  action: TrialAction
  percent?: number
  reason: string
  canReview: boolean
  canCancel: boolean
  stale: boolean
}
export type Trial = {
  id: string
  phase: number
  base: number
  version: number
  state: 'running' | 'promote' | 'rollback' | 'revise'
  plan: TrialPlan
  percent: number
  started: string
  original: string
  wording: string
  result: Result
  stamp: string
  canRequest: boolean
  pending?: Decision
  history: {
    action: TrialAction
    percent?: number
    state: string
    reason: string
    note: string
    at: string
    comparison: Pair
  }[]
}

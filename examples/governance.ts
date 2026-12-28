import { optimizationQuestion, type Operations } from './optimization.ts'
import type { Trial, TrialPlan, DirectoryOptions } from './knowledge-trial.ts'
import type { Impact, FollowUp, ImpactPreview } from './knowledge-impact.ts'
export const issueLabels = {
  experiment: '新版试用',
  drift: '发布后偏差',
  conflict: '口径冲突',
  duplicate: '重复经验',
  outdated: '依据失效',
  expired: '已过期',
  expiring: '即将过期',
  deviation: '执行偏差',
  declined: '未被采纳',
}
export type Kind = keyof typeof issueLabels
export type Issue = { kind: Kind; detail: string; peer?: string }
export type Metrics = {
  uses: number
  recent: number
  native: number
  agent: number
  adopted: number
  declined: number
  eligible: number
  effective: number
  rework: number
  issues: number
  failed: number
  period: number
}
export type Edition = {
  tracking?: FollowUp
  number: number
  revision: number
  published: string
  wording: string
  note: string
  metrics: Metrics
}
export type Change = {
  initiated?: 'model' | 'local'
  rollout?: TrialPlan
  rolloutStamp?: string
  impact?: Impact
  id: string
  wording: string
  reason: string
  canReview: boolean
  canCancel: boolean
  stale: boolean
}
export type Report = {
  revisionDraft?: string
  trial?: Trial
  pastTrials?: Trial[]
  options?: DirectoryOptions
  id: string
  revision: number
  title: string
  guidance: string
  evidence: string
  until: string
  scenario?: string
  days: number
  reviewable: boolean
  findings: Issue[]
  versions: Edition[]
  metrics: Metrics
  token: string
  suggestion: string
  canPropose: boolean
  change?: Change
  lastReturn?: string
}
export type Advice = { token: string; priority: string; text: string }
export type Governance = {
  operations: Operations
  preview?: ImpactPreview
  reports: Report[]
  metrics: Metrics
  alerts: number
  reviews: number
  advice?: Advice[]
}
export const governanceQuestion = (text: string) =>
  optimizationQuestion(text) ||
  /\bknowledge (?:governance|conflicts?|revisions?|effectiveness)\b/i.test(text) ||
  /知识实验|灰度发布|灰度试用|试用效果|扩大试用|对照实验|知识回滚|(?:知识|经验|业务口径).{0,12}(?:影响|回放|预测|返工|审核成本|贡献|跟踪|优化|重复|冲突|过期|偏差|采纳|效果|有效性|使用频率|引用次数|风险|修订)|知识治理|修订影响|发布后效果|知识体检|知识冲突|口径冲突|过期口径|过期知识|重复经验|执行偏差|采纳率|知识效果|修订建议|修订知识|知识版本|知识使用|知识有效性|待审核修订/.test(
    text,
  )

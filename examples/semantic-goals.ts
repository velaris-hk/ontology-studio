import type { Signal } from './semantic-trial.ts'

export const indicators = {
  coverage: { label: '识别覆盖率', unit: '%', up: true },
  accuracy: { label: '识别准确率', unit: '%', up: true },
  recall: { label: '知识召回率', unit: '%', up: true },
  completion: { label: '案件完成率', unit: '%', up: true },
  rework: { label: '返工率', unit: '%', up: false },
  time: { label: '平均处理时长', unit: 'min', up: false },
  contribution: { label: '每案经营贡献', unit: 'CNY', up: true },
  publication: { label: '关联发布率', unit: '%', up: true },
} as const
export type Indicator = keyof typeof indicators
export const isQuality = (metric: Indicator) => ['coverage', 'accuracy', 'recall'].includes(metric)
export const goalPrompt = (text: string) =>
  /语义(?:质量|运营|优化|业务收益)?目标|语义(?:复盘|报告)|\bsemantic (?:quality |operations |performance |business )?(?:targets?|goals?|reports?|recaps?)\b/i.test(
    text,
  ) ||
  (/(?:识别|匹配|语义)(?:覆盖率|准确率)|知识召回率|\b(?:(?:recognition|semantic|matching) (?:accuracy|coverage)|knowledge recall)\b/i.test(
    text,
  ) &&
    /目标|%|％|提升|提高|达到|不低于|复盘|巡检|\b(?:target|goal|improve|raise|reach|increase|at least)\b/i.test(
      text,
    ))
export const goalIndex = (q: string) =>
  /^(?:打开|查看|进入|show |open )?(?:企业(?:级)?)?(?:语义(?:质量|运营|优化)?目标(?:管理|进度)?|语义复盘(?:报告)?|semantic (?:quality |operations )?(?:goals?|targets?|reports?|recaps?))[\s。!?？]*$/i.test(
    q.trim(),
  )
export type Target = { metric: Indicator; value: number }
export type Reading = { metric: Indicator; value: number | null; samples: number; gap: number | null }
export type Spec = {
  targets: Target[]
  days: number
  reportDays: number
  hours: 1 | 6 | 24
  simulation: boolean
  personal: boolean
}
export type Proposal = { spec: Spec; baseline: Reading[]; check: string }
export type GoalStep = 'approve' | 'return' | 'withdraw' | 'stop' | 'report'
export type GoalStage = 'pending' | 'active' | 'finished' | 'returned' | 'stopped' | 'withdrawn'
export type ReportKind = 'opening' | 'scheduled' | 'requested' | 'final'
export type Snapshot = {
  at: string
  report: ReportKind | null
  readings: Reading[]
  previous: Reading[]
  focus: Indicator[]
  planner: 'model' | 'signals'
  plans: { id: string; metrics: Indicator[]; origin: 'signals' | 'model' }[]
  signals: Record<Signal, number>
  pending: number
  running: number
  promoted: number
  risks: number
}
export type SemanticGoal = {
  id: string
  revision: number
  stage: GoalStage
  mine: boolean
  review: boolean
  check: string
  spec: Spec
  baseline: Reading[]
  start?: string
  deadline?: string
  due?: string
  requested: boolean
  decisions: { action: GoalStep; note: string }[]
  latest?: Snapshot
  reports: Snapshot[]
}
export type Goals = {
  draft?: Proposal
  question?: string
  clarify?: string
  current?: SemanticGoal
  archive: SemanticGoal[]
}

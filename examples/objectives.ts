import { goalPrompt } from './semantic-goals.ts'

export const metrics = {
  links: {
    name: '关联覆盖率',
    unit: '%',
    direction: 1,
    source: 'graph',
    definition: '有对应出向关联的记录与关系类型组合 ÷ 模型适用组合',
  },
  evidence: {
    name: '资料覆盖率',
    unit: '%',
    direction: 1,
    source: 'graph',
    definition: '有已发布有效资料的对象数 ÷ 已登记对象数',
  },
  fields: {
    name: '字段完整率',
    unit: '%',
    direction: 1,
    source: 'graph',
    definition: '有有效资料佐证的字段数 ÷ 模型声明的实例字段数',
  },
  rework: {
    name: '返工率',
    unit: '%',
    direction: -1,
    source: 'cases',
    definition: '有退回的签收案件数 ÷ 有效签收案件数',
  },
  time: {
    name: '平均处理时长',
    unit: '分钟',
    direction: -1,
    source: 'cases',
    definition: '从发起到签收的总时长 ÷ 有效签收案件数',
  },
  contribution: {
    name: '每案经营贡献',
    unit: '元',
    direction: 1,
    source: 'cases',
    definition: '经营贡献合计 ÷ 有效签收案件数',
  },
} as const
export type Metric = keyof typeof metrics
export const goalQuestion = (q: string) =>
  !goalPrompt(q) &&
  (/\b(?:goals and monitoring|goal progress|business goals?|goal reports?)\b/i.test(q) ||
    /经营目标|运营目标|本体目标|目标与巡检|目标进度|自主运营|目标协作|复盘报告|经营复盘|目标巡检|设定目标|(?:关联覆盖率|关系覆盖率|关联完整率|资料覆盖率|证据覆盖率|字段完整率|属性完整率|返工率|退回率|处理时长|办理时长|每案贡献|每案经营贡献|平均经营贡献).{0,12}(?:降|提升|提高|达到|控制|目标|超过|至少|缩短|不低于|减少|增加|≤|≥|<=|>=)/.test(
      q,
    ))
export const stages = {
  pending: '等待审核',
  active: '巡检中',
  paused: '已暂停',
  blocked: '需重新授权或核对',
  returned: '已退回',
  finished: '已结束',
}
export const planStages = {
  pending: '等待审核',
  returned: '已退回',
  working: '部门协作中',
  measuring: '跟踪效果',
  superseded: '依据已变更',
}
export type GoalSpec = {
  metric: Metric
  scope: string
  target: number
  days: number
  hours: number
  reportDays: number
  protect: boolean
}
export type Step = {
  title: string
  name: string
  profile?: string
  post?: string
  entry?: 'native' | 'agent'
  scenario?: string
}
export type Slice = {
  follow?: { id: string; n: number; native: number; agent: number; value: number | null; average?: number }
  id: string
  name: string
  n: number
  value: number | null
  native?: number
  agent?: number
  average?: number
  trial?: string
  brief?: string
  steps: Step[]
  stamp: string
}
export type Reading = {
  value: number | null
  n: number
  segments: Slice[]
  average?: number
  native?: number
  agent?: number
  source: 'graph' | 'synthetic' | 'live'
  rev: number
}
export const signals = { waiting: '待采样', risk: '保护指标下降', behind: '偏离目标', met: '达到目标' }
export type Result = { reading: Reading; signal: keyof typeof signals; gap: number | null }
export type Recap = { headline: string; observations: string[]; next: string; from: string }
export type Check = Result & { seq: number; time: string; recap?: Recap }
export type Proposal = {
  name: string
  hypothesis: string
  compare: string
  guard: string
  steps: Step[]
  model?: string
  source: 'model' | 'local'
  trial?: string
  brief?: string
}
export type Plan = {
  id: string
  segment: string
  seq: number
  revision: number
  stage: keyof typeof planStages
  note?: string
  proposal: Proposal
  completed: { note: string; at: string }[]
  canReview: boolean
  canAct: boolean
}
export type Goal = {
  id: string
  spec: GoalSpec
  stage: keyof typeof stages
  baseline: Reading
  revision: number
  note?: string
  issue?: string
  starts?: string
  deadline?: string
  next?: string
  reportAt?: string
  busy: boolean
  canReview: boolean
  mine: boolean
  checks: Check[]
  plans: Plan[]
}
export type GoalDesk = {
  canCreate: boolean
  hint?: string
  preview?: { spec: GoalSpec; baseline: Reading; token: string }
  items: Goal[]
}
export type Assignment = {
  goal: string
  id: string
  revision: number
  title: string
  name: string
  work: string
  entry?: string
}
export const displayMetric = (m: Metric, v: number | null | undefined) =>
  v == null ? '待采样' : v.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + metrics[m].unit
export const targetLabel = (s: GoalSpec) =>
  (metrics[s.metric].direction === 1 ? '至少 ' : '不超过 ') + displayMetric(s.metric, s.target)

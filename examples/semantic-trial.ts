import { semanticOperationsQuestion } from './semantic-operations.ts'
import type { Assessment, Counts } from './learning.ts'
import { normalize } from './semantics.ts'

export const signalNames = {
  unknown: '未识别表达',
  repeat: '频繁追问',
  miss: '知识召回不足',
  wrong: '错误匹配',
}
export type Signal = keyof typeof signalNames
export type Idea = {
  conflict: boolean
  key: string
  shared: boolean
  phrase: string
  signals: Signal[]
  count: number
  target?: string
  why: 'label' | 'knowledge' | 'correction' | 'related' | 'model' | 'choose'
  articles: string[]
}
export type Change = {
  phrases: string[]
  target: string
  articles: string[]
  signals: Signal[]
  basis: string
  expected: string[]
  minimum: number
}
export type Exposure = {
  trial: string
  arm: 'control' | 'variant'
  alternative: {
    rollout?: boolean
    phrase?: number
    predicted: string[]
    ambiguous: boolean
    recalled: string[]
  }
}
export type Comparison = {
  confidence?: import('./semantic-operations.ts').Confidence
  control: Counts
  variant: Counts
  controlMembers: number
  variantMembers: number
  covered: number
  wins: number
  losses: number
  scored: number
  required: number
  recommendation: 'promote' | 'observe' | 'rollback'
}
export type TrialStep = 'start' | 'promote' | 'rollback' | 'return' | 'withdraw'
export type Experiment = {
  goalId?: string
  goalMetrics?: import('./semantic-goals.ts').Indicator[]
  goalEnded?: boolean
  origin: 'manual' | 'model' | 'signals'
  effects: import('./semantic-operations.ts').Effect[]
  footprint: string[]
  waiting: boolean
  id: string
  revision: number
  percent: number
  plan: Change
  replay: Assessment
  state: 'pending' | 'running' | 'promoted' | 'returned' | 'withdrawn' | 'rolled_back'
  stale: boolean
  mine: boolean
  review: boolean
  check: string
  results: Comparison
  monitor?: Comparison
  decisions: { step: TrialStep; note: string }[]
}
export type Tuning = {
  rehearsal: boolean
  operations?: import('./semantic-operations.ts').Operations
  counts: Record<Signal, number>
  ideas: Idea[]
  trials: Experiment[]
  preview?: { plan: Change; replay: Assessment }
  model?: 'used' | 'unavailable' | 'unresolved'
}
// Keep short lookup subjects. Exclude navigation, commands and common record identifiers.
export function topic(q: string) {
  if (semanticOperationsQuestion(q)) return
  const x = q
    .normalize('NFKC')
    .trim()
    .replace(/[?？。.!！]+$/u, '')
    .trim()
  if (
    /[:：=<>@/\\\p{C}]|\d{4}|\b[a-z]{1,8}-?\d{2,}\b|(?:\b(?:add|delete|change|edit|configure|update|create|approve|publish|submit|alias|workflow|permission|policy id)\b|新增|修改|删除|审批|提交|发布|生成|配置|别名|工作流|权限|术语治理)/iu.test(
      x,
    )
  )
    return
  const name = x
    .replace(
      /^(?:please\s+)?(?:define|what (?:is|are|does)|look up|tell me about|explain|show(?: records for)?|find (?:shared )?knowledge (?:about|for)|find)\s+/i,
      '',
    )
    .replace(
      /^(?:请问|请)?(?:什么是|查询(?:企业知识|共享知识)?|查看(?:企业知识|共享知识)?|解释|查找|查记录|再查一下|请解释)\s*/u,
      '',
    )
    .replace(/(?:\s+mean|\s+records|的定义|是什么意思|(?:的业务口径)?是什么|的含义|的?记录)$/iu, '')
    .trim()
  if (
    name.length < 2 ||
    name.length > 60 ||
    !/^[\p{L}][\p{L}\p{N} _\-·]{1,59}$/u.test(name) ||
    name.split(/\s+/).length > 6
  )
    return
  if (
    /^(?:business glossary|term governance|semantic optimization|what can i do|my tasks|company knowledge(?: awaiting review)?|knowledge governance|goals and monitoring|business optimization|sources|企业知识|共享知识|知识治理|业务优化运营中心|目标与巡检|待审核企业知识|查资料|业务术语表?|最近提问|我能做什么|我的权限|语义优化|所有记录|all)$/i.test(
      name,
    )
  )
    return
  return name
}
export const covers = (patch: Change, q: string) => {
  const name = topic(q)
  return !!name && patch.phrases.some((p) => normalize(p) === normalize(name))
}

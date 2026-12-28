import { language } from './i18n/locale.ts'
import type { Kind } from '../examples/feeds.ts'
import { api } from './data.ts'

export type Feed = {
  id: string
  title: string
  node: string
  kind: Kind
  demo: boolean
  every: number
  failure: 'block' | 'pause' | 'retry'
  enabled: boolean
  failures: number
  last_success: string
  next_at: string | null
  fault: string | null
  stale: boolean
  batch: string
  count: number
  syncing: boolean
}
export type Alert = {
  id: string
  feed: string
  rev: number
  kind: string
  message: string
  attempts: number
  opened_at: string
  last_at: string
  acknowledged_at: string | null
  acknowledged_by: string | null
  recovered_at: string | null
  closed_at: string | null
  total: number
  pending: number
  blocked: number
}
export type Log = {
  id: string
  feed: string
  actor: string
  result: string
  message: string
  batch: string | null
  count: number | null
  created_at: string
  trigger_kind: string
  elapsed_ms: number | null
  retry_no: number | null
  retry_at: string | null
  note: string | null
  alert: string | null
}
export type Target = { step: string; before: number | boolean; after: number | boolean }
export type Outcome = {
  id: string
  state: 'blocked' | 'verified'
  message: string
  targets: Target[]
  sources: { node: string; oldBatch: string; newBatch: string; digest: string }[]
  rule?: number
  remoteRev?: number
}
export type Impact = {
  id: string
  case_id: string
  scenario: string
  entry: string
  state: string
  status: string
  detail: Outcome | null
  targets: string[]
  rule_rev: number
}
export type Details = {
  event: { id: string; rev: number }
  cases: Impact[]
  history: {
    id: string
    batch: string
    author: string
    reason: string
    created_at: string
    results: Outcome[]
  }[]
}
export type Board = {
  asof: string
  start: string
  feeds: Feed[]
  alerts: Alert[]
  buckets: { feed: string; slot: number; ok: number; failed: number; retries: number }[]
  logs: Log[]
  more: boolean
}
export const request = (space: string, verb: string, input: object = {}) =>
  api('/api/ops/' + verb, space, input)
export const time = (v: string | null, day = false) =>
  v
    ? new Date(v).toLocaleString(language(), {
        ...(day ? { month: '2-digit', day: '2-digit' } : {}),
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : '—'
export const short = (v?: string | null) => v?.slice(0, 8) ?? '—'
export const money = (v: boolean | number) =>
  typeof v === 'boolean' ? (v ? '通过' : '拦截') : '¥' + (v / 100).toFixed(2)
export const filters: Record<string, string> = {
  all: '全部记录',
  ok: '同步成功',
  failed: '异常',
  retry: '自动重试',
  compensate: '人工补偿',
  control: '启停操作',
}
export const triggers: Record<string, string> = {
  manual: '人工操作',
  create: '首次同步',
  scheduled: '定时同步',
  retry: '自动重试',
  compensate: '人工补偿',
  drill: '故障演练',
  monitor: '同步监控',
}
export const outcomes: Record<string, string> = {
  updated: '新批次',
  same: '无变化',
  failed: '失败',
  expired: '已过期',
  pause: '已暂停',
  resume: '已恢复',
}
export function health(f: Feed) {
  return f.syncing ? '同步中' : !f.enabled ? '已暂停' : f.fault ? '同步失败' : f.stale ? '已过期' : '正常'
}
export const stage = (a: Alert) =>
  a.closed_at
    ? '已闭环'
    : a.recovered_at
      ? a.blocked
        ? '重验受阻'
        : '待重验'
      : a.acknowledged_at
        ? '处理中'
        : '待处置'
export const nextStep = (f: Feed) =>
  !f.enabled
    ? '等待恢复'
    : f.next_at
      ? (f.failures && f.failure === 'retry' && f.failures <= 3 ? '重试 ' : '下次 ') + time(f.next_at)
      : '仅手动'

import { fixedHeaders } from './verification.ts'
export const feedKinds = { api: 'HTTP API', postgres: 'PostgreSQL', feishu: '飞书多维表格' }
export const failures = {
  block: '拦截，等待下次同步',
  retry: '拦截，逐次延长重试间隔',
  pause: '暂停，等待管理员恢复',
}
export const comparisons = { eq: '等于', ne: '不等于', contains: '包含', gte: '不低于', lte: '不高于' }
export const scenarioNames: Record<string, string> = {
  O04: '承运商揽收接口',
  O09: '退款到账视图',
  R12: '费用分摊多维表',
}
export type Kind = keyof typeof feedKinds
export type FeedConfig = {
  kind: Kind
  title: string
  demo: boolean
  endpoint: string
  path: string
  cursor: string
  cursorParam: string
  host: string
  port: number
  database: string
  schema: string
  table: string
  every: number
  maxAge: number
  failure: keyof typeof failures
  mapping: { from: string; to: string }[]
  filters: { field: string; op: keyof typeof comparisons; value: string }[]
}
export type Access = { user?: string; secret?: string; app?: string }
export type FeedInfo = {
  id: string
  title: string
  config: FeedConfig
  enabled: boolean
  current_batch: string
  last_success: string
  next_at: string | null
  fault: string | null
  failures: number
  syncing: boolean
  count: number
  digest: string
  stale: boolean
  history: { result: string; message: string; created_at: string; count: number | null; actor: string }[]
}
export const labels: Record<string, string> = {
  所属订单: 'order_line',
  入口: 'channel',
  签发方: 'issuer',
  状态: 'state',
  SHA256: 'sha256',
  退回运单号: 'tracking_no',
  台账运单: 'tracking_no',
  费用明细编号: 'allocation_doc',
  明细凭据: 'allocation_doc',
  到账金额: 'refunded',
  退件编号: 'parcel_id',
  分摊版本: 'revision',
}
export function preset(kind: Kind, node: string, columns: string[], demo = true): FeedConfig {
  const mapping = [...fixedHeaders, ...columns].map((to) => ({ from: demo ? (labels[to] ?? to) : to, to }))
  return {
    kind,
    demo,
    title: demo ? '皓湖 · ' + (scenarioNames[node] ?? node) + '演练' : '',
    endpoint: demo ? '/v1/dispatch' : '',
    path: 'data.items',
    cursor: demo ? 'data.next' : '',
    cursorParam: 'cursor',
    host: '',
    port: 5432,
    database: '',
    schema: 'public',
    table: demo ? (kind === 'postgres' ? 'proof_demo_receipts' : 'tblHaohu') : '',
    every: 60,
    maxAge: 1440,
    failure: 'block',
    mapping,
    filters: demo ? [{ field: 'company', op: 'eq', value: '皓湖电商' }] : [],
  }
}

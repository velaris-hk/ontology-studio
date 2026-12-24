import type { Plan } from './recovery.ts'
import { capabilities } from './recovery.ts'
import { templates } from './proofs.ts'
import type { Policy } from '../src/verification-schema.ts'

export const formats = { png: 'PNG', jpeg: 'JPEG', pdf: 'PDF', xlsx: 'Excel' }
export const categories = {
  extract: '识别缺失或冲突',
  subject: '原案关联不符',
  source: '来源或摘要异常',
  compare: '比对规则未通过',
}
export const actions = { retry: '退回重传', track: '登记并允许重传', hold: '暂停并交复核岗' }
export const operators = { eq: '等于', ne: '不等于', gte: '不低于', lte: '不高于', within: '绝对差额不超过' }
export const fixedHeaders = ['所属订单', '入口', '签发方', '状态', 'SHA256']
export const fieldNames: Record<string, string> = {
  'case.line': '订单行号',
  'case.object': '业务对象编号',
  'Receipt.payment': '支付单号',
  'Receipt.refund': '退款单号',
  'Receipt.approved': '核准金额',
  'ReturnParcel.matched': '运单匹配',
  'ReturnParcel.received': '退件实收',
  'ReturnParcel.inspected': '品相核验',
  'Receipt.paidBack': '到账金额',
  'Receipt.status': '到账状态',
  'Period.cost': '销售成本',
  'Period.subsidy': '补贴',
  'Allocation.variable': '变动费用',
  'Allocation.unallocated': '未分摊金额',
  'Allocation.version': '分摊版本',
  'Allocation.estimate': '是否暂估',
}
const objectNames: Record<string, string> = {
  O04: '退件编号',
  O05: '退件编号',
  O06: '退件编号',
  R10: '毛利单号',
  R12: '分摊单号',
}
export const defaultNames: Record<string, string> = {
  O04: '退货揽收单',
  O05: '仓库签收单',
  O06: '品相质检单',
  O09: '退款回执',
  R10: '毛利核算单',
  R12: '费用分摊底稿',
}
export const defaultDocs = (node: string) => templates[node]?.documents ?? capabilities[node].preset.documents
export function identity(node: string) {
  return node === 'O09' ? ['case.line', 'Receipt.payment', 'Receipt.refund'] : ['case.line', 'case.object']
}
export const keyType = (node: string, key: string) =>
  key === 'Receipt.approved' ? 'money' : (capabilities[node].fields[key] ?? 'string')
export function names(node: string, docs: string[]) {
  return {
    ...fieldNames,
    'case.object': objectNames[node],
    ...Object.fromEntries(docs.map((v, i) => ['doc.' + i, v])),
  } as Record<string, string>
}
export const targets = (node: string, plan: Pick<Plan, 'documents' | 'fields'>) => [
  ...identity(node),
  ...plan.documents.map((_, i) => 'doc.' + i),
  ...plan.fields,
]
export function originals(node: string) {
  return [
    ...identity(node),
    ...Object.keys(capabilities[node].fields),
    ...(node === 'O09' ? ['Receipt.approved'] : []),
  ]
}
export const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()
export function builtinLabel(node: string, key: string) {
  return names(node, defaultDocs(node))[key]
}
export function initialPolicy(node: string, plan: Pick<Plan, 'documents' | 'fields'>): Policy {
  const labels = names(node, plan.documents)
  return {
    name: defaultNames[node],
    formats: ['png', 'jpeg', 'pdf', 'xlsx'],
    confidence: 50,
    source: 'demo',
    fields: targets(node, plan).map((target) => ({
      target,
      label: labels[target],
      aliases: [],
      column: builtinLabel(node, target) ?? labels[target],
    })),
    comparisons: plan.fields.map((field) => ({ field, op: 'ne' as const, original: field })).slice(0, 1),
    exceptions: {
      extract: { action: 'retry', message: '请上传清晰、完整的原件。' },
      subject: { action: 'hold', message: '请复核案件归属，确认后再补交。' },
      source: { action: 'retry', message: '请核对签发方、台账状态和原始文件。' },
      compare: { action: 'track', message: '请核实原案差异并重新提交。' },
    },
  }
}
export type SourceInfo = {
  feed?: import('./feeds.ts').FeedInfo
  id: string
  title: string
  digest: string
  headers: string[]
  count: number
  author: string
}
export type ConfigCatalog = { sources: SourceInfo[]; templates: { id: string; title: string; plan: Plan }[] }

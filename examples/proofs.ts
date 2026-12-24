import type { Facts } from '../src/shared.ts'
import type { Plan } from './recovery.ts'

export const templates: Record<
  string,
  { keys: string[]; documents: string[]; corrections: Record<string, string> }
> = {
  O04: {
    keys: ['订单行号', '退件编号'],
    documents: ['退回运单号', '揽收扫描单'],
    corrections: { 运单匹配: 'ReturnParcel.matched' },
  },
  O09: {
    keys: ['订单行号', '支付单号', '退款单号'],
    documents: ['支付回执号', '对账批次'],
    corrections: { 到账金额: 'Receipt.paidBack', 到账状态: 'Receipt.status' },
  },
  R12: {
    keys: ['订单行号', '分摊单号'],
    documents: ['分摊底稿编号', '费用明细编号'],
    corrections: {
      变动费用: 'Allocation.variable',
      未分摊金额: 'Allocation.unallocated',
      分摊版本: 'Allocation.version',
      是否暂估: 'Allocation.estimate',
    },
  },
}
export function fits(node: string, plan: Plan) {
  const t = templates[node]
  return (
    !!t &&
    t.documents.length === plan.documents.length &&
    t.documents.every((d, i) => plan.documents[i] === d) &&
    Object.values(t.corrections).length === plan.fields.length &&
    Object.values(t.corrections).every((k) => plan.fields.includes(k))
  )
}
export type FileReport = {
  id?: string
  template?: string
  sourceName?: string
  batch?: { id: string; kind: import('./feeds.ts').Kind; digest: string; demo: boolean }
  comparisons?: { label: string; expected: string; actual: string; ok: boolean }[]
  exception?: {
    category: keyof typeof import('./verification.ts').categories
    action: 'retry' | 'track' | 'hold'
    message: string
  }
  name: string
  digest: string
  size: number
  engine: string
  issuer: string
  verified: boolean
  rows: {
    key: string
    original: string
    value: string
    locator: string
    state: 'missing' | 'conflict' | 'same' | 'change' | 'new'
  }[]
  checks: { label: string; ok: boolean; note: string }[]
  materials: { values: Facts; documents: string[] }
}

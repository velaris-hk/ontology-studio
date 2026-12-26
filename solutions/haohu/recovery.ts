// This adapter declares correctable inputs, not permission to overwrite upstream approvals.
import type { Facts } from '../../src/shared.ts'
export type Condition = { field: string; op: 'eq' | 'gte' | 'lte'; value: Facts[string] }
export type Plan = {
  verification?: 'required'
  policy?: import('../../src/verification-schema.ts').Policy
  fields: string[]
  documents: string[]
  reviewer: string
  conditions: Condition[]
  targets: string[]
}
export type Recovery = { plan: Plan; node: string; key: string; label: string; original: Facts }
type Capability = {
  fields: Record<string, 'boolean' | 'money' | 'string'>
  reviewers: string[]
  targets: string[]
  example: Facts
  negative: Facts
  preset: Plan
}
export const targetNames: Record<string, string> = { R02: '退款冲减', R10: '商品毛利', R12: '经营贡献' }
const all = Object.keys(targetNames)
const parcel = (key: string, doc: string): Capability => {
  const field = 'ReturnParcel.' + key
  return {
    fields: { [field]: 'boolean' },
    reviewers: ['logistics', 'care'],
    targets: all,
    example: { [field]: true },
    negative: { [field]: false },
    preset: {
      fields: [field],
      documents: [doc],
      reviewer: 'logistics',
      conditions: [{ field, op: 'eq', value: true }],
      targets: ['R10', 'R12'],
    },
  }
}
export const capabilities: Record<string, Capability> = {
  O04: parcel('matched', '承运商运单号'),
  O05: parcel('received', '仓库签收单'),
  O06: parcel('inspected', '质检报告号'),
  O09: {
    fields: { 'Receipt.paidBack': 'money', 'Receipt.status': 'string' },
    reviewers: ['care', 'finance'],
    targets: all,
    example: { 'Receipt.paidBack': 18000, 'Receipt.status': '已到账' },
    negative: { 'Receipt.paidBack': 17999, 'Receipt.status': '已到账' },
    preset: {
      fields: ['Receipt.paidBack', 'Receipt.status'],
      documents: ['渠道回执号'],
      reviewer: 'care',
      conditions: [{ field: 'Receipt.status', op: 'eq', value: '已到账' }],
      targets: all,
    },
  },
  R10: {
    fields: { 'Period.cost': 'money', 'Period.subsidy': 'money' },
    reviewers: ['finance', 'ops'],
    targets: ['R10', 'R12'],
    example: { 'Period.cost': 51000, 'Period.subsidy': 3000 },
    negative: { 'Period.cost': 0, 'Period.subsidy': 3000 },
    preset: {
      fields: ['Period.cost'],
      documents: ['成本核对单号'],
      reviewer: 'finance',
      conditions: [{ field: 'Period.cost', op: 'gte', value: 1 }],
      targets: ['R10', 'R12'],
    },
  },
  R12: {
    fields: {
      'Allocation.variable': 'money',
      'Allocation.unallocated': 'money',
      'Allocation.version': 'string',
      'Allocation.estimate': 'string',
    },
    reviewers: ['finance', 'ops'],
    targets: ['R12'],
    example: {
      'Allocation.variable': 9500,
      'Allocation.unallocated': 700,
      'Allocation.version': 'alloc-demo-v2',
      'Allocation.estimate': '否',
    },
    negative: {
      'Allocation.variable': 7500,
      'Allocation.unallocated': 2700,
      'Allocation.version': 'alloc-demo-v1',
      'Allocation.estimate': '是',
    },
    preset: {
      fields: ['Allocation.variable', 'Allocation.unallocated', 'Allocation.version', 'Allocation.estimate'],
      documents: ['分摊底稿编号', '费用明细编号'],
      reviewer: 'finance',
      conditions: [{ field: 'Allocation.estimate', op: 'eq', value: '否' }],
      targets: ['R12'],
    },
  },
}
export function ready(plan: Plan, facts: Facts) {
  return plan.conditions.every(({ field, op, value }) => {
    const current = facts[field]
    return op === 'eq'
      ? current === value
      : typeof current === 'number' &&
          typeof value === 'number' &&
          (op === 'lte' ? current <= value : current >= value)
  })
}
export function validValue(type: string, x: unknown) {
  if (type === 'money') return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x < 1e12
  if (type === 'boolean') return typeof x === 'boolean'
  return type === 'string' && typeof x === 'string' && x.trim().length > 0 && x.length <= 96 && x === x.trim()
}

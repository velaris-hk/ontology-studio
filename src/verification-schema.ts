import { z } from 'zod'
import { ensure } from './shared.ts'
import { identity, targets, originals, keyType, normalize, fixedHeaders } from '../examples/verification.ts'
import { capabilities, type Plan } from '../examples/recovery.ts'

const label = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{C},，、:=：]+$/u)
const issue = z.strictObject({
  action: z.enum(['retry', 'track', 'hold']),
  message: z.string().trim().min(1).max(140),
})
export const policySchema = z.strictObject({
  name: label,
  formats: z
    .array(z.enum(['png', 'jpeg', 'pdf', 'xlsx']))
    .min(1)
    .max(4),
  confidence: z.number().int().min(50).max(100),
  source: z.union([z.literal('demo'), z.uuid()]),
  fields: z
    .array(z.strictObject({ target: z.string().max(90), label, aliases: z.array(label).max(8), column: label }))
    .min(3)
    .max(20),
  comparisons: z
    .array(
      z.strictObject({
        field: z.string(),
        op: z.enum(['eq', 'ne', 'lte', 'gte', 'within']),
        original: z.string(),
        tolerance: z.number().int().min(0).lt(1e12).optional(),
      }),
    )
    .max(12),
  exceptions: z.strictObject({ extract: issue, subject: issue, source: issue, compare: issue }),
})
export type Policy = z.infer<typeof policySchema>
export function validatePolicy(node: string, plan: Plan) {
  ensure(
    Object.hasOwn(capabilities, node) && plan.verification === 'required' && plan.policy,
    '未配置凭证模板',
    400,
  )
  const p = plan.policy
  const unique = (v: string[]) => v.length === new Set(v.map(normalize)).size
  const keys = targets(node, plan)
  ensure(
    unique(p.formats) &&
      unique(plan.documents) &&
      unique(keys) &&
      plan.fields.every((k) => Object.hasOwn(capabilities[node].fields, k)),
    '模板含重复或越权字段',
    400,
  )
  ensure(
    p.fields.length === keys.length && keys.every((k) => p.fields.some((r) => r.target === k)),
    '必须逐项映射原案标识、材料编号及更正字段，每个目标只映射一次',
    400,
  )
  ensure(unique(p.fields.flatMap((r) => [r.label, ...r.aliases])), '凭证字段或别名重复', 400)
  ensure(unique([...fixedHeaders, ...p.fields.map((r) => r.column)]), '验真列名重复或与台账固定列冲突', 400)
  ensure(unique(p.comparisons.map((c) => JSON.stringify(c))), '原案比对项重复', 400)
  for (const r of p.comparisons) {
    const type = keyType(node, r.field)
    ensure(
      keys.includes(r.field) && originals(node).includes(r.original) && keyType(node, r.original) === type,
      '原案比对字段缺失、越权或类型不匹配',
      400,
    )
    ensure(type === 'money' || ['eq', 'ne'].includes(r.op), '只有金额支持大小与差额比较', 400)
    ensure((r.op === 'within') === (r.tolerance !== undefined), '差额上限必须为整数分', 400)
  }
  if (node === 'O09' || node === 'R12')
    ensure(
      Object.keys(capabilities[node].fields).every((k) => plan.fields.includes(k)),
      '到账和分摊需保留全部更正字段',
      400,
    )
  ensure(
    identity(node).every((k) => keys.includes(k)),
    '缺少原案身份字段',
    400,
  )
}

import { policySchema, validatePolicy } from './verification-schema.ts'
import { fits } from '../examples/proofs.ts'
import { capabilities, validValue } from '../examples/recovery.ts'
import { z } from 'zod'
import { mapping } from '../integrations/zhimai/pilot.ts'
import { returns } from '../examples/return-rules.ts'
import { compile } from './expression.ts'
import { ensure, key, text, type Model, type Facts } from './shared.ts'
import type { Spec } from './rulebook.ts'

const field = z.string().regex(/^[A-Za-z]\w{0,62}\.[A-Za-z]\w{0,62}$/)
export const routeSchema = z.strictObject({
  recovery: z
    .strictObject({
      policy: policySchema.optional(),
      verification: z.literal('required').optional(),
      fields: z.array(field).min(1).max(10),
      documents: z.array(z.string().trim().min(1).max(32)).min(1).max(5),
      reviewer: key,
      conditions: z
        .array(
          z.strictObject({
            field,
            op: z.enum(['eq', 'gte', 'lte']),
            value: z.union([z.number().int(), z.string(), z.boolean()]),
          }),
        )
        .min(1)
        .max(8),
      targets: z.array(key).min(1).max(3),
    })
    .optional(),
  flow: text,
  node: key,
  role: key,
  entries: z
    .array(z.enum(['native', 'agent']))
    .min(1)
    .max(2),
  map: z.record(field, z.union([field, z.literal('')])),
  pass: z.enum(['continue', 'resume']),
  fail: z.enum(['block', 'record', 'need']),
})
export type Route = z.infer<typeof routeSchema>
export type Flow = { version: string; steps: { code: string; role: string }[] }
export function allowedSources(node: string) {
  if (!Object.hasOwn(mapping, node)) return []
  const [kind, , keys] = mapping[node]
  const base = returns.find((t) => t.step === node)
  return [
    ...new Set([
      ...Object.keys(keys).map((k) => kind + '.' + k),
      ...Object.keys(base?.samples[0].values ?? {}),
    ]),
  ]
}
export function routingCatalog(flow: Flow) {
  return Object.fromEntries(flow.steps.map((t) => [t.code, allowedSources(t.code)]))
}
export function matches(route: Route | undefined, entry: string, node: string) {
  return route?.node === node && route.entries.some((e) => e === entry)
}
export function validateFlow(program: Spec[], flow: Flow) {
  for (const { binding: b } of program) {
    if (!b) continue
    ensure(
      b.flow === flow.version && flow.steps.some((t) => t.code === b.node && t.role === b.role),
      '流程版本或岗位已变更，请重新配置绑定',
    )
  }
}
export function validateRoute(m: Model, rule: Spec) {
  const b = rule.binding!
  ensure(/^Custom\d+$/.test(rule.step), '内置校验不能更换触发方式', 400)
  ensure(new Set(b.entries).size === b.entries.length, '入口重复', 400)
  ensure(
    (b.pass === 'resume') === (b.fail === 'need') &&
      (b.fail !== 'need' || (b.recovery ? Object.hasOwn(capabilities, b.node) : b.node === 'O09')),
    '请先选择支持补证的节点并配置续办动作',
    400,
  )
  const p = b.recovery
  if (p) {
    const cap = capabilities[b.node]
    ensure(
      b.pass === 'resume' && Object.hasOwn(capabilities, b.node) && cap.reviewers.includes(p.reviewer),
      '此节点不允许该审核岗位或续办动作',
      400,
    )
    if (p.policy) validatePolicy(b.node, p)
    else if (p.verification) ensure(fits(b.node, p), '凭证验真需要保留模板的全部材料和字段', 400)
    for (const list of [p.fields, p.documents, p.targets])
      ensure(list.length === new Set(list).size, '补证配置有重复项', 400)
    ensure(
      p.fields.every((k) => Object.hasOwn(cap.fields, k)),
      '不允许更正该字段',
      400,
    )
    ensure(
      p.targets.every((k) => cap.targets.includes(k)),
      '只能重算经授权的下游节点',
      400,
    )
    ensure(
      p.conditions.every(
        (c) =>
          p.fields.includes(c.field) &&
          validValue(cap.fields[c.field], c.value) &&
          (c.op === 'eq' || cap.fields[c.field] === 'money'),
      ),
      '请核对续办条件与材料的类型',
      400,
    )
    if (b.node === 'R12')
      ensure(
        p.fields.includes('Allocation.variable') === p.fields.includes('Allocation.unallocated'),
        '变动费用与未分摊必须同时更正',
        400,
      )
  }
  const types = new Map<string, string>(
    m.types.flatMap((t) => t.fields.map((f) => [t.key + '.' + f.key, f.type] as const)),
  )
  const paths = compile(rule.expression, [...types.keys()]).paths
  ensure(Object.keys(b.map).length === paths.length, '映射需覆盖规则中全部参数，不能含多余字段', 400)
  const sources = allowedSources(b.node)
  for (const k of paths) {
    const src = b.map[k]
    ensure(src && sources.includes(src), '当前步骤不可读取或尚未映射 ' + k, 400)
    ensure((src === 'Result.gross' ? 'money' : types.get(src)) === types.get(k), '映射字段类型不一致 ' + k, 400)
  }
  ensure(new Set(Object.values(b.map)).size === paths.length, '同一个来源不能同时充当多个比较参数', 400)
}
export function mappedValues(route: Route, source: Facts): Facts {
  const out: Facts = {}
  for (const [target, from] of Object.entries(route.map)) {
    ensure(Object.hasOwn(source, from), '缺少已核实的映射字段 ' + from)
    out[target] = source[from]
  }
  return out
}
// These two release tests exercise the actual receipt mapping, independent of editable parameter samples.
export function receiptTests(route: Route) {
  const cap = capabilities[route.node]
  const base = returns.find((t) => t.step === route.node)?.samples[0].values ?? {}
  if (route.recovery) {
    return [cap.example, cap.negative].map((values, i) => {
      const facts = { ...base, ...values, 'Receipt.voucher': 'V-1' }
      return {
        label: i ? '映射验证 · 差异未消除' : '映射验证 · 补证合格',
        values: mappedValues(route, facts),
        expected: i === 0,
        facts,
      }
    })
  }
  const cases = returns.find((t) => t.step === 'O09')!.samples.slice(0, 2)
  return cases.map((t) => ({
    label: '映射验证 · ' + t.label,
    values: mappedValues(route, { ...t.values, 'Receipt.voucher': 'V-1' }),
    expected: t.expected,
  }))
}
export function routedEffect(b: Route, pass: boolean, attempt: number) {
  if (pass) return b.pass === 'resume' && attempt > 0 ? 'resume' : 'continue'
  return b.fail
}

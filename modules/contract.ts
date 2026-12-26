import { z } from 'zod'
import { compile } from '../src/expression.ts'
import { key, text, schema, ensure, validateFacts, validateModel } from '../src/shared.ts'

export const node = z.strictObject({
  kind: key,
  code: text,
  title: text,
  locator: text,
  excerpt: z.string().trim().min(1).max(1600),
  values: z.record(key, z.union([z.string(), z.boolean(), z.number().int()])),
  audience: z.enum(['business', 'finance']),
})
export const blueprint = z.strictObject({
  definition: schema.omit({ rules: true }),
  checks: z
    .array(z.strictObject({ label: text, kind: key, expression: z.string().trim().min(1).max(480) }))
    .max(24)
    .optional(),
  nodes: z.array(node).max(200),
  edges: z.array(z.strictObject({ from: text, to: text, relation: key, basis: text })).max(600),
  cases: z.array(z.strictObject({ code: text, label: text, ids: z.record(key, text) })).max(40),
})
export type Blueprint = z.infer<typeof blueprint>
export const slug = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/)
export const version = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/)
export const solution = z.strictObject({ id: slug, version, title: text, description: text, blueprint })
export type Solution = z.infer<typeof solution>
export const table = z.strictObject({
  name: text,
  headers: z.array(text).min(1).max(48),
  rows: z.array(z.array(z.string().max(1024)).max(48)).max(200),
})
export type Table = z.infer<typeof table>
export const intent = z.strictObject({
  types: z
    .array(z.strictObject({ label: text, fields: z.array(text).max(48) }))
    .min(1)
    .max(16),
  links: z.array(z.strictObject({ from: text, to: text, label: text })).max(48),
})
export type Intent = z.infer<typeof intent>
export const material = z.strictObject({ intent, tables: z.array(table).max(16) })
export const shape = blueprint.shape.definition
export const stages = ['semantic', 'graph', 'quality', 'coverage', 'simulation', 'impact'] as const
export type Stage = (typeof stages)[number]
export const manifest = z.strictObject({
  protocol: z.literal(1),
  id: slug,
  version,
  title: text,
  stage: z.enum(stages),
})
export type Manifest = z.infer<typeof manifest>
const count = z.number().int().min(0)
export const report = z.strictObject({
  items: z
    .array(z.strictObject({ label: text, value: count }))
    .min(1)
    .max(12),
  warnings: z.array(text).max(20),
})
export type Report = z.infer<typeof report>
export const contracts = {
  semantic: { input: material, output: shape },
  graph: { input: z.strictObject({ definition: shape, tables: material.shape.tables }), output: blueprint },
  quality: { input: blueprint, output: report },
  coverage: { input: blueprint, output: report },
  simulation: { input: blueprint, output: report },
  impact: { input: blueprint, output: report },
}
// A plug-in can propose a graph. It can never waive these publication invariants.
export function verify(b: Blueprint) {
  validateModel(b.definition)
  for (const check of b.checks ?? []) {
    const kind = b.definition.types.find((t) => t.key === check.kind)
    ensure(kind, '试算引用未知对象', 400)
    compile(
      check.expression,
      kind.fields.map((f) => check.kind + '.' + f.key),
    )
  }
  const codes = new Map<string, string>()
  for (const n of b.nodes) {
    ensure(!codes.has(n.code), '多个对象使用相同编号，请使用唯一编号', 400)
    codes.set(n.code, n.kind)
    validateFacts(b.definition, n.kind, n.values)
    const t = b.definition.types.find((t) => t.key === n.kind)!
    ensure(
      t.fields.every((f) => !f.required || Object.hasOwn(n.values, f.key)),
      n.title + ' 缺少必填字段',
      400,
    )
  }
  const edges = new Set<string>()
  for (const e of b.edges) {
    const id = JSON.stringify([e.from, e.to, e.relation])
    ensure(
      !edges.has(id) &&
        e.from !== e.to &&
        b.definition.links.some(
          (l) => l.key === e.relation && l.from === codes.get(e.from) && l.to === codes.get(e.to),
        ),
      '重复的关联或端点不匹配',
      400,
    )
    edges.add(id)
  }
  const cases = new Set<string>()
  for (const c of b.cases) {
    ensure(
      !cases.has(c.code) &&
        Object.keys(c.ids).length &&
        Object.entries(c.ids).every(([k, id]) => codes.get(id) === k),
      '场景引用无效',
      400,
    )
    cases.add(c.code)
  }
}

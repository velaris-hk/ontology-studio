import { z } from 'zod'
export const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,62}$/)
export const text = z.string().trim().min(1).max(120)
export const field = z.strictObject({
  key,
  label: text,
  type: z.enum(['string', 'money', 'integer', 'boolean']),
  required: z.boolean(),
})
export const kind = z.strictObject({ key, label: text, fields: z.array(field).min(1).max(48) })
export const relation = z.strictObject({ key, label: text, from: key, to: key })
export const rule = z.strictObject({
  key,
  label: text,
  target: key.nullable(),
  statement: z.string().trim().min(3).max(520),
  batch: z.uuid(),
  candidate: z.uuid(),
})
export const schema = z.strictObject({
  rules: z.array(rule).max(300).optional(),
  types: z.array(kind).min(1).max(96),
  links: z.array(relation).max(150),
})
export type Model = z.infer<typeof schema>
export type Field = z.infer<typeof field>
export type Actor = {
  id: string
  role: 'owner' | 'reviewer' | 'viewer' | 'service'
  post?: string
  space?: string
}
export type Facts = Record<string, string | number | boolean>
export type Subject = { id: string; kind: string; namespace: string; code: string; title: string }
export class Problem extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export function ensure(valid: unknown, msg: string, status = 409): asserts valid {
  if (!valid) throw new Problem(status, msg)
}
export function validateModel(m: Model, prev?: Model) {
  const uniq = (a: { key: string }[]) =>
    ensure(
      a.length === new Set(a.map((x) => x.key)).size &&
        a.every((x) => !['constructor', 'prototype', '__proto__'].includes(x.key)),
      '标识重复或不可用',
    )
  uniq(m.types)
  uniq(m.links)
  uniq(m.rules ?? [])
  for (const r of m.rules ?? [])
    ensure(!r.target || m.types.some((t) => t.key === r.target), '业务规则引用了不存在的对象')
  for (const t of m.types) uniq(t.fields)
  for (const l of m.links)
    ensure(
      [l.from, l.to].every((k) => m.types.some((t) => t.key === k)),
      '关系两端必须是模型中的对象类型',
    )
  for (const old of prev?.types ?? []) {
    const next = m.types.find((t) => t.key === old.key)
    ensure(
      next &&
        old.fields.every((f) =>
          next.fields.some((g) => f.key === g.key && f.type === g.type && f.required === g.required),
        ),
      '生效的对象和字段不可删除或更改类型',
    )
    ensure(
      next.fields.every((g) => !g.required || old.fields.some((f) => f.key === g.key)),
      '已有类型只允许新增可选字段',
    )
  }
  for (const old of prev?.links ?? [])
    ensure(
      m.links.some((l) => l.key === old.key && l.from === old.from && l.to === old.to),
      '已发布的关系不可删除或更换端点',
    )
}
export function validateFacts(m: Model, k: string, values: Facts) {
  const t = m.types.find((t) => t.key === k)
  ensure(t, '对象类型不存在')
  ensure(Object.keys(values).length > 0, '请填写至少一项事实', 400)
  for (const [key, value] of Object.entries(values)) {
    const f = t.fields.find((x) => x.key === key)
    ensure(f, '未知字段 ' + key, 400)
    ensure(
      f.type === 'string'
        ? typeof value === 'string' && value.trim() && value.length <= 1024
        : f.type === 'boolean'
          ? typeof value === 'boolean'
          : Number.isSafeInteger(value) && Math.abs(Number(value)) < 1e12,
      f.label + ' 的类型或数值范围不正确',
      400,
    )
  }
}

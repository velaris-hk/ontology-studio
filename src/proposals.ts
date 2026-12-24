import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ensure, field, key, text, validateModel, schema, type Model } from './shared.ts'

const evidence = z.strictObject({
  file: z.number().int().min(0).max(5),
  at: z.string().min(1).max(160),
  text: z.string().min(1).max(520),
})
const raw = z.strictObject({
  kind: z.enum(['object', 'property', 'relation', 'rule']),
  label: text,
  parent: z.string().max(120),
  target: z.string().max(120),
  type: field.shape.type,
  detail: z.string().max(300),
  rule: z.string().max(520),
  engines: z.array(z.enum(['nv', 'oa', 'doc', 'local', 'join'])).min(1),
  evidence: z.array(evidence).min(1).max(6),
})
export const extraction = z.object({
  items: z.array(raw).min(1).max(360),
  stats: z.record(z.string(), z.number().int().min(0)),
  warnings: z.array(z.string()),
})
export type Proposal = z.infer<typeof raw> & { id: string; key: string; match: 'new' | 'same' | 'conflict' }
const idOf = (s: string) =>
  s
    .trim()
    .normalize('NFKC')
    .replace(/[\s_-]/gu, '')
    .toLowerCase()
const keyFor = (prefix: string, name: string) => {
  if (/^[a-zA-Z][a-zA-Z0-9_]{0,60}$/.test(name) && !['constructor', 'prototype'].includes(name)) return name
  return prefix + '_' + createHash('sha256').update(name).digest('hex').slice(0, 10)
}
export function proposals(base: Model, items: z.infer<typeof extraction>['items']) {
  const lookup = new Map<string, string>()
  const rows: Proposal[] = []
  for (const b of base.types) for (const n of [b.key, b.label]) lookup.set(idOf(n), b.key)
  for (const original of items.filter((t) => t.kind === 'object')) {
    const known = lookup.get(idOf(original.label))
    const k = known ?? keyFor('Entity', original.label)
    lookup.set(idOf(original.label), k)
    rows.push({ ...original, id: randomUUID(), key: k, match: known ? 'same' : 'new' })
  }
  for (const t of items.filter((t) => t.kind !== 'object')) {
    const parent = lookup.get(idOf(t.parent)) ?? ''
    const target = lookup.get(idOf(t.target)) ?? ''
    const row: Proposal = {
      ...t,
      id: randomUUID(),
      key: keyFor(t.kind, t.kind === 'rule' ? parent + '|' + t.rule : t.label),
      parent,
      target,
      match: 'new',
    }
    if (t.kind === 'property') {
      const exists = base.types
        .find((b) => b.key === parent)
        ?.fields.find((f) => [f.key, f.label].some((k) => idOf(k) === idOf(t.label)))
      if (exists) {
        row.key = exists.key
        row.match = exists.type === t.type ? 'same' : 'conflict'
        if (row.match === 'conflict')
          row.detail = '已发布字段类型为 ' + exists.type + '。请驳回或使用新的字段名和标识。'
      } else if (!parent) row.match = 'conflict'
    } else if (t.kind === 'relation') {
      const known = base.links.find(
        (l) => l.from === parent && l.to === target && idOf(l.label) === idOf(t.label),
      )
      row.key = known?.key ?? keyFor('rel', parent + '|' + t.label + '|' + target)
      if (known) row.match = 'same'
      if (!parent || !target || parent === target) row.match = 'conflict'
    } else if (t.parent && !parent) {
      row.detail = '未识别适用对象「' + t.parent + '」，请复核归属。'
      row.match = 'conflict'
    }
    rows.push(row)
  }
  return reconcile(base, rows)
}
// Reconcile only open proposals. Preserve original evidence and the frozen decisions of a reviewed batch.
const moneyName = (name: string) => idOf(name).replace(/(?:金额)?\(分\)$|金额$|分$/u, '')
export function reconcile(base: Model, rows: Proposal[]) {
  for (const row of rows) {
    if (row.kind === 'property' && row.type === 'money' && row.match === 'new') {
      const matches =
        base.types
          .find((t) => t.key === row.parent)
          ?.fields.filter((f) => f.type === 'money' && moneyName(f.label) === moneyName(row.label)) ?? []
      if (matches.length === 1 && moneyName(row.label)) {
        row.key = matches[0].key
        row.detail = '已匹配「' + matches[0].label + '」的分单位金额字段，保留原标识。'
        row.match = 'same'
      } else if (matches.length > 1) {
        row.match = 'conflict'
        row.detail = '有多个相近的金额字段，请核对名称。'
      }
    }
    if (row.kind === 'rule' && !row.parent && row.match !== 'conflict') {
      const scope = base.types
        .filter((t) => row.rule.startsWith(t.label))
        .sort((a, b) => b.label.length - a.label.length)[0]
      if (scope) row.parent = scope.key
    }
    if (row.kind === 'rule') {
      const known = base.rules?.find((r) => r.statement === row.rule && r.target === (row.parent || null))
      if (known) {
        row.match = 'same'
        row.key = known.key
      } else if (base.rules?.some((r) => r.label === row.label && r.target === (row.parent || null)))
        row.match = 'conflict'
    }
  }
  return rows
}
const overrides = z.strictObject({
  key,
  label: text,
  parent: z.union([key, z.literal('')]),
  target: z.union([key, z.literal('')]),
  type: field.shape.type,
  rule: z.string().trim().max(520),
})
export const vote = z.strictObject({ id: z.uuid(), accept: z.boolean(), edit: overrides.partial().optional() })
export type Vote = z.infer<typeof vote>
export function plan(base: Model, batch: string, items: Proposal[], votes: Vote[]) {
  const change = items.filter((t) => t.match !== 'same')
  const byId = new Map(votes.map((d) => [d.id, d]))
  ensure(
    votes.length === change.length && byId.size === change.length && change.every((t) => byId.has(t.id)),
    '请逐项核对所有变更，不能重复或遗漏',
  )
  for (const t of change) {
    const { accept, edit } = byId.get(t.id)!
    if (!accept) continue
    const allowed = {
      object: ['key', 'label'],
      property: ['key', 'label', 'parent', 'type'],
      relation: ['key', 'label', 'parent', 'target'],
      rule: ['key', 'label', 'parent', 'rule'],
    }
    ensure(
      Object.keys(edit ?? {}).every((k) => allowed[t.kind].includes(k)),
      '修改内容与候选类别不一致',
    )
    if (t.kind === 'rule' && t.match === 'conflict' && !t.parent)
      ensure(edit?.parent !== undefined, '请明确选择条款的适用对象或全局')
  }
  const selected = change
    .filter((t) => byId.get(t.id)!.accept)
    .map((t) => ({ ...t, ...byId.get(t.id)!.edit, originalKey: t.key }))
  if (!selected.length) return null
  const next = structuredClone(base)
  const remap = new Map<string, string>()
  for (const o of selected.filter((o) => o.kind === 'object')) {
    ensure(
      !next.types.some((t) => t.key === o.key || idOf(t.label) === idOf(o.label)),
      o.label + ' 与现有对象冲突',
    )
    remap.set(o.originalKey, o.key)
    next.types.push({ key: o.key, label: o.label, fields: [] })
  }
  const lookup = (k: string) => remap.get(k) ?? k
  const find = (k: string) => next.types.find((t) => t.key === lookup(k))
  for (const row of selected) {
    if (row.kind === 'object') continue
    const from = find(row.parent)
    if (row.kind === 'property') {
      ensure(from, '字段「' + row.label + '」缺少已接受的对象')
      ensure(
        !from.fields.some(
          (f) =>
            f.key === row.key ||
            idOf(f.label) === idOf(row.label) ||
            (row.type === 'money' &&
              f.type === 'money' &&
              !!moneyName(f.label) &&
              moneyName(f.label) === moneyName(row.label)),
        ),
        '字段已存在或命名冲突 · ' + row.label,
      )
      from.fields.push({ key: row.key, label: row.label, type: row.type, required: false })
    } else if (row.kind === 'relation') {
      const to = find(row.target)
      ensure(from && to && from.key !== to.key, '关系「' + row.label + '」需要两个已接受的不同对象')
      ensure(
        !next.links.some(
          (r) =>
            r.key === row.key || (r.from === from.key && r.to === to.key && idOf(r.label) === idOf(row.label)),
        ),
        '关系重复 · ' + row.label,
      )
      next.links.push({ key: row.key, label: row.label, from: from.key, to: to.key })
    } else {
      ensure(!row.parent || from, '规则「' + row.label + '」的适用对象未被接受')
      ensure(row.rule.length >= 3, '请补充业务规则正文')
      const target = from?.key ?? null
      next.rules ??= []
      ensure(
        !next.rules.some(
          (r) =>
            r.key === row.key ||
            (r.target === target && (r.statement === row.rule || idOf(r.label) === idOf(row.label))),
        ),
        '重复或矛盾的规则 · ' + row.label,
      )
      next.rules.push({ key: row.key, label: row.label, target, statement: row.rule, batch, candidate: row.id })
    }
  }
  for (const t of next.types) ensure(t.fields.length, t.label + ' 至少需要一个已接受的属性')
  const model = schema.parse(next)
  validateModel(model, base)
  return model
}

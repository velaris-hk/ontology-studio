import { z } from 'zod'
import { parse } from 'yaml'
import { ensure } from '../../src/shared.ts'
import { fingerprint, type Discovery } from '../../src/implementation.ts'
import type { Intent } from '../../src/config-language.ts'
import type { applyBundle } from '../../src/config-runtime.ts'
import { exchange } from './nvidia.ts'

export type Report = Awaited<ReturnType<typeof applyBundle>>
const fields = {
  binding_key: 'Unique proposal binding',
  entry: 'Workflow entry or schema change',
  subject_key: 'Workflow node or ontology type',
  policy: 'Typed field, relationship or recovery policy. Amounts in integer fen.',
}
export const projectionFields = Object.keys(fields)
type Binding = Record<keyof typeof fields, string>
type Column = { name: string; type: string; description: string }
export type Projection = { key: string; rows: Binding[]; objects: Record<string, Column[]> }

// Only validated identifiers, business enums and fingerprints leave the Studio process.
// Never include free text, source URLs, reviewer identities, file names or sample values.
export function project(key: string, intent: Intent, report: Report, discovery?: Discovery): Projection {
  const rows: Binding[] = []
  const objects: Projection['objects'] = Object.create(null)
  function add(entry: string, subject_key: string, policy: string) {
    const binding_key = 'B' + key.slice(0, 12) + '_' + (rows.length + 1)
    ensure(
      [entry, subject_key, policy].every((s) => /^[A-Za-z0-9_.-]{1,300}$/.test(s)),
      '图谱投影包含不支持的标识符',
    )
    rows.push({ binding_key, entry, subject_key, policy })
  }
  function field(owner: string, name: string, kind: string) {
    const columns = (objects[owner] ??= [])
    if (columns.some((c) => c.name === name)) return
    columns.push({
      name,
      type: kind === 'string' ? 'TEXT' : kind === 'boolean' ? 'BOOLEAN' : 'INTEGER',
      description: owner + '.' + name + ' is ' + kind + (kind === 'money' ? ' in fen' : ''),
    })
    add('schema', owner, 'field_' + name + '_' + kind)
  }
  for (const route of intent.routes) {
    const bound = report.routes.find((t) => t.node === route.node)
    ensure(bound && bound.entries.length === route.entries.length, '缺少已模拟的流程绑定')
    for (const entry of route.entries) {
      ensure(bound.entries.includes(entry), '模拟未覆盖指定入口')
      add(
        entry,
        route.node,
        [route.reviewer, bound.kind, route.thresholdFen ?? 'na', ...route.targets].join('_'),
      )
    }
  }
  for (const t of intent.types) for (const f of t.fields) field(t.key, f.key, f.type)
  for (const link of intent.links) add('schema', link.from, 'link_' + link.key + '_to_' + link.to)
  for (const rule of intent.rules) add('rule', rule.step, 'test_' + fingerprint(rule).slice(0, 16))
  for (const change of intent.edits ?? []) {
    if (change.kind === 'label' || change.kind === 'rule')
      add('schema', change.kind, 'edit_' + fingerprint(change).slice(0, 16))
  }
  if (rows.length)
    for (const table of discovery?.tables ?? [])
      for (const c of table.columns) {
        if (!c.key || !c.type) continue
        const [owner, name] = c.key.split('.')
        field(owner, name, c.type)
      }
  ensure(rows.length <= 500, '请将大于 500 项的建模需求拆分提交')
  return { key, rows, objects }
}
export function planModel(p: Projection) {
  const id = 'draft_' + p.key.slice(0, 20)
  const specs = [
    {
      name: 'bindings',
      columns: Object.entries(fields).map(([name, description]) => ({ name, description, type: 'TEXT' })),
    },
    ...Object.entries(p.objects).map(([name, columns]) => ({ name: 'type_' + name, columns })),
  ]
  const tables = specs.map((t, i) => ({
    id: id + '_t' + i,
    name: t.name,
    description: 'Studio ' + t.name,
    pk: i === 0 ? ['binding_key'] : [],
    columns: t.columns.map((c, j) => ({ ...c, id: id + '_t' + i + '_c' + j })),
  }))
  const terms = tables.map((t) => ({
    id: t.id + '_term',
    name: t.name + ' ' + id,
    description: t.description,
    represents: [t.id],
    columns_attributes: t.columns.map((c) => ({
      id: c.id + '_attr',
      name: c.name,
      description: c.description,
      column_id: c.id,
    })),
  }))
  return {
    data_layer: {
      databases: [
        {
          id,
          dialect: 'postgres',
          schemas: [{ id: id + '_schema', name: 'studio', database_name: id, tables }],
        },
      ],
    },
    semantic_layer: { terms },
  }
}
const item = z.object({ id: z.string().min(1), name: z.string() })
const exported = z.object({
  data_layer: z.object({
    databases: z.tuple([
      z.object({
        id: z.string(),
        schemas: z.tuple([
          z.object({
            name: z.literal('studio'),
            database_name: z.string(),
            tables: z.array(
              item.extend({ columns: z.array(item.extend({ type: z.string(), description: z.string() })) }),
            ),
          }),
        ]),
      }),
    ]),
  }),
  semantic_layer: z.object({
    terms: z.array(
      item.extend({
        represents: z.array(z.string()),
        columns_attributes: z.array(item.extend({ column_id: z.string() })),
      }),
    ),
  }),
})
export function reconcileSemantic(p: Projection, raw: unknown, database: string) {
  const { data_layer, semantic_layer } = exported.parse(raw)
  const db = data_layer.databases[0],
    schema = db.schemas[0]
  const expected = planModel(p)
  const catalog = expected.data_layer.databases[0]
  const tables = catalog.schemas[0].tables
  ensure(
    db.id === database &&
      schema.database_name === catalog.id &&
      tables.length === schema.tables.length &&
      semantic_layer.terms.length === tables.length,
    'NVIDIA 返回的模型范围不符',
  )
  let columns = 0
  const names: string[] = []
  for (const [i, t] of tables.entries()) {
    const found = schema.tables.find((s) => s.name === t.name)
    const term = semantic_layer.terms.find((s) => s.name === expected.semantic_layer.terms[i].name)
    ensure(
      found &&
        term &&
        term.represents.length === 1 &&
        term.represents[0] === found.id &&
        found.columns.length === t.columns.length &&
        term.columns_attributes.length === t.columns.length,
      'NVIDIA 术语绑定或字段数量不符',
    )
    for (const column of t.columns) {
      const c = found.columns.find((f) => f.name === column.name)
      ensure(
        c &&
          c.type.toUpperCase() === column.type &&
          c.description === column.description &&
          term.columns_attributes.some((a) => a.name === c.name && a.column_id === c.id),
        'NVIDIA 字段类型、单位或术语映射不符',
      )
      if (!i) names.push(c.name)
      columns++
    }
  }
  return { database, terms: tables.length, columns, names }
}
export async function semantic(
  p: Projection,
  token: string,
  existing?: string,
  onImport?: (database: string) => void,
) {
  const { liveId, body } = await exchange(token, planModel(p), existing, onImport)
  return reconcileSemantic(p, parse(body), liveId)
}
export function csv(p: Projection, names: string[]) {
  ensure(names.join() === projectionFields.join(), '图谱和语义目录字段不一致')
  return (
    [names.join(','), ...p.rows.map((row) => names.map((k) => row[k as keyof Binding]).join(','))].join('\n') +
    '\n'
  )
}

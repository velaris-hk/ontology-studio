import { parse } from 'yaml'
import { z } from 'zod'
import { fields, digest, type Snapshot } from './snapshot.ts'
import { ensure } from '../../src/shared.ts'

// Keep a separate catalog for each version. Import no raw cells or exercise IDs.
export function semanticModel(snapshot: Snapshot) {
  const suffix = snapshot.key.slice(0, 16)
  const id = 'haohu_' + suffix
  const table = id + '_reviews'
  const columns = Object.entries(fields).map(([name, description]) => ({
    id: id + '_' + name,
    name,
    description,
    type: name.endsWith('_fen') || name === 'returned' ? 'INTEGER' : 'TEXT',
  }))
  const term = id + '_term'
  const measure = columns.filter((c) => ['gross_fen', 'variable_fen'].includes(c.name))
  return {
    data_layer: {
      databases: [
        {
          id,
          dialect: 'postgres',
          schemas: [
            {
              id: id + '_schema',
              name: 'studio',
              database_name: id,
              tables: [
                {
                  id: table,
                  name: 'reviews',
                  description: 'Signed Haohu exercises ' + snapshot.tag,
                  pk: ['exercise'],
                  columns,
                },
              ],
            },
          ],
        },
      ],
    },
    semantic_layer: {
      terms: [
        {
          id: term,
          name: 'Haohu review ' + suffix,
          description: 'Two entries per exercise, values in integer fen',
          represents: [table],
          columns_attributes: columns.map((c) => ({
            id: c.id + '_attr',
            name: c.name,
            description: c.description,
            column_id: c.id,
          })),
        },
      ],
      sql_attributes: {
        manual: [
          {
            id: id + '_formula',
            term_id: term,
            name: 'Contribution ' + suffix,
            description: 'Operating contribution in fen',
            sql: 'SELECT gross_fen - variable_fen AS contribution_fen FROM studio.reviews',
            sql_column_is: measure.map((c) => c.id),
          },
        ],
      },
    },
  }
}
const item = z.object({ id: z.string(), name: z.string() })
const readback = z.object({
  data_layer: z.object({
    databases: z.array(
      z.object({
        id: z.string(),
        schemas: z.array(
          z.object({
            name: z.string(),
            database_name: z.string(),
            tables: z.array(item.extend({ columns: z.array(item) })),
          }),
        ),
      }),
    ),
  }),
  semantic_layer: z.object({
    terms: z.array(
      item.extend({
        represents: z.array(z.string()),
        columns_attributes: z.array(item.extend({ column_id: z.string() })),
      }),
    ),
    sql_attributes: z.object({
      manual: z.array(
        item.extend({ term_id: z.string(), sql: z.string(), sql_column_is: z.array(z.string()) }),
      ),
    }),
  }),
})
export function checkModel(snapshot: Snapshot, body: string, liveId: string) {
  const expected = semanticModel(snapshot)
  const db = expected.data_layer.databases[0],
    table = db.schemas[0].tables[0],
    term = expected.semantic_layer.terms[0],
    formula = expected.semantic_layer.sql_attributes.manual[0]
  const result = readback.parse(parse(body, { maxAliasCount: 0 }))
  const catalog = result.data_layer.databases
  const found = catalog[0]?.schemas
    .find((s) => s.name === 'studio' && s.database_name === db.id)
    ?.tables.find((t) => t.name === table.name)
  const semantic = result.semantic_layer.terms.find((t) => t.name === term.name)
  const sql = result.semantic_layer.sql_attributes.manual.find((t) => t.name === formula.name)
  ensure(
    catalog.length === 1 &&
      catalog[0].id === liveId &&
      found &&
      semantic?.represents.includes(found.id) &&
      found.columns.length === table.columns.length &&
      table.columns.every((c) =>
        found.columns.some(
          (t) =>
            t.name === c.name &&
            semantic.columns_attributes.some((a) => a.column_id === t.id && a.name === t.name),
        ),
      ) &&
      sql?.term_id === semantic.id &&
      sql.sql === formula.sql &&
      sql.sql_column_is.length === 2 &&
      ['gross_fen', 'variable_fen'].every((name) =>
        found.columns.some((c) => c.name === name && sql.sql_column_is.includes(c.id)),
      ),
    'NVIDIA 回读的字段、术语或公式与快照不一致',
  )
  return {
    database: liveId,
    columns: table.columns.length,
    terms: 1,
    formula: sql.sql,
    exportHash: digest(body),
  }
}
export async function syncSemantic(snapshot: Snapshot, token: string) {
  const model = semanticModel(snapshot)
  const { liveId, body } = await exchange(token, model)
  return checkModel(snapshot, body, liveId)
}
export async function exchange(
  token: string,
  model: object,
  existing?: string,
  onImport?: (database: string) => void,
) {
  const post = async (path: string, body: object) => {
    const res = await fetch('http://127.0.0.1:39896/api/model/' + path, {
      method: 'POST',
      headers: {
        'x-auto-ontology-gateway-token': token,
        'content-type': path === 'export' ? 'application/json' : 'application/x-yaml',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    ensure(res.ok, 'NVIDIA ' + path.split('?')[0] + ' 返回 ' + res.status, 502)
    return res.text()
  }
  if (existing) return { liveId: existing, body: await post('export', { databases: [existing] }) }
  const imported = z
    .object({ success: z.literal(true), summary: z.object({ database_ids: z.tuple([z.string().min(1)]) }) })
    .parse(JSON.parse(await post('import?replace=false&embed=false', model)))
  const [liveId] = imported.summary.database_ids
  onImport?.(liveId)
  return { liveId, body: await post('export', { databases: [liveId] }) }
}

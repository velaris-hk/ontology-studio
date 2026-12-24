import { z } from 'zod'
import type { FeedConfig, Access } from '../examples/feeds.ts'
import { fixedHeaders, normalize } from '../examples/verification.ts'
import { ensure } from './shared.ts'
import { parseRegister } from './register.ts'

const field = z
  .string()
  .trim()
  .min(1)
  .max(63)
  .regex(/^[\p{L}\p{N}_. -]+$/u)
  .refine((v) => v.split('.').every((k) => !!k && !['prototype', '__proto__', 'constructor'].includes(k)))
const label = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^=+@\p{C},，、:：]+$/u)
export const feedSchema = z.strictObject({
  kind: z.enum(['api', 'postgres', 'feishu']),
  title: label,
  demo: z.boolean(),
  endpoint: z.string().trim().max(600),
  path: field.or(z.literal('')),
  cursor: field.or(z.literal('')),
  cursorParam: field,
  host: z.string().trim().max(253),
  port: z.number().int().min(1).max(65535),
  database: z.string().trim().max(63),
  schema: field,
  table: z.string().trim().max(70),
  every: z.number().int().min(0).max(10080),
  maxAge: z.number().int().min(1).max(43200),
  failure: z.enum(['block', 'pause', 'retry']),
  mapping: z
    .array(z.strictObject({ from: field, to: label }))
    .min(6)
    .max(30),
  filters: z
    .array(
      z.strictObject({
        field,
        op: z.enum(['eq', 'ne', 'gte', 'lte', 'contains']),
        value: z
          .string()
          .trim()
          .min(1)
          .max(110)
          .regex(/^[^\p{C}]+$/u),
      }),
    )
    .max(8),
})
export const accessSchema = z.strictObject({
  user: z.string().trim().min(1).max(80).optional(),
  app: z.string().trim().min(1).max(128).optional(),
  secret: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^[^\p{C}]+$/u)
    .optional(),
})
const simple = /^[a-zA-Z_][a-zA-Z_0-9]{0,62}$/
export function validateFeed(f: FeedConfig, access: Access) {
  const unique = (list: string[]) => new Set(list.map(normalize)).size === list.length
  const destinations = f.mapping.map((m) => m.to)
  ensure(
    unique(destinations) &&
      unique(f.mapping.map((m) => m.from)) &&
      fixedHeaders.every((k) => destinations.includes(k)),
    '请逐项映射固定列和业务列，不能重复使用同一列',
    400,
  )
  ensure(f.every === 0 || f.maxAge > f.every, '有效时长必须大于同步间隔', 400)
  ensure(
    f.filters.every((r) => !['gte', 'lte'].includes(r.op) || Number.isFinite(Number(r.value))),
    '上下界须填写数值',
    400,
  )
  ensure(
    unique(f.filters.filter((r) => r.op === 'eq').map((r) => r.field)),
    '同一查询字段不能设置多个等值条件',
    400,
  )
  if (f.demo) {
    ensure(!Object.keys(access).length, '演练连接不接收密钥', 400)
    return
  }
  if (f.kind === 'api') {
    let u: URL | undefined
    try {
      u = new URL(f.endpoint)
    } catch {}
    ensure(
      u && u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && !u.port,
      '请填写不含查询串、账号与密钥的 HTTPS 接口地址',
      400,
    )
    ensure(!f.cursor || !f.filters.some((r) => r.field === f.cursorParam), '翻页参数和查询参数不能同名', 400)
  } else if (f.kind === 'postgres') {
    ensure(
      /^[a-z0-9.-]+$/i.test(f.host) &&
        simple.test(f.database) &&
        simple.test(f.schema) &&
        simple.test(f.table) &&
        access.user &&
        access.secret,
      '请填写 PostgreSQL 主机、数据库、模式、表名与只读账号',
      400,
    )
    ensure(!['information_schema', 'pg_catalog'].includes(f.schema.toLowerCase()), '仅支持业务表和视图', 400)
    ensure(
      [...f.mapping.map((m) => m.from), ...f.filters.map((m) => m.field)].every((k) => !k.includes('.')),
      '数据库请填写单列名称',
      400,
    )
  } else {
    ensure(
      /^tbl[a-zA-Z0-9]+$/.test(f.table) &&
        access.app &&
        /^[a-zA-Z0-9]+$/.test(access.app) &&
        access.user &&
        /^cli_[a-zA-Z0-9]+$/.test(access.user) &&
        access.secret,
      '请填写飞书应用 ID、应用密钥、Base Token 和数据表 ID',
      400,
    )
  }
}
export type Raw = Record<string, unknown>
export function valueAt(row: unknown, path: string): unknown {
  if (!path) return row
  for (const part of path.split('.')) {
    if (!row || typeof row !== 'object' || !Object.hasOwn(row, part)) return
    row = (row as Raw)[part]
  }
  return row
}
export function scalar(x: unknown): string {
  if (Array.isArray(x)) return x.map((p) => (typeof p === 'object' && p ? scalar(p.text) : scalar(p))).join('')
  if (typeof x === 'boolean') return x ? '是' : '否'
  return typeof x === 'number' || typeof x === 'string' ? String(x).trim() : ''
}
export const columns = (f: FeedConfig) =>
  Array.from(new Set([...f.mapping.map((t) => t.from), ...f.filters.map((t) => t.field)]))
export const equality = (f: FeedConfig) => f.filters.filter((t) => t.op === 'eq')
export function materialize(node: string, f: FeedConfig, rows: Raw[]) {
  ensure(rows.length <= 500, '查询超过 500 行，请增加条件后重试', 400)
  const read = (row: Raw, key: string) =>
    scalar(f.kind === 'api' ? valueAt(row, key) : Object.hasOwn(row, key) ? row[key] : undefined)
  const matched = rows.filter((row) =>
    f.filters.every((c) => {
      const x = read(row, c.field)
      ensure(x !== '', '未找到查询字段或值为空，请核对条件', 400)
      if (c.op === 'eq') return x === c.value
      if (c.op === 'ne') return x !== c.value
      if (c.op === 'contains') return x.includes(c.value)
      ensure(Number.isFinite(Number(x)), '查询字段不是数值', 400)
      return c.op === 'gte' ? Number(x) >= Number(c.value) : Number(x) <= Number(c.value)
    }),
  )
  ensure(matched.length, '查询没有命中记录，已停止本次同步', 400)
  const matrix = [f.mapping.map((m) => m.to), ...matched.map((r) => f.mapping.map((m) => read(r, m.from)))]
  for (const [i, row] of matrix.slice(1).entries()) {
    const at = row.indexOf('')
    ensure(
      at === -1,
      '第 ' + (i + 1) + ' 条记录缺少「' + (f.mapping[at]?.from ?? '') + '」，请核对来源字段和列值',
      400,
    )
  }
  const csv = matrix.map((a) => a.map((v) => '"' + v.replaceAll('"', '""') + '"').join(',')).join('\n')
  ensure(Buffer.byteLength(csv) <= 500000, '映射后超过 500 KB，请缩小查询范围', 400)
  const out = parseRegister(csv, node)
  out.records.sort((a, b) => a.sha256.localeCompare(b.sha256))
  return out
}

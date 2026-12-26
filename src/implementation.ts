import { z } from 'zod'
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Pool, DB } from './db.ts'
import { audit } from './db.ts'
import { ensure, type Model, type Facts, type Field } from './shared.ts'
import { parseFiles, validFile } from './modeling.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { request } from '../integrations/zhimai/client.ts'
import { mapping } from '../integrations/zhimai/pilot.ts'
import { fieldNames } from '../examples/verification.ts'
import { allowedSources } from './routing.ts'
import type { Spec } from './rulebook.ts'
import type { Intent } from './config-language.ts'
import type { Access } from './access.ts'
import { lock } from './catalog.ts'

const selection = z.strictObject({
  demo: z.boolean().optional(),
  files: z.array(validFile).max(6).optional(),
  limit: z.number().int().min(1).max(200).default(48),
})
const sourceData = z.strictObject({
  extraction: z
    .strictObject({
      graphs: z.int().nonnegative(),
      entities: z.int().nonnegative(),
      documents: z.int().nonnegative(),
      fields: z.int().nonnegative(),
    })
    .optional(),
  clauses: z
    .array(
      z.strictObject({ file: z.number().int(), at: z.string().max(160), text: z.string().min(1).max(2000) }),
    )
    .max(180),
  tables: z
    .array(
      z.strictObject({
        file: z.number().int(),
        name: z.string().max(120),
        row: z.number().int(),
        count: z.number().int(),
        history: z.boolean(),
        fields: z
          .array(
            z.strictObject({
              name: z.string().min(1).max(90),
              kind: z.string().max(10),
              inferred: z.enum(['string', 'number', 'boolean', 'integer']).optional(),
            }),
          )
          .max(48),
        samples: z
          .array(z.strictObject({ line: z.number().int(), values: z.array(z.string().max(180)).max(48) }))
          .max(300),
      }),
    )
    .max(16),
})
const hidden =
  /(?:-----BEGIN .*PRIVATE KEY|\bBearer\s+\S{8}|(?:\b(?:api[_-]?key|token|password)|密码|密钥|口令|令牌)\s*[=:：]|AIza[\w-]{20}|sk-[\w-]{18})/i
export function assertSafe(value: unknown) {
  ensure(!hidden.test(JSON.stringify(value)), '资料中疑似包含凭据，请先去除密钥、令牌或口令', 400)
}
export function fingerprint(value: unknown): string {
  // JSONB reorders keys. Canonicalize objects while preserving arrays and row order.
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
          : v,
      ),
    )
    .digest('hex')
}
type FlowReader = (c: Connection) => Promise<unknown>
const remote: FlowReader = async (c) =>
  (await request(c, 'plugins/zhimai.plugin-org/data/flows', { scene: 'return', limit: 1 })).data
export async function activeDefinition(c: Connection, reader: FlowReader = remote) {
  const live = await reader(c).catch(() => null)
  const data = z
    .object({
      definitions: z.array(
        z.object({
          version: z.string(),
          enabled: z.boolean(),
          scene: z.string(),
          rev: z.number(),
          stepCount: z.number(),
          name: z.string(),
        }),
      ),
    })
    .safeParse(live)
  ensure(data.success, '无法从智脉确认流程定义，未使用失效缓存', 503)
  const [plan, ...others] = data.data.definitions.filter(
    (v) => v.scene === 'return' && v.enabled && v.version === c.version,
  )
  ensure(
    plan &&
      !others.length &&
      plan.stepCount === c.steps.length &&
      new Set(c.steps.map((t) => t.code)).size === plan.stepCount,
    '智脉流程已停用或定义与接入版本不一致，请重新同步',
  )
  return {
    name: plan.name,
    version: c.version,
    revision: plan.rev,
    steps: c.steps.map((t) => ({
      code: t.code,
      name: t.name,
      role: t.role,
      mode: t.mode,
      fields: Object.hasOwn(mapping, t.code) ? allowedSources(t.code) : [],
      supported: ['O04', 'O09', 'R12'].includes(t.code),
    })),
  }
}
type Scope = {
  base: {
    model: number
    seq: number
    rules: number | null
    access: number
    org: number
    flow: string | null
    directory: string
    batches: unknown[]
  }
  program: Spec[]
  catalog: { model: Model }
}
export async function inspectCatalog(
  db: DB,
  s: string,
  c: Connection | null,
  scope: Scope,
  reader?: FlowReader,
) {
  const flow = c ? await activeDefinition(c, reader) : null
  // The connection contract is the authorized projection. Never read sealed credentials or business rows here.
  const rows =
    await db`select f.id,f.node,f.title,f.current_batch,f.config->>'kind' kind,(f.config->>'demo')::boolean demo,
 f.config->'mapping' fields,b.digest
 from proof_feeds f join proof_feed_batches b on (b.space,b.feed,b.id)=(f.space,f.id,f.current_batch)
 where f.space=${s} and f.enabled and f.fault is null and f.last_success+make_interval(mins=>(f.config->>'maxAge')::int)>now() order by f.node,f.id`
  const feeds = rows.map((f) => {
    const policy = scope.program.find(
      (t) => t.binding?.node === f.node && t.binding?.recovery?.policy?.source === f.id,
    )?.binding?.recovery?.policy
    const columns = z
      .array(z.object({ from: z.string(), to: z.string() }))
      .parse(f.fields)
      .map((i) => {
        const target =
          policy?.fields.find((v) => v.column === i.to)?.target ??
          Object.keys(fieldNames).find((k) => fieldNames[k] === i.to)
        return { from: i.from, column: i.to, target: target ?? '' }
      })
    return {
      node: String(f.node),
      title: String(f.title),
      kind: String(f.kind),
      demo: !!f.demo,
      columns,
      linked: !!policy,
    }
  })
  const stamp = fingerprint({ base: scope.base, flow, rows, model: scope.catalog.model })
  return { flow, feeds, stamp }
}
type Catalog = Awaited<ReturnType<typeof inspectCatalog>>
const normalize = (v: string) =>
  v
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, '')
    .replace(/\((元|分)\)$/, '')
    .toLowerCase()
export function indexFields(model: Model, feeds: Catalog['feeds']) {
  const index = new Map<string, Map<string, Field['type']>>()
  const add = (name: string, key: string, type: Field['type']) => {
    if (!name) return
    const k = normalize(name)
    if (!index.has(k)) index.set(k, new Map())
    index.get(k)!.set(key, type)
  }
  for (const t of model.types)
    for (const f of t.fields) {
      const key = t.key + '.' + f.key
      const aliases = [key, f.key, f.label, t.label + f.label, fieldNames[key]]
      for (const [kind, , names] of Object.values(mapping)) if (kind === t.key) aliases.push(names[f.key])
      for (const source of feeds)
        for (const item of source.columns) if (item.target === key) aliases.push(item.from, item.column)
      for (const name of aliases) add(name, key, f.type)
    }
  return (label: string) => {
    const matches = index.get(normalize(label))
    if (!matches || matches.size !== 1) return { key: '', type: '', ambiguous: !!matches }
    const [[key, type]] = matches
    return { key, type, ambiguous: false }
  }
}
function cell(value: string, type: string, name: string) {
  if (type === 'boolean') {
    if (/^(是|true|1|已匹配)$/i.test(value)) return true
    if (/^(否|false|0|未匹配)$/i.test(value)) return false
    return null
  }
  if (type === 'money' || type === 'integer') {
    const yuan = type === 'money' && /\(元\)$/.test(name.normalize('NFKC'))
    if (!(yuan ? /^-?\d+(?:\.\d{1,2})?$/ : /^-?\d+$/).test(value)) return null
    const amount = yuan ? Math.round(Number(value) * 100) : Number(value)
    return Number.isSafeInteger(amount) ? amount : null
  }
  return value
}
export type LocalSample = { label: string; entry: string; facts: Facts; issue: string }
export function discoverTables(data: z.infer<typeof sourceData>, model: Model, catalog: Catalog) {
  const match = indexFields(model, catalog.feeds)
  const samples: LocalSample[] = []
  const replayFields = new Set([
    'Policy.path',
    'Approval.proposed',
    'ReturnParcel.matched',
    'Receipt.paidBack',
    'Receipt.status',
    'Allocation.variable',
    'Allocation.unallocated',
    'Allocation.estimate',
    ...(catalog.flow?.steps.flatMap((t) => (t.supported ? t.fields : [])) ?? []),
  ])
  const tables = data.tables.map(({ samples: rows, fields, ...table }) => {
    const columns = fields.map((f) => {
      const target = match(f.name)
      const nodes = catalog.flow?.steps.filter((t) => t.fields.includes(target.key)).map((t) => t.code) ?? []
      return { ...f, ...target, nodes }
    })
    for (const r of rows) {
      const facts: Facts = {}
      let entry = '',
        issue = ''
      columns.forEach((f, j) => {
        const v = r.values[j]
        if (!v) return
        if (['入口', 'entry'].includes(f.name))
          entry =
            (
              { 原生工作流: 'native', 原生: 'native', agent: 'agent', native: 'native' } as Record<
                string,
                string
              >
            )[v.toLowerCase()] ?? ''
        if (!f.key || !replayFields.has(f.key)) return
        const parsed = cell(v, f.type, f.name)
        if (parsed === null || Object.hasOwn(facts, f.key)) issue = '字段重复或类型不符'
        else facts[f.key] = parsed
      })
      samples.push({
        label: '文件 ' + (table.file + 1) + ' · ' + table.name + ' · ' + r.line,
        entry,
        facts,
        issue: ['native', 'agent'].includes(entry) ? issue : '缺少有效入口',
      })
    }
    return { ...table, columns }
  })
  return { tables, samples }
}
export async function discover(
  db: Pool,
  s: string,
  a: Access,
  c: Connection | null,
  scope: Scope,
  input: unknown,
  reader?: FlowReader,
  orchestrate = false,
) {
  const x = selection.parse(input)
  ensure(!(x.demo && x.files?.length), '请选择上传资料或演练资料', 400)
  const files = x.demo
    ? await Promise.all(
        ['returns.md', 'returns.xlsx'].map(async (name) => ({
          name,
          bytes: await readFile(new URL('../examples/implementation/' + name, import.meta.url)),
        })),
      )
    : (x.files ?? []).map((f) => ({ name: f.name, bytes: Buffer.from(f.data, 'base64') }))
  ensure(
    new Set(files.map((f) => f.name)).size === files.length &&
      files.every((f) => f.bytes.length > 0) &&
      files.reduce((n, f) => n + f.bytes.length, 0) <= 8 * 1024 * 1024,
    '请检查空文件、同名文件或总大小（最多 8 MB）',
    400,
  )
  const data = sourceData.parse(
    files.length ? await parseFiles(files, false, 'implementation', orchestrate) : { tables: [], clauses: [] },
  )
  const catalog = await inspectCatalog(db, s, c, scope, reader)
  const { tables, samples } = discoverTables(data, scope.catalog.model, catalog)
  const id = randomUUID()
  const snapshot = {
    id,
    limit: x.limit,
    files: files.map((f) => ({ name: f.name, digest: createHash('sha256').update(f.bytes).digest('hex') })),
    clauses: data.clauses,
    ...(data.extraction ? { extraction: data.extraction } : {}),
    tables,
    ...catalog,
  }
  assertSafe(snapshot)
  await db.begin(async (tx) => {
    await lock(tx, s)
    await tx`insert into implementation_inputs(space,id,author,snapshot,samples) values(${s},${id},${a.actor.id},${tx.json(snapshot)},${tx.json(samples)})`
    await audit(tx, s, a.actor.id, '读取实施资料', id, {
      files: files.length,
      nodes: catalog.flow?.steps.length ?? 0,
      feeds: catalog.feeds.length,
      rows: samples.length,
    })
  })
  return snapshot
}
export type Discovery = Awaited<ReturnType<typeof discover>>
export async function implementation(
  db: DB,
  s: string,
  id: string,
  author: string,
  c: Connection | null,
  scope: Scope,
  reader?: FlowReader,
) {
  const [row] =
    await db`select snapshot,samples from implementation_inputs where space=${s} and id=${id} and author=${author}`
  ensure(row, '找不到本人在本组织读取的实施资料', 404)
  const snapshot = row.snapshot as Discovery
  const fresh = await inspectCatalog(db, s, c, scope, reader)
  ensure(fresh.stamp === snapshot.stamp, '来源、授权、流程或本体版本已变化，请重新读取资料')
  return { snapshot, samples: row.samples as LocalSample[] }
}
export function modelInput(x: Discovery) {
  return {
    制度: x.clauses.map((v) => [v.file + 1, v.at, v.text]),
    工作表: x.tables.map((t) => [t.name, t.columns.map((c) => [c.name, c.key || c.inferred || c.kind])]),
    流程: x.flow?.steps.map((t) => [t.code, t.name, t.role, t.supported, t.fields]),
    验真: [
      ...new Map(
        x.feeds.map((f) => {
          const projection = [f.node, f.kind, f.linked, f.columns.map((c) => [c.from, c.target || c.column])]
          return [fingerprint(projection), projection]
        }),
      ).values(),
    ],
  }
}
export function grounded(x: Discovery, v: Intent) {
  for (const t of v.routes) {
    const node = x.flow?.steps.find((n) => n.code === t.node)
    ensure(node?.supported, '提案引用的节点不在当前智脉定义中', 422)
    const candidates = x.feeds.filter(
      (f) => f.node === t.node && (t.source === 'existing' || f.kind === t.source),
    )
    ensure(
      candidates.length === 1 || candidates.filter((f) => f.linked).length === 1,
      '当前节点缺少唯一可用的授权连接 ' + t.node,
      422,
    )
  }
  // A spreadsheet cap with explicit units must survive model interpretation exactly.
  const scene: Record<string, string> = { 退货物流: 'O04', 退款到账: 'O09', 成本分摊: 'R12' }
  const source: Record<string, string> = { api: 'api', postgresql: 'postgres', 飞书多维表格: 'feishu' }
  const reviewer: Record<string, string> = { 售后: 'care', 运营: 'ops', 财务: 'finance', 物流: 'logistics' }
  const targets: Record<string, string> = { 退款冲减: 'R02', 商品毛利: 'R10', 经营贡献: 'R12' }
  for (const clause of x.clauses.filter((c) => /^(实施规则|业务规则|rules) · /.test(c.at))) {
    const fields = Object.fromEntries(clause.text.split('，').map((pair) => pair.split('=')))
    const node = fields['触发节点'] || scene[fields['业务场景']]
    if (!node) continue
    const route = v.routes.find((r) => r.node === node)
    const check = '请核对文件 ' + (clause.file + 1) + ' 的 ' + clause.at
    ensure(route, check + '，提案缺少对应的场景配置', 422)
    const kind = source[normalize(fields['验真来源'] || '')]
    if (kind)
      ensure(
        route.source === kind ||
          (route.source === 'existing' &&
            x.feeds.some(
              (f) =>
                f.node === route.node &&
                f.kind === kind &&
                (f.linked || x.feeds.filter((t) => t.node === route.node).length === 1),
            )),
        check + '，验真来源不一致',
        422,
      )
    const post = reviewer[fields['审核岗位']]
    if (post) ensure(route.reviewer === post, check + '，审核岗位不一致', 422)
    if (fields['重算范围']) {
      const wanted = fields['重算范围'].split(/[、/,+]/).map((k: string) => targets[k.trim()])
      if (wanted.every(Boolean))
        ensure([...route.targets].sort().join() === wanted.sort().join(), check + '，重算范围不一致', 422)
    }
  }
  const limits = x.clauses.flatMap((c) =>
    [...c.text.matchAll(/未分摊上限（元）=(\d+(?:\.\d{1,2})?)(?=，|$)/g)].map((m) =>
      Math.round(Number(m[1]) * 100),
    ),
  )
  if (limits.length)
    ensure(
      limits.every((n) => v.routes.find((t) => t.node === 'R12')?.thresholdFen === n),
      '方案与实施规则表中的未分摊上限不一致，请修正资料或重新生成',
      422,
    )
}

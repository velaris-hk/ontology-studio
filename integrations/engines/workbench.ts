import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import type { Foundry } from './foundry.ts'
import { listed, phaseOf, read, sameIds } from './lifecycle.ts'
import { digest } from './snapshot.ts'

export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const item = z.object({ id, name: z.string() })
const source = z.object({
  id,
  name: z.string(),
  kind: z.string(),
  tables: z.array(z.object({ name: z.string(), syncId: z.string().optional() })).default([]),
})
export async function sources(h: Foundry) {
  const [docs, db] = await Promise.all([h.call('/document-sets'), h.call('/connectors')])
  const { sets } = z.object({ sets: z.array(item.extend({ documents: z.number() })) }).parse(docs)
  const { connectors } = z.object({ connectors: z.array(source) }).parse(db)
  return {
    sets: sets.filter((s) => s.documents > 0),
    connectors: connectors
      .filter((c) => c.tables.length && c.tables.every((t) => !!t.syncId) && c.kind !== 'api')
      .map((c) => ({
        id: c.id,
        name: c.name,
        tables: c.tables.map((t) => t.name).sort(),
        stamp: digest(JSON.stringify(c.tables.map((t) => [t.name, t.syncId]).sort())),
      })),
  }
}
export type Catalog = Awaited<ReturnType<typeof sources>>
export type Scope = {
  sets: string[]
  connectors: string[]
  tables: string[]
  stamp: string
  labels: string[]
  snapshots?: { id: string; stamp: string }[]
}
const pair = (connector: string, table: string) => JSON.stringify([connector, table])
export function selectSources(c: Catalog, sets: string[], connectors: string[]): Scope {
  ensure(
    new Set(sets).size === sets.length && new Set(connectors).size === connectors.length,
    '不能重复选择来源',
  )
  ensure(connectors.length || sets.length >= 2, '请至少选择两个不同的文档集，或一个已同步的表连接器')
  const docs = sets.map((k) => c.sets.find((t) => t.id === k))
  const db = connectors.map((k) => c.connectors.find((t) => t.id === k))
  ensure([...docs, ...db].every(Boolean), '来源未授权或尚未就绪', 403)
  return {
    sets,
    connectors,
    tables: db.flatMap((t) => t!.tables.map((name) => pair(t!.id, name))).sort(),
    snapshots: db.map((c) => ({ id: c!.id, stamp: c!.stamp })),
    labels: [...docs, ...db].map((t) => t!.name),
    stamp: digest(JSON.stringify([docs, db])),
  }
}
export async function manifest(h: Foundry, scope: Scope) {
  // Freeze the document IDs as well as each connector's synced table inventory.
  const docs = []
  for (const set of scope.sets) {
    const page = z
      .object({
        documents: z.array(
          z.object({
            id,
            setId: id,
            status: z.string(),
            sha256: z.string(),
            read: z.object({ state: z.string() }).nullish(),
          }),
        ),
        nextPageToken: z.string().optional(),
      })
      .parse(await h.call('/documents?setId=' + set))
    ensure(!page.nextPageToken && page.documents.length > 0, '文档集为空或过大，请拆分后重试')
    for (const d of page.documents) {
      ensure(d.setId === set && d.read?.state.endsWith('_READY'), '资料仍在读取或解析失败，请核对后刷新')
      docs.push([set, d.id, d.sha256].join('/'))
    }
  }
  return digest(JSON.stringify([scope.stamp, docs.sort()]))
}
export function generationInput(goal: string, scope: Scope) {
  return {
    goal,
    documentSetIds: scope.sets,
    loadWhenReady: false,
    ...(scope.connectors.length ? { connectorIds: scope.connectors } : { noConnectors: true }),
  }
}
const model = listed.extend({
  resultVersionId: z
    .string()
    .nullish()
    .transform((v) => v || undefined),
  workspaceId: id,
  ontologyId: id,
  loadWhenReady: z.boolean(),
  tables: z.array(z.object({ connectorId: id, table: z.string() })),
  progress: z.object({ steps: z.number(), phase: z.string() }).nullish(),
})
export type Generation = z.infer<typeof model>
export function matches(h: Foundry, g: Generation, scope: Scope, goalHash: string, parent?: string) {
  return (
    g.workspaceId === h.workspaceId &&
    g.ontologyId === h.ontologyId &&
    !g.loadWhenReady &&
    (parent ? g.revision?.parentVersionId === parent : !g.revision && digest(g.goal) === goalHash) &&
    sameIds(g.documentSetIds, scope.sets) &&
    sameIds(
      g.tables.map((t) => pair(t.connectorId, t.table)),
      scope.tables,
    )
  )
}
export async function generations(h: Foundry) {
  return z.object({ generations: z.array(model) }).parse(await h.graph('/generations?limit=100')).generations
}
export async function generation(h: Foundry, key: string) {
  const g = z.object({ generation: model }).parse(await h.graph('/generations/' + id.parse(key))).generation
  ensure(g.id === key && g.workspaceId === h.workspaceId && g.ontologyId === h.ontologyId, '生成任务归属已变化')
  return g
}
export function summary(g: Generation) {
  return {
    id: g.id,
    goal: g.goal,
    phase: phaseOf(g.status),
    round: g.questionRound,
    version: g.resultVersionId,
    steps: g.progress?.steps,
    questions: g.questions
      .filter((q) => !!q.id)
      .map((q) => ({ id: q.id!, text: q.text, options: q.options.map((o) => o.label) })),
  }
}

const remoteLoad = z.object({
  id,
  versionId: id,
  status: z.string(),
  current: z.boolean(),
  origin: z.string(),
  unread: z.unknown().nullish(),
  appliedAt: z.string().nullish(),
  sources: z.array(z.object({ connectorId: id, table: z.string(), syncId: z.string().nullish() })).default([]),
  documentSets: z.array(z.object({ setId: id, read: z.number(), failed: z.number() })).default([]),
})
export async function load(h: Foundry, key: string, version: string) {
  const found = z.object({ load: remoteLoad }).parse(await h.graph('/loads/' + id.parse(key))).load
  ensure(found.id === key && found.versionId === version, '装载引用与审核版本不一致')
  return found
}
export async function head(h: Foundry) {
  const { ontology: o } = z
    .object({
      ontology: z.object({
        id,
        currentVersionId: z.string().nullish(),
        currentLoad: z.object({ id }).nullish(),
      }),
    })
    .parse(await h.graph(''))
  ensure(o.id === h.ontologyId, '绑定本体已变化')
  return { version: o.currentVersionId ?? '', load: o.currentLoad?.id || '' }
}
export async function definition(h: Foundry, key: string, generationId: string) {
  const { version: v } = z
    .object({
      version: z.object({
        id,
        workspaceId: id,
        ontologyId: id,
        generationId: id,
        definition: z.object({ ontology_toml: z.string().min(1) }).passthrough(),
      }),
    })
    .parse(await h.graph('/versions/' + id.parse(key)))
  ensure(
    v.id === key &&
      v.generationId === generationId &&
      v.workspaceId === h.workspaceId &&
      v.ontologyId === h.ontologyId,
    '草稿归属变化',
  )
  const toml = v.definition.ontology_toml
  const names = (prefix: string) =>
    Array.from(toml.matchAll(/^\s*\[(types|links)\.([^\]]+)\]/gm))
      .filter((m) => m[1] === prefix)
      .map((m) => m[2].replace(/^["']|["']$/g, ''))
  return { types: names('types'), links: names('links'), toml, hash: digest(JSON.stringify(v.definition)) }
}
export async function validateGraph(h: Foundry, key: string, version: string, types: string[], scope: Scope) {
  const l = await load(h, key, version)
  ensure(
    sameIds(
      l.sources.map((t) => pair(t.connectorId, t.table)),
      scope.tables,
    ),
    '装载来源不一致',
  )
  for (const c of scope.snapshots ?? []) {
    const sync = l.sources
      .filter((t) => t.connectorId === c.id)
      .map((t) => [t.table, t.syncId])
      .sort()
    ensure(c.stamp === digest(JSON.stringify(sync)), '装载批次与所选连接器不一致')
  }
  ensure(l.status === 'ready' && !l.unread && !l.documentSets.some((s) => s.failed), '装载未就绪或存在未读资料')
  ensure(types.length, '本体中未找到可验证的对象')
  const counts: { name: string; count: number }[] = []
  for (let i = 0; i < types.length; i += 8) {
    const batch = types.slice(i, i + 8)
    const results = await read(
      h,
      key,
      batch.map((type) => ({ query: { start: { type }, return: { count: {} } } })),
    )
    results.forEach((v, j) =>
      counts.push({
        name: batch[j],
        count: z.object({ result: z.object({ count: z.number() }) }).parse(v).result.count,
      }),
    )
  }
  const [page] = await read(h, key, [{ violations: { limit: 20 } }])
  ensure(
    z.object({ records: z.array(z.unknown()) }).parse(page).records.length === 0,
    '图谱存在规则冲突，请修订后重新验证',
  )
  ensure(
    counts.some((t) => t.count > 0),
    '图谱没有可核对的对象',
  )
  const cards = z
    .object({ indexing: z.boolean(), cards: z.array(z.unknown()), nextPageToken: z.string().optional() })
    .parse(await h.graph('/review-cards?loadId=' + key))
  ensure(
    !cards.indexing && !cards.cards.length && !cards.nextPageToken,
    '审核索引未完成或存在待处理实体，请核对当前装载的审核卡片',
  )
  return {
    counts,
    hash: digest(JSON.stringify([key, version, l.sources, l.appliedAt, l.documentSets, counts])),
  }
}

const nameCard = z.object({
  docId: z.string(),
  name: z.object({ reviewKey: z.string().min(1).max(256), type: z.string(), normName: z.string() }).nullish(),
})
export async function names(h: Foundry, current: string) {
  if (!current) return []
  const { cards, loadId } = z
    .object({ loadId: id, cards: z.array(nameCard) })
    .parse(await h.graph('/review-cards?loadId=' + id.parse(current) + '&kind=FOUNDRY_REVIEW_CARD_KIND_NAME'))
  ensure(loadId === current, '人名审核装载已更新')
  return cards.flatMap((c) => (c.name ? [{ ...c.name, docId: c.docId }] : []))
}
export type Resolution = { reviewKey: string; load: string; choice: string; decision?: string }
export async function confirmedName(h: Foundry, r: Resolution) {
  const key = id.parse(r.decision)
  const { decisions } = z
    .object({ decisions: z.array(z.object({ id, kind: z.string(), entityKey: z.string().nullish() })) })
    .parse(await h.graph('/review-decisions?ids=' + key))
  ensure(
    decisions.some((d) => d.id === key && d.kind === 'resolve' && (d.entityKey || '') === r.choice),
    '未读回相同的人名决定，请重新核对',
  )
}

import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import { csv, projectionFields, type Projection } from './plan.ts'
import type { Foundry } from './foundry.ts'
import { read } from './lifecycle.ts'
import { digest } from './snapshot.ts'

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const generation = z.object({
  id,
  status: z.string(),
  documentSetIds: z.array(id),
  goal: z.string(),
  resultVersionId: z.string().optional(),
  progress: z.object({ steps: z.number() }).nullish(),
  questionRound: z.number().optional(),
})
const load = z.object({ id, status: z.string(), versionId: id, current: z.boolean() })
type Target = Awaited<ReturnType<Foundry['sandbox']>>
export type Graph = {
  ontology: string
  set: string
  document: string
  generation?: string
  step?: number
  version?: string
  load?: string
}

export async function prepareGraph(h: Foundry, p: Projection, names: string[]): Promise<Graph> {
  const key = p.key.slice(0, 20)
  const target = await h.sandbox(key)
  const { set, docs } = await h.uploadSet('Studio ' + key, [['bindings.csv', 'text/csv', csv(p, names)]])
  return { ontology: target.ontologyId, set, document: docs[0] }
}
function goal(p: Projection) {
  return (
    'Build exactly two entity types Binding and Subject from bindings.csv. Each row is one Binding keyed by binding_key, with entry and policy verbatim as string properties. Each Binding belongs to exactly one Subject keyed by subject_key via the outgoing link of_subject from Binding to Subject. Use the exact case and spelling of these type, property and link names. All properties are strings. Use binding_key as row key. Preserve every row and never split policy. No extra sources, no questions, no inferred rules. Expect ' +
    p.rows.length +
    ' bindings, ' +
    new Set(p.rows.map((r) => r.subject_key)).size +
    ' subjects and ' +
    p.rows.length +
    ' links. Isolated Studio proposal ' +
    p.key.slice(0, 20)
  )
}
async function documents(h: Foundry, p: Projection, ref: Graph) {
  const { document: d } = z
    .object({
      document: z.object({
        id,
        setId: id,
        sha256: z.string(),
        read: z.object({ state: z.string(), rows: z.string().optional() }).nullish(),
      }),
    })
    .parse(await h.call('/documents/' + id.parse(ref.document)))
  ensure(
    d.id === ref.document && d.setId === ref.set && d.sha256 === digest(csv(p, projectionFields)),
    'Helix 资料归属或内容已改变',
  )
  ensure(!d.read?.state.endsWith('FAILED'), 'Helix 未能读取当前模型')
  if (d.read?.state !== 'FOUNDRY_FILE_READ_STATE_READY') return false
  ensure(Number(d.read.rows) === p.rows.length, 'Helix 模型行数不一致')
  return true
}
async function current(target: Target, p: Projection, ref: Graph) {
  const { generation: g } = z
    .object({ generation })
    .parse(await target.graph('/generations/' + id.parse(ref.generation)))
  ensure(
    g.id === ref.generation &&
      g.documentSetIds.length === 1 &&
      g.documentSetIds[0] === ref.set &&
      g.goal === goal(p),
    'Helix 生成任务已改变',
  )
  return g
}
async function loads(target: Target) {
  return z.object({ loads: z.array(load) }).parse(await target.graph('/loads')).loads
}
export async function advanceGraph(h: Foundry, p: Projection, ref: Graph): Promise<Graph> {
  const target = await h.sandbox(p.key.slice(0, 20), ref.ontology)
  if (!ref.generation) {
    if (!(await documents(h, p, ref))) return ref
    const { generations } = z
      .object({ generations: z.array(generation) })
      .parse(await target.graph('/generations'))
    const old = generations.find(
      (t) => t.goal === goal(p) && t.documentSetIds[0] === ref.set && !/(FAILED|CANCELLED)$/.test(t.status),
    )
    const next =
      old ??
      z
        .object({ generation: z.object({ id }) })
        .parse(
          await target.graph(':generate', {
            goal: goal(p),
            documentSetIds: [ref.set],
            noConnectors: true,
            loadWhenReady: true,
          }),
        ).generation
    return { ...ref, generation: next.id }
  }
  const g = await current(target, p, ref)
  const phase = g.status.replace('ONTOLOGY_GENERATION_STATUS_', '')
  if (phase === 'NEEDS_INPUT') {
    // The graph only describes a fixed schema. No business defaults or policy decisions.
    ensure(g.questionRound && g.questionRound <= 3, '图谱映射无法确定，请补充字段定义后重新生成')
    await target.graph('/generations/' + g.id + ':answer', { round: g.questionRound, useDefaults: true })
    return ref
  }
  ensure(['QUEUED', 'RUNNING', 'SUCCEEDED'].includes(phase), 'Helix 生成中断，请重试')
  const step = g.progress?.steps
  if (phase !== 'SUCCEEDED') return { ...ref, step }
  const version = id.parse(g.resultVersionId)
  const latest = (await loads(target)).find((t) => t.versionId === version)
  ensure(latest && !['failed', 'cancelled'].includes(latest.status), 'Helix 未能装载方案图谱，请重新生成')
  if (latest.status !== 'ready') return { ...ref, step, version }
  ensure(latest.current, '方案图谱版本已切换')
  return { ...ref, step, version, load: latest.id }
}
const edge = z.object({
  fact: z.object({
    link: z.literal('of_subject'),
    subject: z.object({ type: z.literal('Binding'), id }),
    object: z.object({ type: z.literal('Subject'), id }),
  }),
})
const rows = z.object({
  result: z.object({
    total: z.number(),
    rows: z.array(z.object({ cells: z.array(z.string()), edges: z.tuple([edge]) })),
  }),
})
const counter = (type: string) => ({ query: { start: { type }, return: { count: {} } } })
const count = z.object({ result: z.object({ count: z.number() }) })
const evidence = z.object({ items: z.array(z.object({ source: z.string(), row_key: z.string() })) })
export async function verifyGraph(h: Foundry, p: Projection, ref: Graph) {
  const target = await h.sandbox(p.key.slice(0, 20), ref.ontology)
  const load = id.parse(ref.load)
  ensure(
    (await documents(h, p, ref)) &&
      (await current(target, p, ref)).resultVersionId === ref.version &&
      (await loads(target)).some(
        (t) => t.id === load && t.current && t.status === 'ready' && t.versionId === ref.version,
      ),
    '当前图谱或资料版本不一致',
  )
  const [bindings, objects, violations] = await read(target, load, [
    counter('Binding'),
    counter('Subject'),
    { violations: { limit: 1 } },
  ])
  const subjects = new Set(p.rows.map((r) => r.subject_key)).size
  ensure(
    count.parse(bindings).result.count === p.rows.length &&
      count.parse(objects).result.count === subjects &&
      z.object({ records: z.array(z.unknown()) }).parse(violations).records.length === 0,
    '图谱数量不符或存在规则冲突',
  )
  const entries = Array.from(new Set(p.rows.map((r) => r.entry)))
  for (const entry of entries) {
    const expected = p.rows.filter((r) => r.entry === entry)
    const mcp = entry === 'agent'
    const [data] = await read(
      target,
      load,
      [
        {
          query: {
            start: { type: 'Binding', where: [{ prop: 'entry', op: '=', value: entry }] },
            steps: [{ via: 'of_subject', dir: 'out', to: 'Subject' }],
            return: {
              rows: {
                columns: projectionFields.map((prop) => ({ at: Number(prop === 'subject_key'), prop })),
                limit: expected.length,
              },
            },
          },
        },
      ],
      undefined,
      mcp,
    )
    const result = rows.parse(data).result
    ensure(
      result.total === expected.length &&
        result.rows.length === expected.length &&
        new Set(result.rows.map((r) => r.cells[0])).size === expected.length,
      '图谱出现重复或缺失的入口绑定',
    )
    for (const r of result.rows) {
      const original = expected.find((t) => t.binding_key === r.cells[0])
      ensure(
        original && JSON.stringify(r.cells) === JSON.stringify(Object.values(original)),
        '图谱关系或规则与模拟结果不符',
      )
    }
    for (let i = 0; i < result.rows.length; i += 8) {
      const chunk = result.rows.slice(i, i + 8)
      const proof = await read(
        target,
        load,
        chunk.map((r) => ({ evidence: { fact: r.edges[0].fact, limit: 1 } })),
        undefined,
        mcp,
      )
      ensure(
        proof.every((d, j) =>
          evidence.parse(d).items.some((t) => t.source === ref.document && t.row_key === chunk[j].cells[0]),
        ),
        '图谱关系无法追溯到本次提交',
      )
    }
  }
  return { entries, subjects, links: p.rows.length }
}

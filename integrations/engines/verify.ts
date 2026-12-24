import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import type { Foundry, Files } from './foundry.ts'
import { exercises } from './feed.ts'
import { read, query } from './lifecycle.ts'
import { digest, type Snapshot } from './snapshot.ts'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const workflow = z.object({ workflow: z.object({ id }) })
const run = z.object({ run: z.object({ id, status: z.string() }) })
const entity = z.object({ type: z.string(), id: z.string() })
const row = z.object({
  cells: z.array(z.union([z.string(), z.number()])),
  edges: z.tuple([
    z.object({ fact: z.object({ link: z.literal('of_scenario'), subject: entity, object: entity }) }),
  ]),
})
const result = z.object({
  kind: z.literal('query'),
  result: z.object({ kind: z.literal('rows'), rows: z.array(row), total: z.number() }),
})
const evidence = z.object({
  kind: z.literal('evidence'),
  items: z.array(z.object({ source: z.string(), row_key: z.string(), kind: z.literal('row') })),
})
const count = z.object({ result: z.object({ kind: z.literal('count'), count: z.number() }) })
const counter = (type: string) => ({ query: { start: { type }, return: { count: {} } } })

export function reconcile(snap: Snapshot, entry: string, data: unknown) {
  const expected = exercises(snap).filter((r) => r.entry === entry)
  const { rows, total } = result.parse(data).result
  ensure(
    total === expected.length && rows.length === total && new Set(rows.map((r) => r.cells[0])).size === total,
    '图谱行数不一致或出现重复记录',
  )
  for (const { cells, edges } of rows) {
    const original = expected.find((r) => r.exercise === cells[0])
    ensure(
      original &&
        edges[0].fact.subject.type === 'Review' &&
        edges[0].fact.object.type === 'Scenario' &&
        JSON.stringify(cells) === JSON.stringify([...Object.values(original), original.contribution_fen]),
      '图谱关系、签收字段或经营贡献重算不一致',
    )
  }
  return rows
}
export async function verify(h: Foundry, files: Files, snap: Snapshot, load: string) {
  const [reviews, scenarios, violations] = await read(h, load, [
    counter('Review'),
    counter('Scenario'),
    { violations: { limit: 1 } },
  ])
  ensure(
    count.parse(reviews).result.count === snap.rows.length && count.parse(scenarios).result.count === 4,
    '独立演练库对象数量不符',
  )
  ensure(
    z.object({ records: z.array(z.unknown()) }).parse(violations).records.length === 0,
    '存在未处理的规则冲突',
  )
  const trace: { entry: string; flow: string; run: string }[] = []
  let total = 0
  for (const entry of ['native', 'agent']) {
    const flow = workflow.parse(
      await h.graph('/workflows', {
        name: 'Velaris · ' + entry,
        description: 'Reconcile synthetic approved reviews for ' + entry + '.',
        clientToken: 'studio-flow-' + entry,
      }),
    ).workflow
    const path = '/workflows/' + flow.id + '/runs'
    const input = snap.tag + ' ' + entry
    const record = run.parse(
      await h.graph(path, {
        input,
        clientToken: (entry === 'agent' ? 'studio-mcp-' : 'studio-flow-') + entry + '-' + load,
      }),
    ).run
    const track = record.status === 'open' ? record.id : undefined
    const [data] = await read(h, load, [{ query: query(entry) }], track, entry === 'agent')
    const rows = reconcile(snap, entry, data)
    const proofs = await read(
      h,
      load,
      rows.flatMap((r) => [
        { evidence: { entity: r.edges[0].fact.subject, prop: 'contribution_fen', limit: 1 } },
        { evidence: { fact: r.edges[0].fact, limit: 1 } },
      ]),
      track,
      entry === 'agent',
    )
    for (const [i, proof] of proofs.entries()) {
      ensure(
        evidence
          .parse(proof)
          .items.some((t) => t.source === files.docs[0] && t.row_key === rows[Math.floor(i / 2)].cells[0]),
        '图谱回溯到的来源与本批演练不符',
      )
    }
    if (track)
      await h.graph(path + '/' + record.id + ':finish', {
        input,
        output: rows.length + ' records matched including source and contribution.',
      })
    const receipt = run.parse(await h.graph(path + '/' + record.id)).run
    ensure(receipt.status === 'finished', 'Foundry 工作流尚未完成')
    trace.push({ entry, flow: flow.id, run: record.id })
    total += rows.length
  }
  return { load, rows: total, links: total, violations: 0, workflows: trace.length, trace }
}
export async function ask(h: Foundry, load: string, text?: string) {
  const question =
    text ||
    'For this synthetic Haohu exercise, how many distinct Review records are there, broken down by entry? What is contribution_fen for a single review? Use a graph query, give counts and amounts in fen. Do not sum the two entries.'
  const record = z.object({ question: z.object({ id }) }).parse(
    await h.graph('/questions', {
      loadId: load,
      question,
      clientToken: text ? 'studio-' + digest(load + ' ' + text).slice(0, 36) : 'studio-count-' + load,
    }),
  )
  return { load, id: record.question.id }
}
export async function answer(h: Foundry, ref: { load: string; id: string }) {
  const { question } = z
    .object({
      question: z.object({
        loadId: id,
        threadId: id,
        question: z.string(),
        status: z.string(),
        resultJson: z.string(),
      }),
    })
    .parse(await h.graph('/questions/' + id.parse(ref.id)))
  ensure(question.loadId === ref.load, '问答引用的图谱版本已变化')
  if (question.status !== 'answered') return { status: question.status }
  const result = z
    .object({
      answer: z.object({ blocks: z.array(z.object({ para: z.string().optional() })) }),
      queries: z.array(z.unknown()),
      citations: z.array(z.unknown()),
    })
    .parse(JSON.parse(question.resultJson))
  return {
    status: question.status,
    thread: question.threadId,
    text: result.answer.blocks
      .map((t) => t.para)
      .filter(Boolean)
      .join(' ')
      .slice(0, 750),
    queries: result.queries.length,
    citations: result.citations.length,
  }
}
export async function assets(h: Foundry, load: string, connector: string) {
  const spec = {
    v: 1,
    nodes: [
      { id: 'start', kind: 'trigger', config: { kind: 'manual' }, position: { x: 0, y: 0 } },
      {
        id: 'sync',
        kind: 'action',
        config: { operation: 'sync_connector', connector_id: connector },
        position: { x: 0, y: 160 },
      },
    ],
    edges: [{ from: 'start', to: 'sync' }],
  }
  const automation = z.object({ automation: z.object({ id }) }).parse(
    await h.call('/automations', {
      name: 'Velaris · Haohu sync',
      description: 'Manually refresh the read-only projection of signed exercises.',
      specJson: JSON.stringify(spec),
      clientToken: 'studio-haohu-sync-' + connector,
    }),
  ).automation.id
  const tiles = ['native', 'agent'].map((entry) => ({
    id: entry,
    title: 'Reviews · ' + entry,
    ontology_id: h.ontologyId,
    load: { kind: 'current' },
    query: {
      start: { type: 'Review', where: [{ prop: 'entry', op: '=', value: entry }] },
      return: { count: {} },
    },
    visual: { kind: 'bar' },
  }))
  const dashboard = z.object({ dashboard: z.object({ id }) }).parse(
    await h.call('/dashboards', {
      name: 'Velaris · Haohu reviews',
      description: 'Signed synthetic cases by Zhimai entry.',
      specJson: JSON.stringify({ v: 1, tiles, layout: { rows: [['native', 'agent']] } }),
      clientToken: 'studio-board-' + h.ontologyId,
    }),
  ).dashboard.id
  return { load, dashboard, automation }
}

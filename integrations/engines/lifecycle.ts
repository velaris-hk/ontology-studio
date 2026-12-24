import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import type { Files, Foundry } from './foundry.ts'
import { fields, type Snapshot } from './snapshot.ts'

export const objective =
  'Model this Haohu synthetic refund exercise from reviews.csv. Each row is a separate Review keyed by exercise. Preserve all columns with the exact source field names as properties, amounts as integers. Link each Review to its Scenario keyed by scenario. There must be 8 reviews, 4 scenarios and 8 links. The entry is either native or agent. Keep approved_steps as one string. Enforce the operating contribution rule gross_fen - variable_fen = contribution_fen if supported. Do not aggregate paired entries. Use only the CSV as the data, guide.md is context. No additional sources or questions are needed.'
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const draft = z.object({
  id,
  revision: z.unknown(),
  status: z.string(),
  goal: z.string(),
  resultVersionId: z.string().optional(),
  documentSetIds: z.array(id),
  questions: z.array(z.object({ header: z.string(), text: z.string() })).default([]),
  progress: z.object({ steps: z.number(), phase: z.string() }).nullish(),
})
const load = z.object({
  id,
  status: z.string(),
  versionId: id,
  current: z.boolean(),
  documentSets: z
    .array(z.object({ setId: id, read: z.number(), failed: z.number(), unresolved: z.string() }))
    .default([]),
})
export async function lifecycle(h: Foundry, files: Files, s: Snapshot) {
  const { generations } = z.object({ generations: z.array(draft) }).parse(await h.graph('/generations'))
  const goal = objective + ' ' + s.tag
  const generation = generations.find(
    (g) => !g.revision && g.goal === goal && g.documentSetIds.length === 1 && g.documentSetIds[0] === files.set,
  )
  const fresh =
    generation &&
    z.object({ generation: draft }).parse(await h.graph('/generations/' + generation.id)).generation
  const version = fresh?.resultVersionId ? id.parse(fresh.resultVersionId) : undefined
  const all = version ? z.object({ loads: z.array(load) }).parse(await h.graph('/loads')).loads : []
  const latest = all.find((l) => l.versionId === version)
  const compare = all.find((l) => l.id !== latest?.id && l.status === 'ready')
  return {
    generation: fresh?.id,
    phase: fresh?.status.replace('ONTOLOGY_GENERATION_STATUS_', ''),
    step: fresh?.progress?.steps,
    questions: fresh?.questions.map((q) => q.text.slice(0, 350)),
    version,
    latest,
    compare: compare?.id,
  }
}
export async function generate(h: Foundry, files: Files, s: Snapshot) {
  ensure(await h.ready(files, s), '请等待文件解析完成')
  const before = await lifecycle(h, files, s)
  if (before.generation && !['FAILED', 'CANCELLED'].includes(before.phase ?? '')) return before.generation
  const response = await h.graph(':generate', {
    goal: objective + ' ' + s.tag,
    documentSetIds: [files.set],
    noConnectors: true,
    loadWhenReady: false,
  })
  return z.object({ generation: z.object({ id }) }).parse(response).generation.id
}
export async function stage(h: Foundry, files: Files, s: Snapshot, versionId: string) {
  const state = await lifecycle(h, files, s)
  ensure(state.version === versionId && state.phase === 'SUCCEEDED', '生成版本已变化，请刷新')
  if (state.latest && !['failed', 'cancelled'].includes(state.latest.status)) return state.latest.id
  const { ontology } = z
    .object({ ontology: z.object({ currentVersionId: z.string().optional(), currentLoad: z.unknown() }) })
    .parse(await h.graph(''))
  // The first load requires a current version. This action is a separate, explicit confirmation.
  if (!ontology.currentVersionId) await h.graph(':set-current', { versionId, expectedCurrentVersionId: '' })
  ensure(
    !ontology.currentVersionId || ontology.currentVersionId === versionId || !!ontology.currentLoad,
    '请先在原生页面核对当前版本',
  )
  const response = await h.graph('/loads', {
    versionId,
    clientToken: 'studio-' + versionId + '-' + (state.latest?.id || 'first'),
    staged: !!ontology.currentLoad,
  })
  return z.object({ load: z.object({ id }) }).parse(response).load.id
}
const graphResult = z.object({ results: z.array(z.object({ ok: z.record(z.string(), z.unknown()) })) })
export async function read(
  h: Pick<Foundry, 'graph' | 'mcp'>,
  loadId: string,
  reads: object[],
  workflowRunId?: string,
  mcp = false,
) {
  if (mcp) return parseGraph(await h.mcp(loadId, reads, workflowRunId), reads.length)
  const { resultJson } = z.object({ resultJson: z.string() }).parse(
    await h.graph('/loads/' + id.parse(loadId) + ':read', {
      readsJson: JSON.stringify(reads),
      workflowRunId,
    }),
  )
  return parseGraph(JSON.parse(resultJson), reads.length)
}
function parseGraph(raw: unknown, length: number) {
  const parsed = graphResult.safeParse(raw)
  ensure(parsed.success && parsed.data.results.length === length, '图谱查询失败，请核对 Review 类型与字段映射')
  return parsed.data.results.map((r) => r.ok)
}
export const columns = Object.keys(fields)
export function query(entry: string) {
  return {
    start: { type: 'Review', where: [{ prop: 'entry', op: '=', value: entry }] },
    steps: [{ via: 'of_scenario', dir: 'out', to: 'Scenario' }],
    return: {
      rows: {
        columns: [
          ...columns.map((prop) => ({ at: Number(prop === 'scenario'), prop })),
          { at: 0, expr: { diff: ['gross_fen', 'variable_fen'] } },
        ],
        limit: 9,
      },
    },
  }
}

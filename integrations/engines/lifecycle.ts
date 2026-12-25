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
  questionRound: z.number().optional(),
  questions: z
    .array(
      z.object({
        id: z.string().optional(),
        header: z.string().default(''),
        text: z.string(),
        options: z.array(z.object({ label: z.string() })).default([]),
      }),
    )
    .default([]),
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
    round: fresh?.questionRound,
    asks: fresh
      ? fresh.questions.flatMap((q) =>
          q.id ? [{ id: q.id, text: q.text.slice(0, 350), options: q.options.map((o) => o.label) }] : [],
        )
      : [],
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
  ensure(parsed.success && parsed.data.results.length === length, '图谱查询失败，请核对对象类型与字段映射')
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

type GraphHost = Pick<Foundry, 'graph'>
type CallHost = Pick<Foundry, 'call'>
type Answer = { questionId: string; text?: string; options?: string[] }

/** 核对一轮追问是否已经写进生成任务。随后的读取用它决定要不要再次提交。 */
export function answerConfirmed(
  generation: {
    questionRound?: number
    questions: {
      id: string
      leftToAgent?: boolean
      answer?: { questionId: string; text?: string; options?: string[] } | null
    }[]
  },
  reply: { round: number; answers: Answer[] },
) {
  return (
    generation.questionRound === reply.round &&
    reply.answers.length > 0 &&
    reply.answers.every((sent) =>
      generation.questions.some((q) => {
        const got = q.answer
        return (
          q.id === sent.questionId &&
          !q.leftToAgent &&
          got?.questionId === sent.questionId &&
          (sent.text === undefined || got.text === sent.text) &&
          (sent.options === undefined || JSON.stringify(got.options ?? []) === JSON.stringify(sent.options))
        )
      }),
    )
  )
}

export const listed = z.object({
  tables:z.array(z.object({connectorId:id, table:z.string().min(1)})).optional(),
  id,
  status: z.string().default(''),
  goal: z.string().default(''),
  documentSetIds: z.array(z.string()).default([]),
  connectorIds: z.array(z.string()).default([]),
  resultVersionId: z.string().optional(),
  questionRound: z.number().optional(),
  questions: z
    .array(
      z.object({
        id: z.string().optional(),
        text: z.string().default(''),
        options: z.array(z.object({ label: z.string() })).default([]),
        leftToAgent: z.boolean().optional(),
        answer: z
          .object({
            questionId: z.string(),
            text: z.string().optional(),
            options: z.array(z.string()).optional(),
          })
          .nullish(),
      }),
    )
    .default([]),
  revision: z.object({ parentVersionId: z.string().optional() }).nullish(),
})
type Listed = z.infer<typeof listed>
const choice = z.union([
  z.strictObject({ entityKey: z.string().trim().min(1).max(256) }),
  z.strictObject({ notInData: z.literal(true) }),
])
export const ontologyEdit = z.union([
  z.strictObject({ put: z.strictObject({ itemId: z.string().trim().min(1).max(256), toml: z.string().min(1) }) }),
  z.strictObject({ remove: z.strictObject({ itemId: z.string().trim().min(1).max(256) }) }),
])

export function sameIds(left: string[], right: string[]) {
  if (left.length !== right.length) return false
  const [a, b] = [[...left].sort(), [...right].sort()]
  return a.every((item, index) => item === b[index])
}
export function phaseOf(status: string) {
  return status.replace('ONTOLOGY_GENERATION_STATUS_', '')
}
/** 进行中的生成占着本体名额。已成功、失败或取消的不占。 */
function openGeneration(status: string) {
  return ['QUEUED', 'RUNNING', 'NEEDS_INPUT'].includes(phaseOf(status))
}
function finished(status: string) {
  return status.endsWith('FAILED') || status.endsWith('CANCELLED')
}
async function generations(h: GraphHost) {
  return z.object({ generations: z.array(listed).default([]) }).parse(await h.graph('/generations')).generations
}
async function generationOf(h: GraphHost, generationId: string) {
  return z
    .object({ generation: listed })
    .parse(await h.graph('/generations/' + id.parse(generationId))).generation
}
function asksOf(g: Listed) {
  return g.questions.flatMap((q) =>
    q.id ? [{ id: q.id, text: q.text.slice(0, 350), options: q.options.map((o) => o.label) }] : [],
  )
}
function usedConnectors(g: Listed) {
  return g.tables ? [...new Set(g.tables.map(t=>t.connectorId))] : g.connectorIds
}
function sameSources(
  g: Listed,
  goal: string,
  sets: string[],
  connectors: string[],
) {
  return (
    !g.revision &&
    !finished(g.status) &&
    g.goal === goal &&
    sameIds(g.documentSetIds, sets) &&
    sameIds(usedConnectors(g),connectors)
  )
}

/**
 * 用多份文档或连接器显式生成。演练仍走 generate，这里拒绝单文件且无连接器的形状。
 * 同一目标与来源已有未结束任务就直接返回；另有进行中的任务则不提交。确认读取该生成。
 */
export async function generateSources(
  h: GraphHost,
  body:
    | { kind: 'documents'; goal: string; documentSetIds: string[] }
    | { kind: 'connectors'; goal: string; connectorIds: string[]; documentSetIds: string[] },
  prior?: { id: string; goal: string; documentSetIds: string[]; connectorIds: string[] },
) {
  const goal = z.string().trim().min(1).max(2000).parse(body.goal)
  const sets = body.documentSetIds.map((item) => id.parse(item))
  const connectors = body.kind === 'connectors' ? body.connectorIds.map((item) => id.parse(item)) : []
  ensure(new Set(sets).size===sets.length && new Set(connectors).size===connectors.length,'来源不能重复')
  ensure(body.kind === 'documents' ? sets.length >= 2 : connectors.length >= 1, '显式来源不能沿用单文件演练')
  if (
    prior &&
    prior.goal === goal &&
    sameIds(prior.documentSetIds, sets) &&
    sameIds(prior.connectorIds, connectors)
  ) {
    const saved = await generationOf(h, prior.id)
    const echoed =
      sameIds(usedConnectors(saved),connectors) || (!saved.tables && !saved.connectorIds.length)
    if (!finished(saved.status) && saved.goal === goal && sameIds(saved.documentSetIds, sets) && echoed)
      return saved.id
  }
  const rows = await generations(h)
  const found = rows.find((g) => sameSources(g, goal, sets, connectors))
  if (found) {
    const confirmed = await generationOf(h, found.id)
    ensure(sameSources(confirmed, goal, sets, connectors), '生成来源与请求不一致')
    return confirmed.id
  }
  ensure(!rows.some((g) => openGeneration(g.status)), '已有进行中的生成，请先完成或取消')
  const payload =
    body.kind === 'documents'
      ? { goal, documentSetIds: sets, noConnectors: true, loadWhenReady: false }
      : { goal, documentSetIds: sets, connectorIds: connectors, loadWhenReady: false }
  const created = z.object({ generation: z.object({ id }) }).parse(await h.graph(':generate', payload)).generation.id
  const confirmed = await generationOf(h, created)
  ensure(confirmed.goal === goal && sameIds(confirmed.documentSetIds, sets), '生成来源与请求不一致')
  if (confirmed.tables || confirmed.connectorIds.length) ensure(sameIds(usedConnectors(confirmed), connectors),'生成来源与请求不一致')
  return confirmed.id
}

/**
 * 回答一轮生成追问，不代填默认答案。读取已经落地就不再提交。
 * 提交后再次读取同一生成，用 answerConfirmed 确认。
 */
export async function answerGeneration(h: GraphHost, generationId: string, round: number, answers: Answer[]) {
  const reply = {
    round: z.number().int().positive().parse(round),
    answers: z
      .array(
        z.object({
          questionId: z.string().min(1),
          text: z.string().optional(),
          options: z.array(z.string()).optional(),
        }),
      )
      .min(1)
      .parse(answers),
  }
  const current = await generationOf(h, generationId)
  const asked = { ...current, questions: current.questions.flatMap((q) => (q.id ? [{ ...q, id: q.id }] : [])) }
  if (answerConfirmed(asked, reply)) return current.id
  await h.graph('/generations/' + current.id + ':answer', reply)
  const confirmed = await generationOf(h, generationId)
  const landed = { ...confirmed, questions: confirmed.questions.flatMap((q) => (q.id ? [{ ...q, id: q.id }] : [])) }
  ensure(answerConfirmed(landed, reply), '答复未在生成任务中读回')
  return confirmed.id
}

/** 取消排队、运行或等待回答的生成。已经取消则不再提交。确认读取的状态以 CANCELLED 结尾。 */
export async function cancelGeneration(h: GraphHost, generationId: string) {
  const current = await generationOf(h, generationId)
  if (current.status.endsWith('CANCELLED')) return current.id
  await h.graph('/generations/' + current.id + ':cancel', {})
  const confirmed = await generationOf(h, generationId)
  ensure(confirmed.status.endsWith('CANCELLED'), '取消尚未在生成任务中读回')
  return confirmed.id
}

/**
 * 按操作员给出的条目片段修订版本，只提交 edits。
 * 同一父版本已有进行中的修订就沿用，不再提交。确认读取的 revision.parentVersionId。
 */
export async function reviseVersion(h: GraphHost, versionId: string, edits: unknown) {
  const parent = id.parse(versionId)
  const body = z.array(ontologyEdit).min(1).max(40).parse(edits)
  const rows = await generations(h)
  const ours = rows.find((g) => openGeneration(g.status) && g.revision?.parentVersionId === parent)
  if (ours) {
    const confirmed = await generationOf(h, ours.id)
    ensure(confirmed.revision?.parentVersionId === parent, '修订父版本未读回')
    return confirmed.id
  }
  ensure(!rows.some((g) => openGeneration(g.status)), '已有进行中的生成，请先完成或取消')
  const created = z
    .object({ generation: z.object({ id }) })
    .parse(await h.graph('/versions/' + parent + ':revise', { edits: body })).generation.id
  const confirmed = await generationOf(h, created)
  ensure(confirmed.revision?.parentVersionId === parent, '修订父版本未读回')
  return confirmed.id
}

function named(definition: unknown) {
  const found = new Map<string, unknown>()
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    const record = node as Record<string, unknown>
    if (typeof record.name === 'string' && record.name) found.set(record.name, record)
    for (const value of Object.values(record)) walk(value)
  }
  walk(definition)
  return new Map([...found].map(([name, value]) => [name, JSON.stringify(value)]))
}

/** 对比两个版本的定义名称。只读取，不写入。返回新增、删除和内容变化的名称。 */
export async function compareVersions(h: GraphHost, left: string, right: string) {
  const load = async (versionId: string) =>
    z
      .object({ version: z.object({ id, definition: z.unknown().optional() }) })
      .parse(await h.graph('/versions/' + id.parse(versionId))).version
  const [a, b] = await Promise.all([load(left), load(right)])
  const from = named(a.definition)
  const to = named(b.definition)
  return {
    left: a.id,
    right: b.id,
    added: [...to.keys()].filter((name) => !from.has(name)).sort(),
    removed: [...from.keys()].filter((name) => !to.has(name)).sort(),
    changed: [...from.keys()].filter((name) => to.has(name) && from.get(name) !== to.get(name)).sort(),
  }
}

export type StoredJson = null | boolean | number | string | StoredJson[] | { [key: string]: StoredJson }

/** 读取装载上最多 20 条规则冲突。沿用图谱读取，不另写版本。结果来自 JSON，可放进回执。 */
export async function ruleBreaks(h: Pick<Foundry, 'graph' | 'mcp'>, loadId: string) {
  const [page] = await read(h, loadId, [{ violations: { limit: 20 } }])
  const records = z.object({ records: z.array(z.unknown()) }).parse(page).records
  return JSON.parse(JSON.stringify(records)) as StoredJson[]
}

const loadView = z.object({
  id,
  status: z.string(),
  current: z.boolean().optional(),
  enrichment: z.object({ status: z.string().optional() }).nullish(),
})
async function loadOf(h: GraphHost, loadId: string) {
  return z.object({ load: loadView }).parse(await h.graph('/loads/' + id.parse(loadId))).load
}

/** 取消非当前装载。已经在删除则不再提交。确认读取状态为 deleting。 */
export async function cancelLoad(h: GraphHost, loadId: string) {
  const current = await loadOf(h, loadId)
  ensure(current.current !== true, '当前装载不能取消')
  if (current.status === 'deleting') return current.id
  await h.graph('/loads/' + current.id + ':cancel', {})
  const confirmed = await loadOf(h, loadId)
  ensure(confirmed.status === 'deleting', '取消尚未在装载中读回')
  return confirmed.id
}

/** 把就绪或部分装载设为当前。已经是当前则不再提交，也不走演练装载。确认读取 current 为真。 */
export async function setLoadCurrent(h: GraphHost, loadId: string) {
  const current = await loadOf(h, loadId)
  ensure(current.status === 'ready' || current.status === 'partial', '仅就绪或部分装载可以设为当前')
  if (current.current === true) return current.id
  await h.graph('/loads/' + current.id + ':set-current', {})
  const confirmed = await loadOf(h, loadId)
  ensure(confirmed.current === true, '当前装载尚未读回')
  return confirmed.id
}

const enrichmentView = z.object({
  enabled: z.boolean().optional(),
  monthlyCreditCap: z.string().optional(),
})

/**
 * 开启人员充实。上限和告知版本由操作员提交。
 * 读取已是同一开关和上限就不再修改。修改后再次读取确认。
 */
export async function startEnrichment(
  h: CallHost,
  body: { monthlyCreditCap: string; noticeVersion: string },
) {
  const monthlyCreditCap = z.string().regex(/^\d{1,6}$/).parse(body.monthlyCreditCap)
  const noticeVersion = z.string().trim().min(1).max(32).parse(body.noticeVersion)
  const read = async () =>
    z.object({ enrichment: enrichmentView.optional() }).parse(await h.call('/enrichment')).enrichment
  const before = await read()
  if (before?.enabled === true && before.monthlyCreditCap === monthlyCreditCap)
    return { enabled: true, monthlyCreditCap }
  await h.call('/enrichment', { enabled: true, monthlyCreditCap, noticeVersion }, 'PATCH')
  const after = await read()
  ensure(after?.enabled === true && after.monthlyCreditCap === monthlyCreditCap, '人员充实设置尚未读回')
  return { enabled: true, monthlyCreditCap }
}

const enriching = new Set(['preparing', 'queued', 'running'])

/** 停止某次装载的人员查找。已经离开准备、排队和运行就不再提交。确认读取的状态不再处于这三态。 */
export async function stopEnrichment(h: GraphHost, loadId: string) {
  const current = await loadOf(h, loadId)
  if (!enriching.has(current.enrichment?.status ?? '')) return current.id
  await h.graph('/loads/' + current.id + ':stop-enrichment', {})
  const confirmed = await loadOf(h, loadId)
  ensure(!enriching.has(confirmed.enrichment?.status ?? ''), '充实停止尚未读回')
  return confirmed.id
}

/**
 * 按域名做公司研究。Helix 没有对应的查询，因此回执就是确认。
 * 同一域名已有回执就不再提交。回执写入前进程退出时，重试可能再写一行，不为这个窗口加表。
 */
export async function researchCompany(
  h: CallHost,
  domain: string,
  prior?: {
    id: string
    domain: string
    questions?: { id: string; question: string; options: string[]; bestGuess: string }[]
  },
) {
  const name = z.string().trim().min(1).max(253).parse(domain)
  const kept = prior?.questions ? { questions: prior.questions } : {}
  if (prior?.domain === name) return { id: id.parse(prior.id), domain: prior.domain, ...kept }
  const research = z
    .object({
      research: z.object({
        id,
        domain: z.string().optional(),
        questions: z
          .array(
            z.object({
              id: z.string(),
              question: z.string().optional(),
              bestGuess: z.string().optional(),
              options: z.array(z.string()).optional(),
            }),
          )
          .optional(),
      }),
    })
    .parse(await h.call('/company-research', { domain: name })).research
  return {
    id: research.id,
    domain: research.domain ?? name,
    ...(research.questions
      ? {
          questions: research.questions.map((item) => ({
            id: item.id,
            question: item.question ?? '',
            options: item.options ?? [],
            bestGuess: item.bestGuess ?? '',
          })),
        }
      : {}),
  }
}

/**
 * 把研究结果起草成目标，不调用生成。已经起草过就直接返回。
 * 提交后读取生成列表，标识集合必须与提交前一致。
 */
export async function draftGoal(
  h: CallHost & GraphHost,
  researchId: string,
  body: { answers: { questionId: string; answer: string }[]; data: string; summary?: string },
  drafted?: { goal: string; name: string },
) {
  if (drafted?.goal && drafted.name) return { goal: drafted.goal, name: drafted.name }
  const payload = {
    answers: z
      .array(z.object({ questionId: z.string().min(1).max(32), answer: z.string().min(1).max(500) }))
      .max(5)
      .parse(body.answers),
    data: z.string().min(1).max(12000).parse(body.data),
    ...(body.summary ? { summary: z.string().max(600).parse(body.summary) } : {}),
  }
  const before = (await generations(h)).map((g) => g.id)
  const goal = z
    .object({ goal: z.string().min(1), name: z.string().min(1) })
    .parse(await h.call('/company-research/' + id.parse(researchId) + ':draft-goal', payload))
  const after = (await generations(h)).map((g) => g.id)
  ensure(
    before.length === after.length && before.every((item, index) => item === after[index]),
    '起草目标不能创建生成任务',
  )
  return goal
}

/** 读取未决的人名卡片。只返回人名，不提交决定。 */
export async function nameConflicts(h: GraphHost) {
  const page = z
    .object({
      cards: z
        .array(
          z.object({
            docId: z.string(),
            name: z.object({ reviewKey: z.string(), type: z.string(), normName: z.string() }).optional(),
          }),
        )
        .default([]),
    })
    .parse(await h.graph('/review-cards'))
  return page.cards.flatMap((card) =>
    card.name
      ? [{ reviewId: card.name.reviewKey, docId: card.docId, type: card.name.type, normName: card.name.normName }]
      : [],
  )
}

async function decisions(h: GraphHost) {
  return z
    .object({
      decisions: z.array(z.object({ id: z.string(), kind: z.string().optional() })).default([]),
    })
    .parse(await h.graph('/review-decisions')).decisions
}

/**
 * 结算一条人名审核。选择是指向已有实体，或标明不在数据中。
 * 已保存的决定仍在列表里就不再提交。提交后读取决定列表，必须含返回的 id。
 */
export async function settleName(
  h: GraphHost,
  reviewId: string,
  picked: { entityKey: string } | { notInData: true },
  knownId?: string,
) {
  const review = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/).parse(reviewId)
  const resolve = choice.parse(picked)
  const before = await decisions(h)
  if (knownId && before.some((item) => item.id === knownId && (!item.kind || item.kind === 'resolve'))) return knownId
  const saved = z
    .object({ decision: z.object({ id: z.string() }) })
    .parse(await h.graph('/reviews/' + review + ':settle', { decision: { resolve } })).decision.id
  const after = await decisions(h)
  ensure(after.some((item) => item.id === saved), '人名决定尚未读回')
  return saved
}

/** 读取显式生成，供面板单独展示。失败由调用方接住，避免一次过期标识清空演练状态。 */
export async function readExplicit(h: GraphHost, generationId: string) {
  const g = await generationOf(h, generationId)
  return { id: g.id, phase: phaseOf(g.status), round: g.questionRound, version: g.resultVersionId, asks: asksOf(g) }
}

import { existsSync } from 'node:fs'
import { readFile, lstat } from 'node:fs/promises'
import { z } from 'zod'
import { can, restricted } from '../examples/access.ts'
import { foundry, native, type Files, type Foundry } from '../integrations/engines/foundry.ts'
import {
  answerGeneration,
  cancelGeneration,
  cancelLoad,
  compareVersions,
  draftGoal,
  generate,
  generateSources,
  lifecycle,
  nameConflicts,
  readExplicit,
  researchCompany,
  reviseVersion,
  ruleBreaks,
  type StoredJson,
  setLoadCurrent,
  settleName,
  stage,
  startEnrichment,
  stopEnrichment,
} from '../integrations/engines/lifecycle.ts'
import { projection, type Snapshot } from '../integrations/engines/snapshot.ts'
import { feed, source } from '../integrations/engines/feed.ts'
import { verify, ask, answer, assets } from '../integrations/engines/verify.ts'
import { syncSemantic } from '../integrations/engines/nvidia.ts'
import type { Access } from './access.ts'
import { audit, type DB, type Pool } from './db.ts'
import { listRuns } from './runs.ts'
import { assertSafe } from './implementation.ts'
import { threshold } from './studio-catalog.ts'
import { activeRule, type Spec } from './rulebook.ts'
import { checkRequest } from './permissions.ts'
import { ensure, Problem } from './shared.ts'

const local = (name: string) => new URL('../.local/' + name, import.meta.url)
export function enginesEnabled(space: string, user: Access, online: boolean) {
  return user.view.mode === 'local_implicit' && proposalEnginesEnabled(space, user, online)
}
// Cloud tenants must have a dedicated engine installation pinned to their issuer by the operator.
export function proposalEnginesEnabled(space: string, user: Access, online: boolean) {
  const p = user.view.current
  return (
    space === 'haohu' &&
    online &&
    (user.view.mode === 'local_implicit' ||
      (['cloud_tenant', 'session'].includes(user.view.mode) &&
        process.env.STUDIO_PROPOSAL_ISSUER === user.identity.issuer)) &&
    user.actor.role === 'owner' &&
    p.key === 'owner' &&
    !p.post &&
    !restricted(p) &&
    can(p, 'apps') &&
    can(p, 'source') &&
    can(p, 'download') &&
    existsSync(local('engines.json'))
  )
}
export async function privateFile(name: string) {
  const path = local(name)
  const info = await lstat(path)
  ensure(info.isFile() && !(info.mode & 0o077) && info.size < 4096, '请核对引擎配置文件权限')
  return (await readFile(path, 'utf8')).trim()
}
const key = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const common = {
  text: z.string().trim().min(2).max(600).optional(),
  stamp: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  target: key.optional(),
}
const edit = z.union([
  z.strictObject({
    put: z.strictObject({ itemId: z.string().trim().min(1).max(256), toml: z.string().min(1).max(1_000_000) }),
  }),
  z.strictObject({ remove: z.strictObject({ itemId: z.string().trim().min(1).max(256) }) }),
])
const request = z.union([
  z.strictObject({
    action: z.enum(['status', 'semantic', 'sync', 'generate', 'stage', 'verify', 'question', 'assets']),
    ...common,
  }),
  z.strictObject({
    action: z.literal('sources'),
    kind: z.enum(['documents', 'connectors']),
    goal: z.string().trim().min(1).max(2000),
    documentSetIds: z.array(key).max(20),
    connectorIds: z.array(key).max(20).optional(),
    ...common,
  }),
  z.strictObject({
    action: z.literal('answer'),
    round: z.number().int().positive(),
    answers: z
      .array(
        z.strictObject({
          questionId: key,
          text: z.string().max(2000).optional(),
          options: z.array(z.string().min(1).max(200)).max(20).optional(),
        }),
      )
      .min(1)
      .max(20),
    ...common,
  }),
  z.strictObject({
    action: z.enum(['cancel_generation', 'breaks', 'cancel_load', 'set_current', 'stop_enrichment']),
    ...common,
  }),
  z.strictObject({
    action: z.literal('revise'),
    edits: z.array(edit).min(1).max(40),
    ...common,
  }),
  z.strictObject({
    action: z.literal('compare'),
    left: key,
    right: key,
    ...common,
  }),
  z.strictObject({
    action: z.literal('enrich'),
    monthlyCreditCap: z.string().regex(/^\d{1,6}$/),
    noticeVersion: z.string().trim().min(1).max(32),
    ...common,
  }),
  z.strictObject({
    action: z.literal('research'),
    domain: z.string().trim().min(1).max(253),
    ...common,
  }),
  z.strictObject({
    action: z.literal('draft_goal'),
    researchId: key,
    answers: z
      .array(z.strictObject({ questionId: z.string().trim().min(1).max(32), answer: z.string().trim().min(1).max(500) }))
      .max(5),
    data: z.string().trim().min(1).max(12000),
    summary: z.string().trim().max(600).optional(),
    ...common,
  }),
  z.strictObject({ action: z.literal('conflicts'), ...common }),
  z.strictObject({
    action: z.literal('settle'),
    reviewId: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
    choice: z.union([
      z.strictObject({ entityKey: z.string().trim().min(1).max(256) }),
      z.strictObject({ notInData: z.literal(true) }),
    ]),
    ...common,
  }),
])
type Req = z.infer<typeof request>
export type Loop = {
  research?: {
    id: string
    domain: string
    goal?: string
    name?: string
    questions?: { id: string; question: string; options: string[]; bestGuess: string }[]
  }
  generationId?: string
  sources?: { goal: string; documentSetIds: string[]; connectorIds: string[] }
  decisions?: Record<string, string>
  compare?: { left: string; right: string; added: string[]; removed: string[]; changed: string[] }
  breaks?: { load: string; records: StoredJson[] }
  conflicts?: { reviewId: string; docId: string; type: string; normName: string }[]
}
type Receipt = {
  foundry?: Files & { connector: string; sync: string; loop?: Loop }
  semantic?: Awaited<ReturnType<typeof syncSemantic>>
  verify?: Awaited<ReturnType<typeof verify>>
  question?: { load: string; id: string }
  assets?: { load: string; automation: string; dashboard: string }
}
/** 同步会整份替换 Foundry 回执。建模回路记在这份回执里，所以要原样带过去。 */
export function carryLoop<T extends object>(next: T, prior?: { loop?: Loop }): T & { loop?: Loop } {
  return prior?.loop ? { ...next, loop: prior.loop } : next
}
function withLoop(ref: NonNullable<Receipt['foundry']>, patch: Partial<Loop>): NonNullable<Receipt['foundry']> {
  return { ...ref, loop: { ...ref.loop, ...patch } }
}
async function snapshot(tx: DB, s: string) {
  const [space] = await tx`select model_rev from spaces where id=${s}`
  const rules = await activeRule(tx, s, space.model_rev)
  const limits = (rules.program as Spec[])
    .filter((r) => r.binding?.node === 'R12' && r.binding.pass === 'resume')
    .map((r) => threshold(r.expression))
  ensure(limits.length && new Set(limits).size === 1, '请核对双入口的成本分摊上限')
  return projection(await listRuns(tx, s), space.model_rev, rules.rev, limits[0])
}
async function perform(h: Foundry, snap: Snapshot, receipts: Receipt, req: Req): Promise<Partial<Receipt>> {
  if (req.action === 'sync') {
    const files = await h.files(snap)
    const link = await feed(h, snap, await privateFile('feed19.json'))
    return { foundry: carryLoop({ ...files, ...link }, receipts.foundry) }
  }
  const ref = receipts.foundry
  ensure(ref, '请先同步本次演练')
  if (req.action === 'generate') {
    await generate(h, ref, snap)
    return {}
  }
  if (req.action === 'sources') {
    ensure(req.kind === 'connectors' || !req.connectorIds?.length, '文档来源不能同时指定连接器')
    const sources =
      req.kind === 'documents'
        ? { kind: 'documents' as const, goal: req.goal, documentSetIds: req.documentSetIds }
        : {
            kind: 'connectors' as const,
            goal: req.goal,
            connectorIds: req.connectorIds ?? [],
            documentSetIds: req.documentSetIds,
          }
    const generationId = await generateSources(h, sources, ref.loop?.sources && ref.loop.generationId
      ? { id: ref.loop.generationId, ...ref.loop.sources }
      : undefined)
    return {
      foundry: withLoop(ref, {
        generationId,
        sources: {
          goal: req.goal,
          documentSetIds: req.documentSetIds,
          connectorIds: sources.kind === 'connectors' ? sources.connectorIds : [],
        },
      }),
    }
  }
  if (req.action === 'answer') {
    ensure(req.target, '请选择生成任务')
    await answerGeneration(h, req.target, req.round, req.answers)
    return {}
  }
  if (req.action === 'cancel_generation') {
    ensure(req.target, '请选择生成任务')
    await cancelGeneration(h, req.target)
    return {}
  }
  if (req.action === 'revise') {
    ensure(req.target, '请选择当前版本')
    await reviseVersion(h, req.target, req.edits)
    return {}
  }
  if (req.action === 'compare') return { foundry: withLoop(ref, { compare: await compareVersions(h, req.left, req.right) }) }
  if (req.action === 'breaks') {
    ensure(req.target, '请选择装载')
    return { foundry: withLoop(ref, { breaks: { load: req.target, records: await ruleBreaks(h, req.target) } }) }
  }
  if (req.action === 'cancel_load') {
    ensure(req.target, '请选择装载')
    await cancelLoad(h, req.target)
    return {}
  }
  if (req.action === 'set_current') {
    ensure(req.target, '请选择装载')
    await setLoadCurrent(h, req.target)
    return {}
  }
  if (req.action === 'enrich') {
    await startEnrichment(h, req)
    return {}
  }
  if (req.action === 'stop_enrichment') {
    ensure(req.target, '请选择装载')
    await stopEnrichment(h, req.target)
    return {}
  }
  if (req.action === 'research') {
    const prior = ref.loop?.research
    const research = await researchCompany(h, req.domain, prior)
    const keep = prior?.id === research.id
    return {
      foundry: withLoop(ref, {
        research: {
          id: research.id,
          domain: research.domain,
          ...(research.questions ? { questions: research.questions } : {}),
          ...(keep ? { goal: prior?.goal, name: prior?.name } : {}),
        },
      }),
    }
  }
  if (req.action === 'draft_goal') {
    const prior = ref.loop?.research
    ensure(prior, '请先完成公司研究')
    const drafted =
      prior.id === req.researchId && prior.goal && prior.name ? { goal: prior.goal, name: prior.name } : undefined
    const goal = await draftGoal(
      h,
      req.researchId,
      { answers: req.answers, data: req.data, summary: req.summary },
      drafted,
    )
    return {
      foundry: withLoop(ref, { research: { id: req.researchId, domain: prior.domain, goal: goal.goal, name: goal.name } }),
    }
  }
  if (req.action === 'conflicts') return { foundry: withLoop(ref, { conflicts: await nameConflicts(h) }) }
  if (req.action === 'settle') {
    const decisionId = await settleName(h, req.reviewId, req.choice, ref.loop?.decisions?.[req.reviewId])
    return { foundry: withLoop(ref, { decisions: { ...ref.loop?.decisions, [req.reviewId]: decisionId } }) }
  }
  if (req.action !== 'stage' && req.action !== 'verify' && req.action !== 'question' && req.action !== 'assets')
    ensure(false, '请刷新后重试')
  const { target, text } = req
  ensure(target, '请选择当前版本')
  if (req.action === 'stage') {
    await stage(h, ref, snap, target)
    return {}
  }
  const { latest } = await lifecycle(h, ref, snap)
  ensure(latest?.id === target && latest.status === 'ready', '装载版本已变化或尚未就绪')
  if (req.action === 'verify') return { verify: await verify(h, ref, snap, target) }
  ensure(receipts.verify?.load === target, '请先核对本批图谱')
  if (req.action === 'question') {
    if (text) assertSafe(text)
    if (receipts.question?.load === target)
      ensure(
        !['queued', 'running'].includes((await answer(h, receipts.question)).status),
        '请等待上一条问答完成',
      )
    return { question: await ask(h, target, text) }
  }
  ensure(
    req.action === 'assets' && latest.current && (await source(h))?.id === ref.connector,
    '仅支持当前图谱和已绑定的演练数据库',
  )
  return { assets: await assets(h, target, ref.connector) }
}

function issue(error: unknown) {
  return error instanceof Problem ? error.message : '连接异常，请检查本机服务或上游接口版本'
}
async function describe(h: Foundry, receipts: Receipt, snap: Snapshot | undefined) {
  const ref = receipts.foundry
  const ai = await h.ai()
  const state = ref && snap ? await lifecycle(h, ref, snap) : undefined
  const remembered = ref?.loop?.generationId
  let explicit: Awaited<ReturnType<typeof readExplicit>> | undefined
  if (remembered && remembered !== state?.generation) {
    try {
      explicit = await readExplicit(h, remembered)
    } catch {
      explicit = undefined
    }
  }
  const ready = !!(ref && snap && (await h.ready(ref, snap)))
  const live = await source(h)
  const question =
    receipts.question?.load === state?.latest?.id && receipts.question
      ? await answer(h, receipts.question)
      : undefined
  const automation = receipts.assets
    ? z
        .object({
          automation: z.object({ status: z.string(), lastRun: z.object({ status: z.string() }).nullish() }),
        })
        .parse(await h.call('/automations/' + receipts.assets.automation)).automation
    : undefined
  return {
    origin: native,
    ontology: h.ontologyId,
    ...ai,
    ready,
    state,
    explicit,
    question,
    automation,
    feed: live?.lastSync,
  }
}
async function nvStatus() {
  try {
    const res = await fetch('http://127.0.0.1:39896/api/health/live', {
      signal: AbortSignal.timeout(3000),
      redirect: 'error',
    })
    return res.ok
  } catch {
    return false
  }
}
export async function openFoundry() {
  const config = z
    .strictObject({ space: z.literal('haohu'), ontology: z.string().min(1), workspace: z.string().min(1) })
    .parse(JSON.parse(await privateFile('engines.json')))

  const h = await foundry(await privateFile('foundry19.key'))()
  ensure(
    h.ontologyId === config.ontology && h.workspaceId === config.workspace,
    'Helix 工作区绑定已变化，请重新核对',
  )
  return h
}
export async function enginePanel(db: Pool, s: string, user: Access, connected: boolean, input: unknown) {
  checkRequest(user.view.current, '/api/center/engines')
  ensure(enginesEnabled(s, user, connected), '仅限已启用的本机皓湖演练管理员', 403)
  const req = request.parse(input)
  const { action, stamp, target, text } = req
  const open = openFoundry
  if (action !== 'status') {
    ensure(stamp, '请先预览本次快照')
    await db
      .begin(async (tx) => {
        const [lock] = await tx`select pg_try_advisory_xact_lock(hashtext(${'engine:' + s})) acquired`
        ensure(lock.acquired, '本体引擎正在处理另一项请求，请稍后刷新')
        const snap = await snapshot(tx, s)
        ensure(snap.key === stamp, '已签收样本或发布版本已改变，请刷新后确认')
        const receipts = await history(tx, s, stamp)
        const changes: Partial<Receipt> =
          action === 'semantic'
            ? { semantic: await syncSemantic(snap, await privateFile('nv-gateway.key')) }
            : await perform(await open(), snap, receipts, req)
        for (const [engine, report] of Object.entries(changes)) {
          await tx`insert into engine_receipts(space,stamp,engine,report) values(${s},${stamp},${engine},${tx.json(report)})
        on conflict(space,stamp,engine) do update set report=excluded.report,changed_at=now()`
        }
        await audit(tx, s, user.actor.id, '引擎演练 · ' + action, stamp, {
          model: snap.model,
          rules: snap.rules,
          rows: snap.rows.length,
          target: target || '',
        })
      })
      .catch(async (error) => {
        await audit(db, s, user.actor.id, '引擎未完成 · ' + action, stamp, {})
        throw error instanceof Problem ? error : new Problem(502, issue(error))
      })
  }
  const source = await db.begin('isolation level repeatable read read only', async (tx) => {
    try {
      const snap = await snapshot(tx, s)
      return { snap, receipts: await history(tx, s, snap.key), reason: '' }
    } catch (error) {
      if (!(error instanceof Problem)) throw error
      return { snap: undefined, receipts: {} as Receipt, reason: error.message }
    }
  })
  const { snap, receipts, reason } = source
  const [helix, nvidia] = await Promise.all([
    open()
      .then((h) => describe(h, receipts, snap))
      .catch((error) => ({ error: issue(error) })),
    nvStatus(),
  ])
  return {
    helix,
    nvidia,
    receipts,
    reason,
    preview: snap ? { tag: snap.tag, stamp: snap.key, rows: snap.rows } : null,
  }
}
async function history(tx: DB, s: string, key: string): Promise<Receipt> {
  const rows = await tx`select engine,report from engine_receipts where space=${s} and stamp=${key}`
  return Object.fromEntries(rows.map((r) => [r.engine, r.report]))
}
export type EnginePanel = Awaited<ReturnType<typeof enginePanel>>

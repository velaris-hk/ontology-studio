import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { can } from '../examples/access.ts'
import { digest } from '../integrations/engines/snapshot.ts'
import type { Foundry } from '../integrations/engines/foundry.ts'
import {
  answerGeneration,
  cancelGeneration,
  cancelLoad,
  ontologyEdit,
  setLoadCurrent,
} from '../integrations/engines/lifecycle.ts'
import {
  names,
  confirmedName,
  type Resolution,
  definition,
  generation,
  generationInput,
  generations,
  head,
  id,
  load,
  manifest,
  matches,
  selectSources,
  sources,
  summary,
  validateGraph,
  type Scope,
} from '../integrations/engines/workbench.ts'
import { type Access } from './access.ts'
import { type DB, type Pool, audit } from './db.ts'
import { checkRequest } from './permissions.ts'
import { ensure, Problem } from './shared.ts'
import { fingerprint, inventory, openTarget, workspaceKey } from './foundry-targets.ts'

const ids = z.array(id).max(20)
const note = z.string().trim().min(2).max(400)
const commands = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('bind'), target: id }),
  z.strictObject({
    action: z.literal('upload'),
    name: z
      .string()
      .trim()
      .regex(/^[^/\\\p{C}]{1,100}\.(csv|md|txt|tsv|jsonl?)$/iu),
    content: z.string().min(1).max(4000000),
  }),
  z.strictObject({
    action: z.literal('generate'),
    goal: z.string().trim().min(3).max(2000),
    sets: ids,
    connectors: ids,
  }),
  z.strictObject({
    action: z.literal('answer'),
    round: z.number().int().positive(),
    answers: z
      .array(z.strictObject({ questionId: id, text: z.string().trim().min(1).max(1500) }))
      .min(1)
      .max(50),
  }),
  z.strictObject({ action: z.literal('revise'), edits: z.array(ontologyEdit).min(1).max(40) }),
  z.strictObject({
    action: z.literal('settle'),
    reviewKey: z.string().regex(/^[a-zA-Z0-9_-]{1,256}$/),
    resolve: z.union([
      z.strictObject({ entityKey: z.string().trim().min(1).max(256) }),
      z.strictObject({ notInData: z.literal(true) }),
    ]),
  }),
  z.strictObject({ action: z.literal('discard'), confirm: z.literal(true) }),
  z.strictObject({ action: z.literal('review'), approve: z.boolean(), note }),
  z.strictObject({ action: z.literal('abandon'), note }),
  ...(['cancel', 'stage', 'cancelLoad', 'submit', 'publish', 'recover', 'reset'] as const).map((action) =>
    z.strictObject({ action: z.literal(action) }),
  ),
])
const request = z.strictObject({
  revision: z.uuid().optional(),
  seq: z.number().int().nonnegative(),
  command: commands,
})
type Cmd = z.infer<typeof commands>
type Binding = {
  issuer: string
  target: string
  fingerprint: string
  revision: string
  seq: number
  release_id: string | null
}
type Draft = {
  author: string
  goalHash: string
  scope: Scope
  manifest: string
  base: { load: string; version: string }
  generation?: string
  parent?: string
  load?: string
  editHash?: string
}
type Review = {
  counts?: { name: string; count: number }[]
  kind: 'bootstrap' | 'release'
  evidence: string
  state: 'pending' | 'approved' | 'rejected'
  note?: string
  reviewer?: string
  requester: string
}
type Intent = {
  action: Cmd['action']
  key: string
  time: number
  actor: string
  before?: string[]
  resolution?: Resolution
  answerHash?: string
  round?: number
  result?: string
}
type Receipt = {
  draft?: Draft
  review?: Review
  pending?: Intent
  published?: string
  upload?: string
  resolutions?: Resolution[]
}
const tag = (b: Binding) => 'workbench:' + b.revision
async function record(db: DB, s: string, b: Binding): Promise<Receipt> {
  const [row] =
    await db`select report from engine_receipts where space=${s} and stamp=${tag(b)} and engine='foundry'`
  const loop = row?.report.loop ?? {}
  // Earlier pilot receipts included a plain goal. Use the remote text for display.
  if (typeof loop.draft?.goal === 'string') {
    loop.draft.goalHash = digest(loop.draft.goal)
    delete loop.draft.goal
  }
  return loop
}
async function binding(db: DB, s: string): Promise<Binding | undefined> {
  const [b] = await db`select * from foundry_bindings where space=${s}`
  return b as Binding | undefined
}
const controls = (b?: Binding) => ({ seq: b?.seq ?? 0, revision: b?.revision })
function current(b: Binding | undefined, seq: number, rev?: string) {
  ensure((b?.seq ?? 0) === seq && b?.revision === rev, '工作区绑定或任务已更新，请刷新')
}
export async function verifyAccess(tx: DB, s: string, u: Access) {
  const [v] =
    await tx`select issuer,version from access_versions where space=${s} order by version desc limit 1`
  ensure(
    (!v || v.issuer === u.identity.issuer) && (v?.version ?? 0) === u.view.version,
    '授权已变更，请重新登录',
    403,
  )
}
async function save(
  db: Pool,
  s: string,
  u: Access,
  b: Binding,
  data: Receipt,
  op: string,
  release?: { version: string; evidence: string },
) {
  const seq = await db.begin(async (tx) => {
    await tx`select id from spaces where id=${s} for update`
    await verifyAccess(tx, s, u)
    current(await binding(tx, s), b.seq, b.revision)
    if (release) {
      const d = data.draft!,
        r = data.review!,
        key = randomUUID()
      await tx`insert into foundry_releases(space,id,binding,generation,version,load,evidence,author,reviewer,note)
        values(${s},${key},${b.revision},${d.generation!},${release.version},${d.load!},${release.evidence},${d.author},${r.reviewer!},${r.note!})`
      data.published = key
      await tx`update foundry_bindings set release_id=${key} where space=${s}`
    }
    if (release || (!data.draft && !data.upload)) {
      const ref = release ? 'release:' + data.published : 'archive:' + randomUUID()
      await tx`insert into engine_receipts(space,stamp,engine,report) values(${s},${ref},'foundry',${tx.json(JSON.parse(JSON.stringify({ loop: release ? data : await record(tx, s, b) })))})`
    }
    const report = tx.json(JSON.parse(JSON.stringify({ loop: data })))
    await tx`insert into engine_receipts(space,stamp,engine,report) values(${s},${tag(b)},'foundry',${report})
      on conflict(space,stamp,engine) do update set report=excluded.report,changed_at=now()`
    const [next] =
      await tx`update foundry_bindings set seq=seq+1,changed_at=now() where space=${s} returning seq`
    await audit(tx, s, u.actor.id, 'Helix · ' + op, b.revision, {
      sequence: next.seq,
      operation: data.pending?.key ?? '',
      release: data.published ?? '',
    })
    return next.seq
  })
  b.seq = Number(seq)
}

async function inspect(h: Foundry, d: Draft) {
  if (!d.generation) return
  const g = await generation(h, d.generation)
  ensure(matches(h, g, d.scope, d.goalHash, d.parent), '实际生成来源或修订父版本不匹配')
  const task = summary(g)
  const version =
    task.phase === 'SUCCEEDED' && task.version ? await definition(h, task.version, g.id) : undefined
  const l = d.load && task.version ? await load(h, d.load, task.version) : undefined
  return { task, version, load: l ? { id: l.id, status: l.status, current: l.current } : undefined }
}
async function unchanged(h: Foundry, d: Draft) {
  const now = selectSources(await sources(h), d.scope.sets, d.scope.connectors)
  ensure((await manifest(h, now)) === d.manifest, '来源文件或同步批次变化，请重新建模')
}
async function check(h: Foundry, d: Draft, promoting = false) {
  const state = await inspect(h, d)
  ensure(state?.version && state.task.version, '尚无可核对的版本')
  await unchanged(h, d)
  const top = await head(h)
  const bootstrap = !d.base.load && !d.load
  ensure(bootstrap || d.load, '请先装载版本')
  const current = d.load && (promoting || !d.base.load) ? d.load : d.base.load
  ensure(
    top.load === current && (top.load !== d.base.load || top.version === d.base.version),
    '当前图谱已更换，请重新核对',
  )
  const result = d.load
    ? await validateGraph(h, d.load, state.task.version, state.version.types, d.scope)
    : undefined
  const evidence = digest(JSON.stringify([d.manifest, d.generation, state.version.hash, d.load, result?.hash]))
  return {
    kind: bootstrap ? ('bootstrap' as const) : ('release' as const),
    evidence,
    version: state.task.version,
    counts: result?.counts,
  }
}
function assertReview(r: Review | undefined, evidence: string, kind: Review['kind']) {
  ensure(
    r?.state === 'approved' && r.kind === kind && r.evidence === evidence,
    '请由独立审核员核对当前版本后再操作',
  )
}
const hashAnswers = (a: { questionId: string; text: string }[]) =>
  digest(JSON.stringify(a.map((t) => [t.questionId, t.text]).sort()))

// The browser supplies neither a server URL nor a remote generation, version or load ID.
export async function workbench(
  db: Pool,
  s: string,
  u: Access,
  input: unknown,
  connect: typeof openTarget = openTarget,
) {
  const { command: c, seq, revision } = request.parse(input)
  const issuer = u.identity.issuer
  const actor = ['demo', 'local_implicit'].includes(u.view.mode)
    ? u.actor.id
    : '智脉成员-' + u.identity.user.key
  checkRequest(u.view.current, '/api/center/foundry', { action: c.action })
  const owner = u.view.current.key === 'owner'
  ensure(
    u.spaces.some((t) => t.id === s) &&
      (owner
        ? u.actor.role === 'owner' &&
          can(u.view.current, 'apps') &&
          can(u.view.current, 'source') &&
          can(u.view.current, 'download')
        : u.actor.role === 'reviewer'),
    '未授权此操作',
    403,
  )
  const grants = await inventory(s, issuer)
  const b = await binding(db, s)
  ensure(!b || b.issuer === issuer, '该绑定不属于当前组织', 403)
  const data = b ? await record(db, s, b) : {}
  const target = grants.find((t) => t.key === b?.target && fingerprint(t) === b.fingerprint)
  const options = owner ? grants.map(({ name, key }) => ({ name, key })) : []
  if (c.action !== 'status') current(b, seq, revision)
  if (c.action === 'bind') {
    const t = grants.find((t) => t.key === c.target)
    ensure(t, '无法访问目标工作区', 403)
    ensure(!data.pending && (!target || !data.draft || data.published), '请先结束当前任务')
    const h = await connect(t)
    await head(h)
    if (!target || target.key !== t.key) {
      const rev = randomUUID()
      await db.begin(async (tx) => {
        await tx`select id from spaces where id=${s} for update`
        await verifyAccess(tx, s, u)
        current(await binding(tx, s), seq, revision)
        await tx`insert into foundry_bindings(space,issuer,target,workspace_key,fingerprint,revision)
          values(${s},${issuer},${t.key},${workspaceKey(t)},${fingerprint(t)},${rev})
          on conflict(space) do update set target=excluded.target,workspace_key=excluded.workspace_key,
          fingerprint=excluded.fingerprint,revision=excluded.revision,seq=1,release_id=null,changed_at=now()`
        await audit(tx, s, actor, '绑定 Helix 工作区', rev, { target: t.key })
      })
    }
    return { ok: true }
  }
  if (c.action === 'status') {
    const base = {
      ...controls(b),
      options,
      uploadable: !!target?.storage,
      configured: !!grants.length,
      bound: target?.name,
      unavailable: !!b && !target,
    }
    if (!target || !b || (!owner && !data.review)) return base
    const [release] =
      await db`select id,version,load,published_at from foundry_releases where space=${s} and binding=${b.revision} and id=${b.release_id}`
    const view = {
      ...base,
      release: release as { id: string; version: string; load: string; published_at: string } | undefined,
      published: data.published,
      review: data.review,
      pending: data.pending?.action,
      upload: data.upload,
      draft: data.draft
        ? { goal: '', labels: data.draft.scope.labels, first: !data.draft.base.load }
        : undefined,
    }
    try {
      const h = await connect(target)
      const [catalog, state, top] = await Promise.all([
        owner ? sources(h) : undefined,
        data.draft ? inspect(h, data.draft) : undefined,
        head(h),
      ])
      if (view.draft && state) view.draft.goal = state.task.goal || '修订已有本体版本'
      const changed = !!release && top.load !== release.load
      const cards =
        owner && data.draft && !data.published && !data.pending && (!state?.load || state.load.current)
          ? await names(h, top.load)
          : []
      return { ...view, catalog, state, changed, cards, decisions: data.resolutions?.length }
    } catch (e) {
      return { ...view, warning: e instanceof Problem ? e.message : '暂时无法读回 Helix，请刷新核对' }
    }
  }
  ensure(b && target, '工作区绑定已失效，请重新授权', 403)
  await verifyAccess(db, s, u)
  const store = (op: string, release?: { version: string; evidence: string }) =>
    save(db, s, u, b, data, op, release)
  const d = data.draft,
    r = data.review
  if (c.action === 'abandon') {
    ensure(data.pending && Date.now() - data.pending.time > 120000, '正在等待远端回读，请稍后再核对')
    ensure(
      !['publish', 'stage', 'discard', 'cancelLoad'].includes(data.pending.action),
      '发布或装载必须先核对真实状态',
    )
    delete data.pending
    await store('人工结束待核对操作 · ' + c.note)
    return { ok: true }
  }
  if (c.action === 'reset') {
    ensure(d && !data.pending && r?.state !== 'pending', '请先核对未完成操作或审核')
    ensure(data.published || !d?.load || !d.base.load, '请先处理预装载')
    if (d?.generation && !data.published) {
      const remote = await connect(target)
      const g = await generation(remote, d.generation)
      if (d.load && g.resultVersionId)
        ensure((await load(remote, d.load, g.resultVersionId)).status !== 'writing', '请等待装载完成')
      ensure(!['QUEUED', 'RUNNING', 'NEEDS_INPUT'].includes(summary(g).phase), '先取消正在运行的生成任务')
    }
    delete data.draft
    delete data.upload
    delete data.resolutions
    delete data.review
    delete data.published
    await store('归档建模回执')
    return { ok: true }
  }
  const h = await connect(target)
  if (c.action === 'recover') {
    const pending = data.pending
    ensure(pending, '没有待核对的操作')
    if (pending.action === 'publish')
      for (const decision of data.resolutions ?? []) await confirmedName(h, decision)
    const release = await reconcileIntent(h, data, pending)
    delete data.pending
    await store('恢复 ' + pending.action, release)
    return { ok: true }
  }
  ensure(!data.pending, '上次操作结果尚未确认，请先核对')
  ensure(!data.published, '请先新建建模任务')
  if (c.action === 'review') {
    ensure(
      d && r?.state === 'pending' && d.author !== actor && r.requester !== actor,
      '请由其他审核员处理',
      403,
    )
    if (c.approve) {
      for (const decision of data.resolutions ?? []) await confirmedName(h, decision)
      const proof = await check(h, d)
      ensure(proof.evidence === r.evidence && proof.kind === r.kind, '图谱已变化，请退回重新提交')
    }
    data.review = { ...r, state: c.approve ? 'approved' : 'rejected', note: c.note, reviewer: actor }
    await store(c.approve ? '审核通过' : '退回')
    return { ok: true }
  }
  ensure(r?.state !== 'pending', '等待独立审核，暂不可更改')
  if (c.action === 'submit') {
    ensure(d, '没有可送审草稿')
    for (const decision of data.resolutions ?? []) {
      ensure(!d.load || decision.load !== d.load, '人名裁定需重新装载后验证')
      await confirmedName(h, decision)
    }
    const proof = await check(h, d)
    data.review = {
      kind: proof.kind,
      state: 'pending',
      evidence: proof.evidence,
      requester: actor,
      counts: proof.counts,
    }
    await store('提交审核')
    return { ok: true }
  }
  const intent: Intent = { action: c.action, key: randomUUID(), time: Date.now(), actor }
  const start = async () => {
    data.pending = intent
    await store('准备 ' + c.action)
  }
  const captured = async (result: string) => {
    intent.result = id.parse(result)
    await store('已接收 ' + c.action)
  }
  const finish = async (release?: { version: string; evidence: string }) => {
    delete data.pending
    await store('已核对 ' + c.action, release)
    return { ok: true }
  }
  if (c.action === 'settle') {
    ensure(d?.generation && (await inspect(h, d))?.version, '请先完成建模任务')
    const top = await head(h)
    ensure(
      top.load && (d.load ? top.load === d.load : top.load === d.base.load),
      '预装载的卡片只读，请先撤下预览',
    )
    const cards = await names(h, top.load)
    ensure(
      cards.some((t) => t.reviewKey === c.reviewKey),
      '人名审核卡片已变化',
    )
    intent.resolution = {
      reviewKey: c.reviewKey,
      load: top.load,
      choice: 'entityKey' in c.resolve ? c.resolve.entityKey : '',
    }
    await start()
    ensure((await head(h)).load === top.load, '当前图谱已变化')
    const saved = z
      .object({ decision: z.object({ id }) })
      .parse(await h.graph('/reviews/' + c.reviewKey + ':settle', { decision: { resolve: c.resolve } }))
    await captured(saved.decision.id)
    await reconcileIntent(h, data, intent)
    return finish()
  }
  if (c.action === 'upload') {
    ensure(!d && target.storage, '目标没有文件上传权限')
    const ext = c.name.split('.').pop()!.toLowerCase()
    const mime: Record<string, string> = {
      csv: 'text/csv',
      tsv: 'text/tab-separated-values',
      md: 'text/markdown',
      txt: 'text/plain',
      json: 'application/json',
      jsonl: 'application/x-ndjson',
    }
    const label = c.name + ' · ' + digest(c.content).slice(0, 12)
    const uploaded = await h.uploadSet(label, [[c.name, mime[ext], c.content]])
    const seen = z
      .object({ document: z.object({ id, setId: id, sha256: z.string() }) })
      .parse(await h.call('/documents/' + uploaded.docs[0])).document
    ensure(
      seen.setId === uploaded.set && seen.id === uploaded.docs[0] && seen.sha256 === digest(c.content),
      '文件未读回',
    )
    data.upload = uploaded.set
    await store('上传文件并核对')
    return { ok: true }
  }
  if (c.action === 'generate' || c.action === 'revise') {
    const list = await generations(h)
    ensure(
      !list.some((g) => ['RUNNING', 'QUEUED', 'NEEDS_INPUT'].includes(summary(g).phase)),
      '本体已有进行中的生成，请完成或取消',
    )
    intent.before = list.map((g) => g.id)
    let path: string, body: object
    if (c.action === 'generate') {
      ensure(!d, '请先归档上一份任务')
      const scope = selectSources(await sources(h), c.sets, c.connectors)
      data.draft = {
        goalHash: digest(c.goal),
        author: actor,
        scope,
        manifest: await manifest(h, scope),
        base: await head(h),
      }
      path = ':generate'
      body = generationInput(c.goal, scope)
    } else {
      ensure(d && !d.load, '请先结束装载')
      const state = await inspect(h, d)
      ensure(state?.version && state.task.version, '请等待生成结束')
      await unchanged(h, d)
      data.draft = {
        ...d,
        author: actor,
        parent: state.task.version,
        editHash: digest(JSON.stringify(c.edits)),
        generation: undefined,
      }
      path = '/versions/' + state.task.version + ':revise'
      body = { edits: c.edits }
    }
    delete data.review
    await start()
    await captured(z.object({ generation: z.object({ id }) }).parse(await h.graph(path, body)).generation.id)
    await reconcileIntent(h, data, intent)
    return finish()
  }
  ensure(d?.generation, '未找到已核对的生成任务')
  const state = await inspect(h, d)
  ensure(state, '请先生成本体')
  const { task } = state
  if (c.action === 'answer') {
    ensure(
      task.phase === 'NEEDS_INPUT' &&
        task.round === c.round &&
        c.answers.length === task.questions.length &&
        task.questions.every((q) => c.answers.some((a) => a.questionId === q.id)),
      '追问轮次或答案不匹配',
    )
    intent.answerHash = hashAnswers(c.answers)
    intent.round = c.round
    await start()
    await answerGeneration(h, d.generation, c.round, c.answers)
    return finish()
  }
  if (c.action === 'cancel') {
    ensure(['RUNNING', 'QUEUED', 'NEEDS_INPUT'].includes(task.phase), '生成已结束')
    await start()
    await cancelGeneration(h, d.generation)
    return finish()
  }
  ensure(task.version && state.version, '请先核对生成的版本')
  if (c.action === 'stage') {
    ensure(!d.load, '该版本已经装载')
    const { loads } = z
      .object({ loads: z.array(z.object({ origin: z.string().optional(), status: z.string() })) })
      .parse(await h.graph('/loads'))
    ensure(
      !loads.some((l) => l.origin === 'staged' && ['writing', 'ready', 'partial'].includes(l.status)),
      '存在尚未处理的预装载，请先核对',
    )
    await unchanged(h, d)
    const top = await head(h)
    ensure(d.base.load === top.load && d.base.version === top.version, '当前版本变化，请重新生成')
    if (!top.load) assertReview(r, (await check(h, d)).evidence, 'bootstrap')
    await start()
    const result = await writeLoad(h, d, task.version, intent.key)
    await captured(result)
    await reconcileIntent(h, data, intent)
    return finish()
  }
  if (c.action === 'discard') {
    ensure(
      d.base.load &&
        d.load &&
        state.load &&
        !state.load.current &&
        ['ready', 'partial', 'failed'].includes(state.load.status),
      '仅允许撤下本次未发布预览',
    )
    ensure((await load(h, d.load, task.version)).origin === 'staged', '当前正式图谱不能撤下')
    await start()
    await h.call('/ontologies/' + h.ontologyId + '/loads/' + d.load, undefined, 'DELETE')
    await reconcileIntent(h, data, intent)
    return finish()
  }
  if (c.action === 'cancelLoad') {
    ensure(
      d.load && state.load && !state.load.current && state.load.status === 'writing',
      '只能取消写入中的预装载',
    )
    await start()
    await cancelLoad(h, d.load)
    delete d.load
    delete data.review
    return finish()
  }
  ensure(c.action === 'publish' && d.load, '请先提交装载审核')
  for (const decision of data.resolutions ?? []) await confirmedName(h, decision)
  const proof = await check(h, d)
  assertReview(r, proof.evidence, 'release')
  await start()
  await setLoadCurrent(h, d.load)
  const verified = await reconcileIntent(h, data, intent)
  ensure(verified, '发布未确认')
  return finish(verified)
}

async function writeLoad(h: Foundry, d: Draft, version: string, token: string) {
  if (!d.base.load) {
    const top = await head(h)
    ensure((!top.load && top.version === d.base.version) || top.version === version, '首次装载的基线已改变')
    if (top.version !== version)
      await h.graph(':set-current', { versionId: version, expectedCurrentVersionId: d.base.version })
    ensure((await head(h)).version === version, '首次装载的版本尚未确认')
  }
  const { load: l } = z.object({ load: z.object({ id }) }).parse(
    await h.graph('/loads', {
      versionId: version,
      clientToken: 'studio-' + token,
      staged: !!d.base.load,
    }),
  )
  return l.id
}

// A lost response never authorizes a second generation or an unreviewed promotion.
async function reconcileIntent(h: Foundry, data: Receipt, p: Intent) {
  const d = data.draft
  ensure(d, '没有可恢复的草稿')
  if (p.action === 'generate' || p.action === 'revise') {
    let key = p.result
    if (!key) {
      ensure(!d.parent, '修订内容未得到回执，请人工核对后结束操作')
      const rows = (await generations(h)).filter(
        (g) => !p.before?.includes(g.id) && matches(h, g, d.scope, d.goalHash),
      )
      ensure(rows.length === 1, '未找到唯一匹配的生成任务，请稍后核对')
      key = rows[0].id
    }
    const g = await generation(h, key)
    ensure(matches(h, g, d.scope, d.goalHash, d.parent), '生成来源或修订父版本未读回')
    d.generation = key
    return
  }
  ensure(d.generation, '缺少远端任务编号')
  const g = await generation(h, d.generation)
  ensure(matches(h, g, d.scope, d.goalHash, d.parent), '生成来源已变化')
  if (p.action === 'settle') {
    ensure(p.resolution && p.result, '人名决定缺少回执，请先核对，勿重复提交')
    const decision = { ...p.resolution, decision: p.result }
    await confirmedName(h, decision)
    data.resolutions = [...(data.resolutions ?? []).filter((t) => t.reviewKey !== decision.reviewKey), decision]
    if (d.load === decision.load) {
      d.base = await head(h)
      ensure(d.base.load === decision.load, '装载已切换')
      delete d.load
    }
    delete data.review
    return
  }
  if (p.action === 'cancel') {
    ensure(summary(g).phase === 'CANCELLED', '取消尚未确认')
    return
  }
  if (p.action === 'answer') {
    const answers = g.questions.flatMap((q) =>
      q.answer?.text && q.id && q.id === q.answer.questionId ? [{ questionId: q.id, text: q.answer.text }] : [],
    )
    ensure(
      p.round === g.questionRound && p.answerHash === hashAnswers(answers),
      '答复未得到确认，请核对当前追问',
    )
    return
  }
  const version = g.resultVersionId
  ensure(version, '缺少装载版本')
  if (p.action === 'stage') {
    // Only the provider's idempotency token can replay a lost load response.
    let key = p.result
    if (!key) {
      await unchanged(h, d)
      const top = await head(h)
      ensure(
        top.load === d.base.load || (!d.base.load && top.version === version),
        '当前装载已经改变，请核对首次装载',
      )
      key = await writeLoad(h, d, version, p.key)
    }
    const l = await load(h, key, version)
    ensure(d.base.load ? !l.current && l.origin === 'staged' : l.origin !== 'staged', '装载目标不一致')
    d.load = key
    delete data.review
    return
  }
  ensure(d.load, '缺少目标装载')
  if (p.action === 'cancelLoad' || p.action === 'discard') {
    const rows = z
      .object({ loads: z.array(z.object({ id, status: z.string() })) })
      .parse(await h.graph('/loads'))
    const found = rows.loads.find((t) => t.id === d.load)
    ensure(!found || found.status === 'deleting', '装载仍在写入')
    delete d.load
    delete data.review
    return
  }
  ensure(p.action === 'publish', '异常操作无法恢复')
  if (!(await load(h, d.load, version)).current) {
    // A timeout before promotion leaves the previous load untouched. Revalidate the approval.
    const proof = await check(h, d)
    assertReview(data.review, proof.evidence, 'release')
    await setLoadCurrent(h, d.load)
  }
  const proof = await check(h, d, true)
  assertReview(data.review, proof.evidence, 'release')
  return proof
}
export type Workbench = {
  revision?: string
  seq: number
  options: { key: string; name: string }[]
  bound?: string
  unavailable?: boolean
  uploadable: boolean
  release?: { id: string; version: string; load: string; published_at: string }
  changed?: boolean
  catalog?: Awaited<ReturnType<typeof sources>>
  state?: Awaited<ReturnType<typeof inspect>>
  cards?: Awaited<ReturnType<typeof names>>
  decisions?: number
  pending?: string
  warning?: string
  published?: string
  upload?: string
  review?: Review
  draft?: { goal: string; labels: string[]; first: boolean }
}

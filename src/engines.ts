import { existsSync } from 'node:fs'
import { readFile, lstat } from 'node:fs/promises'
import { z } from 'zod'
import { can, restricted } from '../examples/access.ts'
import { foundry, native, type Files, type Foundry } from '../integrations/engines/foundry.ts'
import { generate, lifecycle, stage } from '../integrations/engines/lifecycle.ts'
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
const request = z.strictObject({
  text: z.string().trim().min(2).max(600).optional(),
  action: z.enum(['status', 'semantic', 'sync', 'generate', 'stage', 'verify', 'question', 'assets']),
  stamp: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  target: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/)
    .optional(),
})
type Action = z.infer<typeof request>['action']
type Receipt = {
  foundry?: Files & { connector: string; sync: string }
  semantic?: Awaited<ReturnType<typeof syncSemantic>>
  verify?: Awaited<ReturnType<typeof verify>>
  question?: { load: string; id: string }
  assets?: { load: string; automation: string; dashboard: string }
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
async function perform(
  h: Foundry,
  snap: Snapshot,
  receipts: Receipt,
  action: Action,
  target?: string,
  text?: string,
): Promise<Partial<Receipt>> {
  if (action === 'sync') {
    const files = await h.files(snap)
    const link = await feed(h, snap, await privateFile('feed19.json'))
    return { foundry: { ...files, ...link } }
  }
  const ref = receipts.foundry
  ensure(ref, '请先同步本次演练')
  if (action === 'generate') {
    await generate(h, ref, snap)
    return {}
  }
  ensure(target, '请选择当前版本')
  if (action === 'stage') {
    await stage(h, ref, snap, target)
    return {}
  }
  const { latest } = await lifecycle(h, ref, snap)
  ensure(latest?.id === target && latest.status === 'ready', '装载版本已变化或尚未就绪')
  if (action === 'verify') return { verify: await verify(h, ref, snap, target) }
  ensure(receipts.verify?.load === target, '请先核对本批图谱')
  if (action === 'question') {
    if (text) assertSafe(text)
    if (receipts.question?.load === target)
      ensure(
        !['queued', 'running'].includes((await answer(h, receipts.question)).status),
        '请等待上一条问答完成',
      )
    return { question: await ask(h, target, text) }
  }
  ensure(
    action === 'assets' && latest.current && (await source(h))?.id === ref.connector,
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
  const { action, stamp, target, text } = request.parse(input)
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
            : await perform(await open(), snap, receipts, action, target, text)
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

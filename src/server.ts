import { organization, scheduleDirectory } from './organization.ts'
import { authority, locallyAllowed, requireDuty } from './org-access.ts'
import { roleCode } from '../integrations/zhimai/directory.ts'
import { dispatch, scheduleDispatch } from './dispatch.ts'
import { consumeTicket } from './ticket-gateway.ts'
import { fileType, renderPDF } from './recognition.ts'
import { operations } from './operations.ts'
import { feedCommand, schedule } from './feeds.ts'
import { seedReceipts } from './feed-lab.ts'
import { configCommand } from './proof-config.ts'
import { inspectFile, exampleFile, downloadFile, resolveIssue } from './proof-store.ts'
import { decision, decideSupplement, submitSupplement, recoverHolds } from './supplements.ts'
import { lock } from './catalog.ts'
import { routingCatalog } from './routing.ts'
import { consume } from './rule-gateway.ts'
import { editRules, ruleState } from './rulebook.ts'
import { createJob, changeJob, modelingState, recoverJobs } from './modeling.ts'
import { createServer, type IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { pool, migrate, audit } from './db.ts'
import { Problem, ensure, text, type Actor } from './shared.ts'
import { sid, readState, saveModel, decide, addLink, submit, addObject } from './catalog.ts'
import { resolve, check, openEvidence } from './bindings.ts'
import { prepare } from './native.ts'
import { roster, allow } from '../integrations/zhimai/runtime.ts'
import { connection, available } from '../integrations/zhimai/client.ts'
import { authorize, listRuns, processRun, service } from './runs.ts'
import { application, disable as disableApp, list as listApps, register as registerApp } from './apps.ts'
import { importCsv, previewCsv } from './csv.ts'
import { seed } from '../examples/haohu.ts'

ensure(process.env.LOCAL_STUDIO === '1', '仅支持本机开发模式，请使用 scripts/local.py')
const port = Number(process.env.PORT ?? 39850)
const base = 'http://127.0.0.1:' + port
const db = pool(),
  c = connection()
await migrate(db)
await seed(db, !!c)
await recoverJobs(db)
await seedReceipts(db)
const timer = schedule(db)
const dispatchTimer = scheduleDispatch(db, c)
const orgTimer = scheduleDirectory(db, c)
await db`update runs set state='error',error='服务重启，回执待人工核对',changed_at=now() where state='running'`

if (c) await recoverHolds(db, c)
const token = randomUUID()
const roles = { owner: '建模管理员', reviewer: '资料审核员', viewer: '业务访客' }
const sessions = new Map<string, Actor>()
async function body(req: IncomingMessage, limit = 256000) {
  ensure(req.headers['content-type']?.split(';')[0] === 'application/json', '需要 JSON 请求', 415)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    ensure(size <= limit, '请求过大', 413)
    chunks.push(chunk)
  }
  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(Buffer.concat(chunks).toString()))
  } catch {
    throw new Problem(400, '无效 JSON 对象')
  }
}
async function resolver(payload: object) {
  const res = await fetch(base + '/v1/resolve', {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + token,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
  })
  const data = await res.json()
  ensure(res.ok, data.error || '取证失败', res.status)
  return data
}
const assets: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html'],
  '/main.js': ['main.js', 'text/javascript'],
  '/main.css': ['main.css', 'text/css'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
}
const app = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; form-action 'self'",
  )
  const send = (data: unknown, code = 200) => {
    res.writeHead(code, { 'content-type': 'application/json;charset=utf-8' })
    res.end(JSON.stringify(data))
  }
  try {
    ensure(req.headers.host === '127.0.0.1:' + port, '仅限本机访问', 403)
    const url = new URL(req.url || '/', base),
      path = url.pathname,
      read = req.method === 'GET'
    ensure(!req.headers.origin || req.headers.origin === base, '请求来源无效', 403)
    ensure(!['cross-site', 'same-site'].includes(String(req.headers['sec-fetch-site'])), '不接受跨站访问', 403)
    if (read && Object.hasOwn(assets, path)) {
      const [name, mime] = assets[path]
      const file = await readFile(new URL('../dist/' + name, import.meta.url))
      res.writeHead(200, { 'content-type': mime + ';charset=utf-8' })
      res.end(file)
      return
    }
    if (read && path === '/api/health') {
      send({ ok: true, local: true, plugin: !!c })
      return
    }
    if (path === '/v1/tickets/act') {
      ensure(req.method === 'POST', '仅限岗位调用', 403)
      send(await consumeTicket(req.headers.authorization, await body(req, 2048)))
      return
    }
    if (path === '/v1/rules/evaluate') {
      ensure(req.method === 'POST', '仅限岗位调用', 403)
      send(await consume(req.headers.authorization, await body(req, 2048)))
      return
    }
    const internal = req.headers.authorization === 'Bearer ' + token
    const client = !!req.headers.authorization && !internal
    if (client) ensure(path.startsWith('/v1/') && !read, '此应用仅可读取授权事实', 403)
    ensure(
      read || (req.method === 'POST' && (internal || client || req.headers.origin === base)),
      '需要同源请求',
      403,
    )
    const cookie = req.headers.cookie?.match(/(?:^|;\s*)studio=([a-f0-9-]+)/)?.[1]
    let session = cookie ?? ''
    if (!internal && !client && !sessions.has(session)) {
      ensure(read && path === '/api/state', '会话已过期，请刷新', 401)
      session = randomUUID()
      if (sessions.size >= 250) sessions.delete(sessions.keys().next().value!)
      sessions.set(session, { id: roles.owner, role: 'owner' })
      res.setHeader('Set-Cookie', 'studio=' + session + '; HttpOnly; SameSite=Strict; Path=/')
    }
    let a = internal ? service : sessions.get(session)!
    const s = sid.parse(url.searchParams.get('space') ?? 'haohu')
    if (read && path === '/api/state' && !internal) {
      const access = await authority(db, s)
      const live = s === 'haohu' && c && a.role !== 'viewer' ? await roster(c).catch(() => []) : []
      const mayReview =
        !a.post ||
        !!(
          c &&
          live.some((p) => p.role === a.post && p.board) &&
          (!access || access.company === c.companyId) &&
          locallyAllowed(access, a.post, 'review', 'native')
        )
      const workspaces = await db`select id,title from spaces order by created_at`
      const data = await db.begin('isolation level repeatable read read only', async (tx) => {
        const baseState = await readState(tx, s, a.post ? { ...a, role: 'viewer' } : a)
        const scenarios = await tx`select * from scenarios where space=${s} order by code`
        const pinned = z.uuid().safeParse(url.searchParams.get('case'))
        const runs =
          a.role === 'viewer' || !mayReview
            ? []
            : (await listRuns(tx, s, pinned.data))
                .filter((r) => !a.post || r.recovery?.plan?.reviewer === a.post)
                .map((r) =>
                  a.post
                    ? {
                        ...r,
                        proofIssues: r.proofIssues.filter((t) => t.review_post === a.post),
                        supplements: r.supplements.filter((t) => t.review_post === a.post),
                      }
                    : a.role === 'reviewer'
                      ? { ...r, supplements: r.supplements.map((t) => ({ ...t, proof: null })) }
                      : r,
                )
        const [bStats] =
          a.role === 'viewer'
            ? [{ active: 0, total: 0 }]
            : await tx`select count(*) filter (where valid_until > now())::int as active, count(*)::int as total from bindings where space=${s}`
        return { ...baseState, scenarios, runs, bStats }
      })
      const integration =
        s === 'haohu' && c && a.role !== 'viewer'
          ? {
              ...c,
              online: await available(c),
              roster: live.map((p) => ({
                ...p,
                alias: access?.config?.posts.find((k) => k.key === p.role)?.title,
                review: p.board && locallyAllowed(access, p.role, 'review', 'native'),
                handle: p.board && locallyAllowed(access, p.role, 'handle', 'native'),
                agentHandle: p.agent && locallyAllowed(access, p.role, 'handle', 'agent'),
                escalate: p.board && locallyAllowed(access, p.role, 'escalate', 'native'),
                agentEscalate: p.agent && locallyAllowed(access, p.role, 'escalate', 'agent'),
                transfer: p.board && locallyAllowed(access, p.role, 'transfer', 'native'),
                agentTransfer: p.agent && locallyAllowed(access, p.role, 'transfer', 'agent'),
              })),
            }
          : null
      const apps = a.role === 'owner' ? await listApps(s) : []
      const { bStats, ...rest } = data
      send({
        ...rest,
        workspaces,
        actor: a,
        integration,
        platform: {
          bindingsActive: bStats.active,
          bindingsTotal: bStats.total,
          apps,
        },
      })
      return
    }
    if (read && (path === '/api/vouchers/file' || path === '/api/vouchers/preview') && !internal && !client) {
      ensure(c && s === 'haohu', '仅限皓湖联调空间', 403)
      if (a.post) {
        await allow(c, 'native', a.post)
        await requireDuty(db, s, a.post, 'review', 'native', c.companyId)
      }
      const preview = path.endsWith('/preview')
      const file = await downloadFile(db, s, c, a, url.searchParams.get('id'), preview)
      if (preview) {
        const type = fileType(file.name, file.content)
        if (type === 'xlsx') send({ lines: file.lines })
        else {
          const image =
            type === 'pdf'
              ? await renderPDF(
                  file.content,
                  z.coerce
                    .number()
                    .int()
                    .min(1)
                    .max(6)
                    .parse(url.searchParams.get('page') ?? 1),
                )
              : file.content
          res.writeHead(200, { 'Content-Type': type === 'jpg' || type === 'jpeg' ? 'image/jpeg' : 'image/png' })
          res.end(image)
        }
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition':
          "attachment; filename*=UTF-8''" + encodeURIComponent(file.name).replaceAll("'", '%27'),
      })
      res.end(file.content)
      return
    }
    if (read && a?.post) throw new Problem(403, '请切换到资料审核员查看配置')
    if (read && path === '/api/rules/state' && !internal && !client) {
      send({
        ...(await ruleState(db, s, a, url.searchParams.get('rev') ?? undefined)),
        catalog: c && s === 'haohu' ? routingCatalog(c) : null,
      })
      return
    }
    if (read && path === '/api/modeling/state' && !internal && !client) {
      send(await modelingState(db, s, a, url.searchParams.get('id') ?? undefined))
      return
    }
    ensure(!read, '找不到该入口', 404)
    const maxBytes =
      ['/api/vouchers/inspect', '/api/vouchers/trial', '/api/vouchers/import-ledger'].includes(path) &&
      a?.role === 'owner'
        ? 7050000
        : path === '/api/modeling/extract' && a?.role === 'owner'
          ? 11200000
          : path === '/api/modeling/review' && a?.role === 'reviewer'
            ? 1500000
            : 256000
    const x = await body(req, maxBytes)
    if (client) a = await application(req.headers.authorization!, s, x)
    const queries: Record<string, typeof resolve | typeof check | typeof openEvidence> = {
      '/v1/resolve': resolve,
      '/v1/bindings/check': check,
      '/v1/evidence/open': openEvidence,
    }
    if (Object.hasOwn(queries, path)) {
      send(
        await db.begin(async (tx) => {
          if (internal) a = await authorize(tx, s, x, c)
          return await queries[path](tx, s, a, x)
        }),
      )
      return
    }
    ensure(!internal && !client, '服务无管理权限', 403)
    if (path === '/api/identity') {
      const position = roleCode.optional().parse(x.post)
      const role = z.enum(['owner', 'reviewer', 'viewer']).parse(x.role)
      if (position) {
        ensure(c && s === 'haohu' && role === 'reviewer', '审核岗位用于补证与工单办理', 403)
        await allow(c, 'native', position)
        const access = await authority(db, s)
        ensure(
          (!access || access.company === c.companyId) &&
            (locallyAllowed(access, position, 'review', 'native') ||
              locallyAllowed(access, position, 'handle', 'native')),
          '未获本工作区岗位权限',
          403,
        )
        const name =
          ({ care: '售后', finance: '财务', logistics: '物流', ops: '运营' } as Record<string, string>)[
            position
          ] ?? position
        sessions.set(session, { id: name + '复核员', role, post: position })
      } else sessions.set(session, { id: roles[role], role })
      send({ role })
      return
    }
    ensure(a.role !== 'viewer', '当前为只读身份', 403)
    if (path.startsWith('/api/org/')) {
      send(await organization(db, s, a, s === 'haohu' ? c : null, path.slice('/api/org/'.length), x))
      return
    }
    if (path.startsWith('/api/dispatch/')) {
      send(await dispatch(db, s, a, c, path.slice('/api/dispatch/'.length), x))
      return
    }
    if (path === '/api/vouchers/resolve') {
      ensure(c && s === 'haohu' && a.role === 'reviewer' && a.post, '请切换到指定复核岗', 403)
      await allow(c, 'native', a.post)
      await requireDuty(db, s, a.post, 'review', 'native', c.companyId)
      send(await resolveIssue(db, s, c, a, x))
      return
    }
    ensure(!a.post || path === '/api/supplements/review', '本岗位只可复核对应补证和办理工单', 403)
    if (/^\/api\/rules\/(draft|simulate|submit|review|publish|probe)$/.test(path)) {
      send(await editRules(db, s, a, path.slice('/api/rules/'.length), x, c))
      return
    }
    if (/^\/api\/vouchers\/(catalog|trial-state|sample-ledger|import-ledger|template|trial)$/.test(path)) {
      send(await configCommand(db, s, a, path.slice('/api/vouchers/'.length), x))
      return
    }
    if (/^\/api\/ops\/(overview|badge|detail|drill|ack|compensate|replay)$/.test(path)) {
      send(await operations(db, s, a, c, path.slice('/api/ops/'.length), x))
      return
    }
    if (/^\/api\/feeds\/(preview|create|sync|pause|resume)$/.test(path)) {
      send(await feedCommand(db, s, a, path.slice('/api/feeds/'.length), x))
      return
    }
    if (path === '/api/modeling/extract') {
      send(await createJob(db, s, a, x))
      return
    }
    if (path === '/api/modeling/review' || path === '/api/modeling/publish') {
      send(await changeJob(db, s, a, x, path.endsWith('/review') ? 'review' : 'publish'))
      return
    }
    if (path === '/api/import/preview') {
      send(await previewCsv(db, s, a, x))
      return
    }
    if (path === '/api/native/prepare') {
      send(await prepare(db, c, s, a, x.scenario))
      return
    }
    if (path === '/api/vouchers/inspect' || path === '/api/vouchers/example') {
      ensure(c && s === 'haohu' && a.role === 'owner', '仅限皓湖案件办理人', 403)
      send(path.endsWith('/inspect') ? await inspectFile(db, s, c, a, x) : await exampleFile(db, s, c, a, x))
      return
    }
    if (path === '/api/supplements/submit' || path === '/api/supplements/review') {
      ensure(c && s === 'haohu' && (await available(c)), '智脉演练实例不可用', 403)
      if (path.endsWith('/submit')) send(await submitSupplement(db, s, c, a, x))
      else {
        ensure(a.role === 'reviewer', '需要独立审核补证', 403)
        if (a.post) {
          await allow(c, 'native', a.post)
          await requireDuty(db, s, a.post, 'review', 'native', c.companyId)
        }
        const vote = decision.parse(x)
        if (vote.accept) send(await processRun(db, s, a, {}, c, resolver, undefined, vote))
        else
          send(
            await db.begin(async (tx) => {
              await lock(tx, s)
              const { p } = await decideSupplement(tx, s, c, a, vote)
              return { id: p.id, state: p.state }
            }),
          )
      }
      return
    }
    if (path === '/api/confirm') {
      send(await processRun(db, s, a, {}, c, resolver, x))
      return
    }
    if (path === '/api/runs') {
      send(await processRun(db, s, a, x, c, resolver))
      return
    }
    send(
      await db.begin(async (tx) => {
        if (path === '/api/review') {
          const { id, ...decision } = x
          return decide(tx, s, a, z.uuid().parse(id), decision)
        }
        ensure(a.role === 'owner', '需要建模管理员权限', 403)
        if (path === '/api/workspaces') {
          const { id, title } = z.strictObject({ id: sid, title: text }).parse(x)
          await tx`insert into spaces(id,title) values(${id},${title})`
          await audit(tx, id, a.id, '创建工作区', title)
          return { id }
        }
        if (path === '/api/apps') {
          const { id, purpose } = z.strictObject({ id: sid, purpose: text }).parse(x)
          const row = await registerApp(id, s, purpose).catch((e: { code?: string }) => {
            if (e?.code === 'EEXIST') throw new Problem(409, '该应用标识已存在')
            throw e
          })
          await audit(tx, s, a.id, '签发应用凭证', row.id, { purpose: row.purpose })
          return {
            id: row.id,
            space: row.space,
            purpose: row.purpose,
            rev: row.rev,
            enabled: row.enabled,
            token: row.id + '.' + row.key,
          }
        }
        if (path === '/api/apps/disable') {
          const { id } = z.strictObject({ id: sid }).parse(x)
          await disableApp(id, s)
          await audit(tx, s, a.id, '停用应用凭证', id)
          return { id, enabled: false }
        }
        if (path === '/api/playground/resolve') {
          const guest: Actor = { id: 'playground/' + a.id, role: 'viewer', space: s }
          const resolved = await resolve(tx, s, guest, x)
          const verified = await check(tx, s, guest, {
            purpose: x.purpose,
            consumerRef: x.consumerRef,
            bindingId: resolved.bindingId,
            snapshotId: resolved.snapshotId,
          })
          return { resolved, verified }
        }
        if (path === '/api/model/draft' || path === '/api/model/publish')
          return saveModel(tx, s, a, x, path.endsWith('/publish'))
        if (path === '/api/objects') return addObject(tx, s, a, x)
        if (path === '/api/links') return addLink(tx, s, a, x)
        if (path === '/api/import') return importCsv(tx, s, a, x)
        if (path === '/api/sources') return submit(tx, s, a, x)
        throw new Problem(404, '找不到该入口')
      }),
    )
  } catch (err) {
    if (err instanceof Problem) send({ error: err.message }, err.status)
    else if (err instanceof z.ZodError)
      send({ error: '请检查输入字段 ' + err.issues.map((i) => i.path.join('.')).join('、') }, 400)
    else if ((err as { code?: string }).code === '23505') send({ error: '该标识或关系已存在' }, 409)
    else {
      console.error(err instanceof Error ? err.message : 'API exception')
      send({ error: '服务异常，请检查本机日志' }, 500)
    }
  }
})
app.listen(port, '127.0.0.1', () => console.log('Ontology Studio', base))
process.once('SIGTERM', () => {
  clearInterval(timer)
  clearInterval(dispatchTimer)
  clearInterval(orgTimer)
})
process.on('SIGTERM', () =>
  app.close(async () => {
    await db.end({ timeout: 3 })
    process.exit(0)
  }),
)

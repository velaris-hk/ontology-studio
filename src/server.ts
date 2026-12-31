import {displayTerms} from './semantics.ts'
import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { caseGuidance, recordFeedback } from './knowledge-runs.ts'
import { assignments } from './objectives.ts'
import { startSemanticPatrol } from './semantic-worker.ts'
import { startPatrol } from './objective-worker.ts'
import { desk } from './workspace.ts'
import { founder } from './founder.ts'
import { workbench } from './foundry-workbench.ts'
import { startBot } from './job-feishu.ts'
import { startDelivery } from './job-outbox.ts'
import { delegate } from './job-grants.ts'
import { jobSettings } from './job-settings.ts'
import { jobStreams, startWorker } from './studio-worker.ts'
import { audience, supportsJobs } from './studio-jobs.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import {
  accessCommand,
  activity,
  authenticate,
  initialWorkspace,
  bootstrapSpace,
  principal,
  signout,
  spacesFor,
  switchProfile,
  type Access,
} from './access.ts'
import { center } from './config-center.ts'
import { receivePlan } from './access-plan.ts'
import { checkRequest, checkRows, selectState, visibleTickets } from './permissions.ts'
import { restricted } from '../examples/access.ts'
import { organization, scheduleDirectory } from './organization.ts'
import { authority, locallyAllowed, requireDuty } from './org-access.ts'
import { dispatch, scheduleDispatch } from './dispatch.ts'
import { consumeTicket } from './ticket-gateway.ts'
import { fileType, renderPDF } from './recognition.ts'
import { operations } from './operations.ts'
import { feedCommand, schedule } from './feeds.ts'
import { governance, startInspections } from './governance.ts'
import { runtime } from './runtime.ts'
import { startTrace } from './runtime-metrics.ts'
import { partnerLimits } from './partner-limits.ts'
import { developer } from './developer.ts'
import { tuning } from './tuning.ts'
import { flowTasks, startFlowTasks } from './flow-tasks.ts'
import { autonomous } from './autonomous.ts'
import { market, publishRelease, partnerSandbox } from './market.ts'
import { compositions } from './compositions.ts'
import { modules } from './modules.ts'
import { configCommand } from './proof-config.ts'
import { inspectFile, exampleFile, downloadFile, resolveIssue } from './proof-store.ts'
import { decision, decideSupplement, submitSupplement, recoverHolds } from './supplements.ts'
import { lock } from './catalog.ts'
import { routingCatalog } from './routing.ts'
import { consume } from './rule-gateway.ts'
import { editRules, ruleState } from './rulebook.ts'
import { createJob, changeJob, modelingState, recoverJobs } from './modeling.ts'
import { withLanguage } from './response-language.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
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
import { startSpace } from './starter.ts'
import { createPasswordLogin, PasswordLoginError } from './jeecg-password.mjs'
import { receiveRd, rdAuthorized } from './rd-bridge.ts'
import { managed, exchangeHeaders, checkSelection, verify } from '../integrations/jeecg/identity.ts'
import { assertInstallation, home as managedHome, prepareWorkspace } from '../integrations/jeecg/workspace.ts'

ensure(managed || process.env.LOCAL_STUDIO === '1', '仅支持本机开发模式，请使用 scripts/local.py')
const port = Number(process.env.PORT ?? 39850)
const base = 'http://127.0.0.1:' + port
const db = pool(),
  c = connection()
const passwordLogin = managed && createPasswordLogin(managed.backend, managed.tenant)
const browserOrigin = process.env.STUDIO_CLOUD_ORIGIN ?? base
if (!managed && (process.env.STUDIO_CLOUD_ORIGIN || process.env.STUDIO_CLOUD_STACK_ID)) {
  ensure(
    c &&
      process.env.STUDIO_CLOUD_STACK_ID?.trim() &&
      browserOrigin.startsWith('https://') &&
      new URL(browserOrigin).origin === browserOrigin,
    '请核对云端网关域名、租户及智脉绑定',
  )
}
if (managed) await assertInstallation(db, managed.issuer)
await migrate(db)
const home = managed ? managedHome : await startSpace(db, !!c)
await recoverJobs(db)
const timer = schedule(db)
const dispatchTimer = scheduleDispatch(db, c)
const orgTimer = scheduleDirectory(db, c)
await db`update runs set state='error',error='服务重启，回执待人工核对',changed_at=now() where state='running'`

if (c) await recoverHolds(db, c)
const streams = await jobStreams(db)
const stopInspections = startInspections(db, c)
const stopFlowTasks = startFlowTasks(db, c, process.env.STUDIO_WORKER_SPACE)
const stopJobs = startWorker(db, c)
const stopPatrol = startPatrol(db, c)
const stopSemanticPatrol = startSemanticPatrol(db, c)
const taskBot = await startBot(db, c)
const stopDelivery = startDelivery(db, c, taskBot)
const token = randomUUID()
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
async function handleRequest(req: IncomingMessage, res: ServerResponse) {
  let active: Access | undefined
  let currentSpace = ''
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; form-action 'self'" +
      (managed ? "; img-src 'self' data:" : ''),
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
    const direct = path === '/organization/login' || path === '/organization/captcha'
    if (managed && passwordLogin && (direct || path === '/organization/session')) {
      let proof: string
      if (direct) {
        ensure(
          req.method === 'POST' && req.headers.origin === managed.origin &&
            (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin') &&
            !url.search && !req.headers['x-access-token'] && !req.headers.authorization,
          '需要同源请求',
          403,
        )
        const input = await body(req, 8192)
        if (path === '/organization/captcha') {
          ensure(Object.keys(input).length === 0, '请重新获取验证码', 400)
          send(await passwordLogin.captcha())
          return
        }
        proof = await passwordLogin.login(input)
      } else {
        const exchanged = exchangeHeaders(managed, req, res)
        if (exchanged === null) {
          res.writeHead(204)
          res.end()
          return
        }
        checkSelection(managed, await body(req, 1024))
        proof = exchanged
      }
      signout(req, res)
      try {
        const identity = await verify(managed, proof)
        await prepareWorkspace(db, identity)
        const spaces = await spacesFor(db, identity)
        ensure(spaces.length, '当前账号未分配组织空间', 403)
        const initial = spaces.find((item) => item.id === home)?.id ?? spaces[0].id
        await authenticate(db, c, initial, req, res, true, true, { identity, token: proof, direct })
      } catch (error) {
        if (direct) await passwordLogin.revoke(proof)
        throw error
      }
      send({ ok: true })
      return
    }
    // Only the empty shell may be reached by navigation from the directory.
    const entry = managed && read && path === '/' && req.headers['sec-fetch-mode'] === 'navigate'
    // Separate, opt-in machine receipt ingress. No browser cookie, arbitrary workspace,
    // model instruction, or caller-supplied origin is accepted.
    if (path === '/v1/rd/receipt') {
      ensure(managed && process.env.STUDIO_RD_PROJECT && process.env.STUDIO_RD_SPACE &&
        req.method === 'POST' && !req.headers.origin && !req.headers.cookie &&
        rdAuthorized(req.headers.authorization, process.env.STUDIO_RD_SECRET), '研发接入未配置或未授权', 403)
      const scope = {space: sid.parse(process.env.STUDIO_RD_SPACE), company: managed.company,
        issuer: managed.issuer, project: z.uuid().parse(process.env.STUDIO_RD_PROJECT)}
      send(await receiveRd(db, scope, await body(req, 24000)))
      return
    }
    if (managed && path.startsWith('/v1/'))
      ensure(req.headers.authorization === 'Bearer ' + token, '未开放外部调用', 403)
    ensure(!req.headers.origin || req.headers.origin === browserOrigin, '请求来源无效', 403)
    ensure(entry || !['cross-site', 'same-site'].includes(String(req.headers['sec-fetch-site'])), '不接受跨站访问', 403)
    if (read && Object.hasOwn(assets, path)) {
      const [name, mime] = assets[path]
      const file = await readFile(new URL('../dist/' + name, import.meta.url))
      res.writeHead(200, { 'content-type': mime + ';charset=utf-8' })
      res.end(file)
      return
    }
    if (read && path === '/api/health') {
      send({ ok: true, local: !managed, plugin: !!c, passwordLogin: !!passwordLogin, login: browserOrigin === base ? c?.origin : undefined })
      return
    }
    if (path === '/v1/market/sandbox') {
      ensure(req.method === 'POST', '请提交已签名的样本', 403)
      send(await partnerSandbox(await body(req, 3000000)))
      return
    }
    if (path === '/v1/market/releases') {
      ensure(req.method === 'POST', '请提交已签名的版本', 403)
      send(await publishRelease(db, await body(req, 3000000)), 201)
      return
    }
    if (path === '/v1/access/plans') {
      ensure(req.method === 'POST', '仅允许提交提案', 403)
      send(receivePlan(req.headers.authorization, await body(req, 24000)), 202)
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
      read || (req.method === 'POST' && (internal || client || req.headers.origin === browserOrigin)),
      '需要同源请求',
      403,
    )
    const s = sid.parse(url.searchParams.get('space') ?? initialWorkspace(req) ?? home)
    currentSpace = s
    if (!internal && !client) {
      if (!read && path === '/api/access/signout') {
        const token = signout(req, res)
        if (token && passwordLogin) await passwordLogin.revoke(token)
        send({ signedOut: true })
        return
      }
      if (!read && path === '/api/access/signin') {
        ensure(!managed, '请登录本体工作台', 401)
        const spaces = await spacesFor(db, await principal(c, req.headers.cookie, req.headers))
        ensure(spaces.length, '当前账号未分配组织空间', 403)
        signout(req, res)
        await authenticate(
          db,
          c,
          spaces.find((item) => item.id === s)?.id ?? spaces[0].id,
          req,
          res,
          true,
          true,
        )
        send({ spaces })
        return
      }
      if (read && path === '/api/center/job-stream') req.headers['x-studio-passive'] = '1'
      active = await authenticate(db, c, s, req, res, read && path === '/api/state')
      if (read && path === '/api/access/session') {
        const { subject, version, current } = active.view
        send({ subject, version, profile: current.key })
        return
      }
      if (read) checkRequest(active.view.current, path)
      if (read && path === '/api/center/job-stream') {
        ensure(supportsJobs(active), '无权订阅任务进度', 403)
        streams.subscribe(res, audience(s, active))
        return
      }
    }
    let a = active?.actor ?? service
    if (read && path === '/api/state' && active) {
      const user = active
      const access = await authority(db, s)
      const live = s === pilotSpace && c && a.role !== 'viewer' ? await roster(c).catch(() => []) : []
      const mayReview =
        !a.post ||
        !!(
          c &&
          live.some((p) => p.role === a.post && p.board) &&
          (!access || access.company === c.companyId) &&
          locallyAllowed(access, a.post, 'review', 'native')
        )
      const workspaces = user.spaces
      const data = await db.begin('isolation level repeatable read read only', async (tx) => {
        const baseState = await readState(
          tx,
          s,
          a.post || restricted(user.view.current) || user.view.current.key === 'operator'
            ? { ...a, role: 'viewer' }
            : a,
        )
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
        const scoped = selectState(user.view.current, baseState, scenarios, runs)
        const guidance = await caseGuidance(tx, s, user, scoped.runs)
        const terms=await displayTerms(tx,s,user.identity.issuer,user.view.current,{
          model:scoped.releases[0]?.definition ?? {types:[],links:[]},rev:scoped.space.model_rev,rows:scoped.objects.map(o=>({kind:o.kind})),
        })
        return { ...scoped, terms, runs: scoped.runs.map((r) => ({ ...r, guidance: guidance.get(r.id) })), bStats }
      })
      const integration =
        s === pilotSpace && c && a.role !== 'viewer'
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
      const platform = user.view.current.menus.includes('platform')
      const apps = a.role === 'owner' && platform ? await listApps(s) : []
      const { bStats, ...rest } = data
      send({
        ...rest,
        workspaces,
        pilot: s === pilotSpace,
        actor: a,
        access: user.view,
        integration:
          integration && user.view.current.key !== 'owner'
            ? {
                name: integration.name,
                prefix: integration.prefix,
                version: integration.version,
                origin: integration.origin,
                online: integration.online,
                steps: integration.steps,
                roster: integration.roster.map(({ id, ...p }) => p),
              }
            : integration,
        platform: {
          bindingsActive: platform ? bStats.active : 0,
          bindingsTotal: platform ? bStats.total : 0,
          apps,
        },
      })
      return
    }
    if (read && (path === '/api/vouchers/file' || path === '/api/vouchers/preview') && !internal && !client) {
      ensure(c && s === pilotSpace, '仅限皓湖联调空间', 403)
      if (a.post) {
        await allow(c, 'native', a.post)
        await requireDuty(db, s, a.post, 'review', 'native', c.companyId)
      }
      await checkRows(db, s, active!.view.current, path, { id: url.searchParams.get('id') })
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
        catalog: c && s === pilotSpace ? routingCatalog(c) : null,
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
        : [
              '/api/compositions',
              '/api/compose-ai',
              '/api/flow-tasks',
              '/api/developer',
              '/api/modules',
              '/api/modeling/extract',
              '/api/workspace',
              '/api/center/discover',
              '/api/center/foundry',
            ].includes(path) && a?.role === 'owner'
          ? 11200000
          : path === '/api/modeling/review' && a?.role === 'reviewer'
            ? 1500000
            : 256000
    const x = await body(req, maxBytes)
    if (client) a = await application(req.headers.authorization!, s, x)
    if (active) {
      checkRequest(active.view.current, path, x)
      await checkRows(db, s, active.view.current, path, x)
    }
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
    ensure(active, '请重新登录', 401)
    const user = active
    if (path === '/api/runtime') {
      send(await runtime(db, s, user, x))
      return
    }
    const traced = <T>(work: () => Promise<T>) => {
      if (x.action === 'status') return work()
      const trace = randomUUID()
      res.setHeader('X-Studio-Trace-Id', trace)
      const label = path.startsWith('/api/center/')
        ? 'center'
        : path.startsWith('/api/access/')
          ? 'access'
          : path.slice(5)
      const operation =
        label === 'compositions' &&
        typeof x.action === 'string' &&
        ['validate', 'save', 'submit', 'withdraw', 'review', 'prepare', 'simulate', 'run', 'stage'].includes(
          x.action,
        )
          ? 'flow-' + x.action
          : label
      return startTrace(db, s, user.identity.issuer, 'request', operation, work, trace)
    }
    if (path === '/api/governance') {
      send(await traced(() => governance(db, s, user, x, s === pilotSpace ? c : null)))
      return
    }
    if (path === '/api/limits') {
      send(await partnerLimits(db, s, user, x))
      return
    }
    if (path === '/api/developer') {
      send(await traced(() => developer(db, s, user, x)))
      return
    }
    if (path === '/api/tuning') {
      send(await traced(() => tuning(db, s, user, x, s === pilotSpace ? c : null)))
      return
    }
    if (path === '/api/flow-tasks') {
      send(await flowTasks(db, s, user, x))
      return
    }
    if (path === '/api/compose-ai') {
      send(await traced(() => autonomous(db, s, user, x, s === pilotSpace ? c : null)))
      return
    }
    if (path === '/api/market') {
      send(await traced(() => market(db, s, user, x)))
      return
    }
    if (path === '/api/compositions') {
      send(await traced(() => compositions(db, s, user, x, s === pilotSpace ? c : null)))
      return
    }
    if (path === '/api/modules') {
      send(await traced(() => modules(db, s, user, x)))
      return
    }
    if (path === '/api/identity') {
      const post = user.view.choices.find((p) => p.key === (x.profile ?? x.post ?? x.role))?.post
      if (post) {
        ensure(c && s === pilotSpace, '该岗位需要智脉连接', 403)
        await allow(c, 'native', post)
        const access = await authority(db, s)
        ensure(
          (!access || access.company === c.companyId) &&
            (locallyAllowed(access, post, 'review', 'native') ||
              locallyAllowed(access, post, 'handle', 'native')),
          '岗位未授权',
          403,
        )
      }
      send(await switchProfile(db, s, user, x))
      return
    }
    if (path === '/api/objective-tasks') {
      ensure(active, '请登录工作室', 403)
      send(await assignments(db, s, active, x))
      return
    }
    if (path === '/api/workspace') {
      ensure(active, '请登录工作室', 403)
      send(await traced(() => desk(db, s, user, x)))
      return
    }
    ensure(a.role !== 'viewer', '当前为只读身份', 403)
    if (path === '/api/center/founder') {
      send(await traced(() => founder(db, s, user, s === pilotSpace ? c : null, x)))
      return
    }
    if (path === '/api/center/foundry') {
      send(await traced(() => workbench(db, s, user, x)))
      return
    }
    if (path === '/api/center/communication') {
      send(await jobSettings(db, s, user, taskBot, x))
      return
    }
    if (path === '/api/center/delegate') {
      send(await delegate(db, c, s, user, x))
      return
    }
    if (path.startsWith('/api/center/')) {
      send(
        await traced(() =>
          center(db, s, user, s === pilotSpace ? c : null, path.slice('/api/center/'.length), x),
        ),
      )
      return
    }
    if (path.startsWith('/api/access/')) {
      send(await traced(() => accessCommand(db, s, user, path.slice('/api/access/'.length), x)))
      return
    }
    if (path.startsWith('/api/org/')) {
      if (managed) {
        ensure(user.view.current.key === 'owner' && path === '/api/org/overview', '请到 JeecgBoot 管理组织和成员', 403)
        send({ connected: true, managed: managed.login, live: user.identity.directory })
        return
      }
      send(await organization(db, s, a, s === pilotSpace ? c : null, path.slice('/api/org/'.length), x))
      return
    }
    if (path.startsWith('/api/dispatch/')) {
      const result = await dispatch(db, s, a, c, path.slice('/api/dispatch/'.length), x)
      if ('tickets' in result && restricted(user.view.current)) {
        const ids = await visibleTickets(db, s, user.view.current)
        send({
          tickets: result.tickets.filter((t) => ids.has(t.id)),
          channels: [],
          policies: [],
          feeds: [],
          log: [],
        })
      } else send(result)
      return
    }
    if (path === '/api/vouchers/resolve') {
      ensure(c && s === pilotSpace && a.role === 'reviewer' && a.post, '请切换到指定复核岗', 403)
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
      send(await traced(() => createJob(db, s, a, x)))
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
    if (path === '/api/knowledge/feedback') {
      send(await recordFeedback(db, s, user, x))
      return
    }
    if (path === '/api/native/prepare') {
      send(await prepare(db, c, s, a, x.scenario))
      return
    }
    if (path === '/api/vouchers/inspect' || path === '/api/vouchers/example') {
      ensure(c && s === pilotSpace && a.role === 'owner', '仅限皓湖案件办理人', 403)
      send(path.endsWith('/inspect') ? await inspectFile(db, s, c, a, x) : await exampleFile(db, s, c, a, x))
      return
    }
    if (path === '/api/supplements/submit' || path === '/api/supplements/review') {
      ensure(c && s === pilotSpace && (await available(c)), '智脉演练实例不可用', 403)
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
      send(await processRun(db, s, a, x, c, resolver, undefined, undefined, user))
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
          const { id, title, sandboxReview } = z
            .strictObject({ id: sid, title: text, sandboxReview: z.literal('on').optional() })
            .parse(x)
          ensure(id !== pilotSpace && id !== 'studio', '该标识由服务保留', 400)
          await tx`insert into spaces(id,title) values(${id},${title})`
          await bootstrapSpace(tx, id, user, !!sandboxReview)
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
    if (err instanceof PasswordLoginError) {
      send({ error: err.message }, err.status)
    } else if (err instanceof Problem) {
      if (!active && currentSpace && [401, 403, 503].includes(err.status))
        res.setHeader('X-Studio-Session', 'locked')
      if (active && err.status === 403)
        await activity(
          db,
          currentSpace,
          active.identity,
          active.view.current.key,
          '拒绝 · ' + (req.url ?? '').split('?')[0].slice(0, 80),
        ).catch(() => {})
      send({ error: err.message }, err.status)
    } else if (err instanceof z.ZodError)
      send({ error: '请检查输入字段 ' + err.issues.map((i) => i.path.join('.')).join('、') }, 400)
    else if ((err as { code?: string }).code === '23505') send({ error: '该标识或关系已存在' }, 409)
    else {
      console.error(err instanceof Error ? err.message : 'API exception')
      send({ error: '服务异常，请检查本机日志' }, 500)
    }
  }
}
const app = createServer((req, res) =>
  withLanguage(req.headers['x-studio-language'], () => hostRequest.run({}, () => handleRequest(req, res))),
)
app.listen(port, '127.0.0.1', () => console.log('Ontology Studio', base))
let draining: Promise<void> | undefined
process.once('SIGTERM', () => {
  stopInspections()
  draining = stopFlowTasks()
  stopJobs()
  stopPatrol()
  stopSemanticPatrol()
  stopDelivery()
  taskBot?.close()
  streams.close()
  clearInterval(timer)
  clearInterval(dispatchTimer)
  clearInterval(orgTimer)
})
process.on('SIGTERM', () =>
  app.close(async () => {
    await draining
    await db.end({ timeout: 3 })
    process.exit(0)
  }),
)

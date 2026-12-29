import { managed, verify, type Identity } from '../integrations/jeecg/identity.ts'
import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { delegated, type Owner } from './job-grants.ts'
import { capabilities, toolNames, type Tool } from '../examples/workspace.ts'
import { z } from 'zod'
import { buildPlan, planCommands, planInput, modelReady, invite, collect } from './access-plan.ts'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { identify } from '../integrations/zhimai/session.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { readDirectory } from '../integrations/zhimai/directory.ts'
import { demoDirectory, type Directory, type Member } from '../examples/organization.ts'
import {
  actions,
  menus,
  templates,
  eligibleProfiles,
  firstPolicy,
  restricted,
  type AccessPolicy,
  type AccessView,
  type Profile,
} from '../examples/access.ts'
import { ensure, Problem, type Actor } from './shared.ts'
import { lock } from './catalog.ts'
import { writeIn, audit, type DB, type Pool } from './db.ts'

const field = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\p{C}]+$/u)
const keys = z
  .array(field)
  .max(512)
  .refine((a) => a.length === new Set(a).size)
const schema = z.strictObject({
  login: z.enum(['automatic', 'confirm']).default('automatic'),
  minutes: z.union([z.literal(15), z.literal(30), z.literal(60), z.literal(240), z.literal(480)]),
  profiles: z
    .array(
      z.strictObject({
        key: field,
        label: field,
        role: z.enum(['owner', 'reviewer', 'viewer']),
        post: field.optional(),
        tools: z
          .array(z.enum(Object.keys(toolNames) as [Tool, ...Tool[]]))
          .max(Object.keys(toolNames).length)
          .optional(),
        menus: z
          .array(z.enum(Object.keys(menus) as [keyof typeof menus]))
          .min(1)
          .max(32),
        actions: z.array(z.enum(Object.keys(actions) as [keyof typeof actions])).max(48),
        scope: z.enum(['all', 'orders']),
        orders: keys,
        entries: z
          .array(z.enum(['native', 'agent']))
          .min(1)
          .max(2),
      }),
    )
    .min(1)
    .max(504),
  mappings: z
    .array(z.strictObject({ member: field, profiles: keys }))
    .min(1)
    .max(5000),
})
type Principal = { issuer: string; directory: Directory; user: Member; mode: AccessView['mode'] }
type Session = {
  subject: string
  issuer: string
  selected: Map<string, string>
  last: number
  confirmed: boolean
}
export type Access = {
  identity: Principal
  actor: Actor
  view: AccessView
  session: Session
  policy: AccessPolicy
  spaces: { id: string; title: string }[]
}
const sessions = new Map<string, Session>()
// Keep the upstream token outside all serializable access records and job payloads.
const credentials = new WeakMap<Session, string>()
// Only a directly signed-in Studio session owns its upstream login.
const directSignins = new WeakSet<Session>()
const cookieName = managed ? '__Host-studio' : 'studio'
const setCookie = (res: ServerResponse, value: string) =>
  res.setHeader(
    'Set-Cookie',
    cookieName + '=' +
      value +
      '; HttpOnly; SameSite=Strict; Path=/' +
      (process.env.STUDIO_CLOUD_ORIGIN ? '; Secure' : ''),
  )
function sessionKey(raw?: string) {
  const cookies = (raw ?? '').split(';').map((s) => s.trim()).filter((s) => s.startsWith(cookieName + '='))
  return cookies.length === 1 ? cookies[0].slice(cookieName.length + 1) : ''
}
export const cookieId = (req: IncomingMessage) => sessionKey(req.headers.cookie)
export function initialWorkspace(req: IncomingMessage) {
  return managed ? sessions.get(cookieId(req))?.selected.keys().next().value : undefined
}
export function signout(req: IncomingMessage, res: ServerResponse) {
  const session = sessions.get(cookieId(req))
  sessions.delete(cookieId(req))
  setCookie(res, 'out')
  return session && directSignins.has(session) ? credentials.get(session) : undefined
}

export async function principal(
  c: Connection | null,
  raw?: string,
  headers?: IncomingMessage['headers'],
): Promise<Principal> {
  if (managed) {
    const key = sessionKey(raw)
    const session = sessions.get(key)
    const token = session && credentials.get(session)
    ensure(session && token, '请登录本体工作台', 401)
    try {
      const current = await verify(managed, token)
      ensure(current.issuer === session.issuer && current.user.key === session.subject &&
        sessions.get(key) === session, '组织账号已变更', 401)
      return current
    } catch (error) {
      if (error instanceof Problem && [401, 403].includes(error.status)) sessions.delete(key)
      throw error
    }
  }
  if (!c) {
    const directory = demoDirectory()
    return { directory, user: directory.members[0], issuer: 'demo', mode: 'demo' }
  }
  const { key, mode } = await identify(c, raw, headers)
  return fromDirectory(c, key, mode)
}
async function fromDirectory(c: Connection, key: string, mode: Principal['mode']): Promise<Principal> {
  const directory = await readDirectory(c).catch(() => {
    throw new Problem(503, '无法核对智脉组织授权，请稍后重试')
  })
  const user = directory.members.find((u) => u.key === key)
  ensure(user && user.status === 'active', '当前账户未获组织访问权限', 403)
  return { issuer: c.companyId, directory, user, mode }
}
const subset = (a: string[], b: string[]) => new Set(a).size === a.length && a.every((k) => b.includes(k))
export function validatePolicy(policy: AccessPolicy, identity: Principal, orders: string[]) {
  const { directory: d, user } = identity
  const options = templates(d)
  ensure(
    subset(
      policy.profiles.map((p) => p.key),
      options.map((p) => p.key),
    ),
    '未知或重复的岗位方案',
    400,
  )
  for (const p of policy.profiles) {
    const cap = options.find((t) => t.key === p.key)!
    ensure(
      p.role === cap.role &&
        p.post === cap.post &&
        p.label === cap.label &&
        subset(p.menus, cap.menus) &&
        subset(p.actions, cap.actions) &&
        subset(p.tools ?? [], capabilities(p.key)),
      '岗位权限超出可配置范围',
      400,
    )
    ensure(
      subset(p.entries, ['native', 'agent']) &&
        subset(p.orders, orders) &&
        (p.scope === 'all' ? p.orders.length === 0 : p.orders.length > 0),
      '请选择有效且不重复的业务范围',
      400,
    )
    if (p.key === 'owner')
      ensure(
        !restricted(p) && p.menus.length === cap.menus.length && p.actions.length === cap.actions.length,
        '保留完整的管理员恢复入口',
        400,
      )
    if (restricted(p))
      ensure(
        p.menus.every((k) => ['graph', 'runs', 'dispatch'].includes(k)),
        '限定数据时只能选择图谱、案件或工单',
        400,
      )
  }
  ensure(
    subset(
      policy.mappings.map((x) => x.member),
      d.members.map((x) => x.key),
    ),
    '成员已变更或存在重复映射',
    400,
  )
  for (const x of policy.mappings) {
    const m = d.members.find((t) => t.key === x.member)!
    ensure(
      subset(
        x.profiles,
        eligibleProfiles(policy, d, m).map((t) => t.key),
      ),
      '成员未获智脉岗位授权或已停用',
      400,
    )
    if (x.profiles.includes('owner'))
      ensure(['owner', 'admin'].includes(m.level), '仅上游组织管理员可管理访问策略', 400)
  }
  ensure(
    policy.mappings.some((x) => x.member === user.key && x.profiles.includes('owner')),
    '不能移除当前管理员的恢复权限',
    400,
  )
}
function options(policy: AccessPolicy, i: Principal) {
  return eligibleProfiles(policy, i.directory, i.user).filter(
    (p) => p.key !== 'owner' || (['owner', 'admin'].includes(i.user.level) && i.user.status === 'active'),
  )
}
async function workspaces(db: DB, i: Principal) {
  const rows = await db`select s.id,s.title,v.policy,v.version,v.issuer,o.company from spaces s
 left join org_directory o on o.space=s.id left join lateral
 (select * from access_versions where space=s.id order by version desc limit 1)v on true order by s.created_at`
  return rows.flatMap((row) => {
    // A host administrator cannot claim an unrelated or unprovisioned workspace.
    const bootstrap =
      row.id === pilotSpace &&
      ['admin', 'owner'].includes(i.user.level) &&
      (row.company
        ? row.company === i.issuer
        : i.user.local && (i.mode === 'demo' || i.mode === 'local_implicit'))
    if (row.issuer ? row.issuer !== i.issuer : !bootstrap) return []
    const policy: AccessPolicy =
      row.policy ?? firstPolicy(i.directory, i.user, row.id === pilotSpace || i.issuer === 'demo')
    // Pre-center policies have a complete owner menu from an earlier schema.
    const owner = policy.profiles.find((p) => p.key === 'owner')
    if (owner && !owner.menus.includes('center')) {
      owner.menus.push('center')
      const reader = policy.profiles.find((p) => p.key === 'reviewer')
      if (reader && !restricted(reader) && reader.actions.includes('check') && !reader.menus.includes('center'))
        reader.menus.push('center')
    }
    const profiles = options(policy, i)
    return profiles.length
      ? [{ id: String(row.id), title: String(row.title), version: row.version ?? 0, policy, profiles }]
      : []
  })
}
export async function spacesFor(db: DB, i: Principal) {
  return (await workspaces(db, i)).map(({ id, title }) => ({ id, title }))
}
function actor(p: Profile, i: Principal): Actor {
  const labels: Record<string, string> = {
    care: '售后复核员',
    logistics: '物流复核员',
    finance: '财务复核员',
    ops: '运营复核员',
  }
  // The trusted fixture simulates different people. Authenticated users retain one audit identity across profiles.
  const id = i.user.local ? (labels[p.key] ?? p.label) : '智脉成员-' + i.user.key
  return { role: p.role, id, ...(p.post ? { post: p.post } : {}) }
}
export async function activity(db: DB, s: string, i: Principal, p: string, event: string) {
  await db`insert into access_events(space,principal,profile,event)values(${s},${i.user.key},${p},${event})`
}

// Resolve the original principal and current effective grants from trusted sources on every claim.
// A job is never given a browser login, an upstream cookie or a publish operation.
export async function jobAccess(db: DB, c: Connection | null, s: string, grant: Owner): Promise<Access> {
  ensure(!grant.grant_id || c, '请恢复已授权的智脉实例', 403)
  const i =
    c && grant.grant_id
      ? await fromDirectory(c, grant.member, await delegated(db, c, s, grant))
      : await principal(c)
  ensure(
    (!!grant.grant_id || i.mode === 'demo' || i.mode === 'local_implicit') &&
      i.issuer === grant.issuer &&
      i.user.key === grant.member,
    '后台任务的组织或成员授权已变化',
    403,
  )
  const list = await workspaces(db, i)
  const active = list.find((w) => w.id === s)
  const current = active?.profiles.find((p) => p.key === 'owner')
  ensure(
    active && current && !restricted(current) && actor(current, i).id === grant.author,
    '后台任务的管理权限已撤销',
    403,
  )
  const session = {
    issuer: i.issuer,
    subject: i.user.key,
    selected: new Map([[s, current.key]]),
    last: Date.now(),
    confirmed: false,
  }
  return {
    identity: i,
    actor: actor(current, i),
    policy: active.policy,
    spaces: list.map(({ id, title }) => ({ id, title })),
    session,
    view: {
      subject: i.user.key,
      label: i.user.name,
      version: active.version,
      current,
      choices: [],
      mode: i.mode,
    },
  }
}

export async function authenticate(
  db: Pool,
  c: Connection | null,
  s: string,
  req: IncomingMessage,
  res: ServerResponse,
  initial: boolean,
  explicit = false,
  exchange?: { identity: Identity; token: string; direct?: boolean },
): Promise<Access> {
  const id = cookieId(req)
  ensure(explicit || id !== 'out', '已退出工作台，请重新登录', 401)
  let session = explicit ? undefined : sessions.get(id)
  ensure(session || initial, '会话已过期，请重新登录', 401)
  ensure(!exchange || (managed && explicit && exchange.identity.issuer === managed.issuer), '登录方式不匹配', 403)
  const i = exchange?.identity ?? await principal(c, req.headers.cookie, req.headers)
  if (session && (session.subject !== i.user.key || session.issuer !== i.issuer)) {
    signout(req, res)
    throw new Problem(401, '智脉账号已变更，请重新登录')
  }
  const list = await workspaces(db, i)
  const active = list.find((x) => x.id === s)
  if (managed && session && !list.length) signout(req, res)
  ensure(active, '此组织不可访问', 403)
  const { profiles, policy, version } = active
  ensure(policy.login !== 'confirm' || explicit || session?.confirmed, '请确认使用当前账号进入工作台', 401)
  if (session && Date.now() - session.last >= policy.minutes * 60000) {
    signout(req, res)
    throw new Problem(401, '会话已超时，请重新登录')
  }
  if (!session) {
    const token = randomUUID()
    session = {
      subject: i.user.key,
      issuer: i.issuer,
      selected: new Map(),
      last: Date.now(),
      confirmed: explicit,
    }
    if (sessions.size >= 500) sessions.delete(sessions.keys().next().value!)
    await activity(db, s, i, profiles[0].key, '登录')
    if (managed) {
      ensure(exchange, '请登录本体工作台', 401)
      credentials.set(session, exchange.token)
      if (exchange.direct) directSignins.add(session)
      sessions.delete(id)
    }
    sessions.set(token, session)
    setCookie(res, token)
  }
  const current = profiles.find((t) => t.key === (session!.selected.get(s) ?? profiles[0].key))
  if (managed && !current) signout(req, res)
  ensure(current, '当前映射已被撤销，请重新登录', 403)
  if (managed && !exchange) ensure(sessions.get(id) === session, '请重新登录组织账号', 401)
  if (req.headers['x-studio-passive'] !== '1') session.last = Date.now()
  session.selected.set(s, current.key)
  const view: AccessView = {
    version,
    subject: i.user.key,
    label: i.user.name,
    mode: i.mode,
    current,
    choices: profiles.map(({ key, label, role, post }) => ({ key, label, role, post })),
  }
  return {
    identity: i,
    actor: actor(current, i),
    view,
    session,
    policy,
    spaces: list.map(({ id, title }) => ({ id, title })),
  }
}
export async function switchProfile(db: DB, s: string, a: Access, input: unknown) {
  const x = z
    .strictObject({
      role: z.enum(['owner', 'reviewer', 'viewer']),
      post: field.optional(),
      profile: field.optional(),
    })
    .parse(input)
  const next = a.view.choices.find(
    (t) => t.key === (x.profile ?? x.post ?? x.role) && t.role === x.role && t.post === x.post,
  )
  ensure(next, '未获该身份或岗位授权', 403)
  await activity(db, s, a.identity, next.key, '切换身份')
  a.session.selected.set(s, next.key)
  return { role: next.role }
}
export async function bootstrapSpace(tx: DB, id: string, a: Access, sandboxReview = false) {
  const p = firstPolicy(a.identity.directory, a.identity.user, false)
  if (sandboxReview) {
    ensure(
      a.identity.user.local && ['demo', 'local_implicit'].includes(a.view.mode),
      '模拟审核仅适用于本机演练',
      403,
    )
    p.mappings[0].profiles.push('reviewer')
  }
  await tx`insert into access_versions(space,version,issuer,policy,author,reason)values(${id},1,${a.identity.issuer},${tx.json(p)},${a.actor.id},'创建独立组织空间')`
}
export async function accessCommand(
  db: Pool,
  s: string,
  a: Access,
  verb: string,
  input: unknown,
  transaction?: DB,
) {
  ensure(a.view.current.key === 'owner', '仅组织管理员可以配置访问策略', 403)
  const i = a.identity
  const reader = transaction ?? db
  if (verb === 'invite') return invite(a.session, s, a.view.version)
  if (verb === 'collect') return collect(a.session, s, a.view.version, input)
  if (verb === 'overview' || verb === 'plan') {
    const history =
      await reader`select version,reason,author,created_at from access_versions where space=${s} and issuer=${i.issuer} order by version desc limit 12`
    const events =
      await reader`select principal,profile,event,at from access_events where space=${s} order by seq desc limit 30`
    const profiles = templates(i.directory).map((t) => {
      const prev = a.policy.profiles.find((o) => o.key === t.key)
      return prev ? { ...prev, label: t.label } : t
    })
    const valid = { ...a.policy, profiles }
    const mappings = i.directory.members.map((m) => ({
      member: m.key,
      profiles: options(valid, { ...i, user: m }).map((p) => p.key),
    }))
    if (verb === 'plan') {
      const inputPlan = planInput.parse(input)
      ensure(inputPlan.previous === a.view.version, '权限版本已变更，请重新加载')
      const lines = await planCommands(inputPlan)
      const draft = buildPlan({ ...valid, mappings }, i.directory, lines)
      const policy = schema.parse(draft.policy)
      validatePolicy(
        policy,
        i,
        (await reader`select code from scenarios where space=${s}`).map((r) => r.code),
      )
      return { ...draft, policy, commands: lines, previous: a.view.version }
    }
    return {
      ai: modelReady(),
      history,
      events,
      version: a.view.version,
      directory: i.directory,
      policy: { ...valid, mappings },
      mode: i.mode,
      self: i.user.key,
    }
  }
  ensure(verb === 'publish', '未找到身份操作', 404)
  const { previous, policy, reason } = z
    .strictObject({ previous: z.number().int().nonnegative(), policy: schema, reason: field.min(3) })
    .parse(input)
  validatePolicy(
    policy,
    i,
    (await reader`select code from scenarios where space=${s}`).map((x) => x.code),
  )
  return writeIn(db, transaction, async (tx) => {
    await lock(tx, s)
    const [last] =
      await tx`select version,issuer from access_versions where space=${s} order by version desc limit 1`
    ensure(
      (last?.version ?? 0) === previous && previous === a.view.version && (!last || last.issuer === i.issuer),
      '配置已变更，请重新加载',
    )
    await tx`insert into access_versions(space,version,issuer,policy,author,reason)values(${s},${previous + 1},${i.issuer},${tx.json(policy)},${a.actor.id},${reason})`
    await activity(tx, s, i, a.view.current.key, '发布访问策略 V' + (previous + 1))
    await audit(tx, s, a.actor.id, '发布访问策略', s, { version: previous + 1 })
    return { version: previous + 1 }
  })
}

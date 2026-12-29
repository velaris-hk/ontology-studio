import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { memberKey, hostRequest } from '../zhimai/session.ts'
import { ensure, Problem } from '../../src/shared.ts'
import type { Directory, Member } from '../../examples/organization.ts'

export function settings(env: NodeJS.ProcessEnv) {
  const mode = env.STUDIO_AUTH
  if (!mode && !env.JEECG_URL && !env.ZM_TENANT && !env.ZM_COMPANY_ID) return null
  ensure(
    mode === 'jeecg' &&
      !env.LOCAL_STUDIO &&
      !env.ZHIMAI_ORIGIN &&
      !env.STUDIO_CLOUD_STACK_ID &&
      !env.STUDIO_STARTER,
    '禁止同时启用演练或其他身份源',
  )
  function address(value?: string, backend = false) {
    ensure(value && URL.canParse(value), '缺少组织服务地址')
    const u = new URL(value)
    ensure(
      !u.username &&
        !u.password &&
        !u.hash &&
        !u.search &&
        (u.protocol === 'https:' || (backend && u.protocol === 'http:' && u.hostname === '127.0.0.1')) &&
        (backend || u.origin === value),
      '请使用固定的 HTTPS 站点地址',
    )
    return u.href.replace(/\/$/, '')
  }
  const backend = address(env.JEECG_URL, true)
  const login = address(env.ZM_ORG_URL)
  const origin = address(env.STUDIO_CLOUD_ORIGIN)
  const tenant = Number(env.ZM_TENANT)
  const company = z.uuid().parse(env.ZM_COMPANY_ID).toLowerCase()
  ensure(
    login !== origin &&
      Number.isSafeInteger(tenant) &&
      tenant > 0 &&
      tenant <= 2147483647 &&
      String(tenant) === env.ZM_TENANT,
    '请检查组织与工作区配置',
  )
  const issuer = 'jeecg:' + memberKey(backend, company + ':' + tenant)
  return { backend, login, origin, tenant, company, issuer }
}
export const managed = settings(process.env)
type Config = NonNullable<typeof managed>
const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_.-]+$/)
const label = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\p{C}]+$/u)
const person = z.object({ id, name: label, departments: z.array(id).max(1000) })
const schema = z.object({
  success: z.literal(true),
  result: z.object({
    tenant: z.number().int().positive(),
    organization: label,
    me: person,
    admin: z.boolean(),
    administrators: z.array(id).max(5000),
    people: z.array(person).min(1).max(5000),
    departments: z.array(z.object({ id, name: label, parent: z.string().max(128).nullish() })).max(5000),
  }),
})
export type Identity = { directory: Directory; issuer: string; user: Member; mode: 'session' }
export function project(c: Config, input: unknown): Identity {
  const parsed = schema.safeParse(input)
  ensure(parsed.success, '请通过组织账号重新登录', 401)
  const d = parsed.data.result
  const admins = new Set(d.administrators)
  const people = new Set(d.people.map((p) => p.id))
  const parents = new Map(d.departments.map((u) => [u.id, u.parent]))
  ensure(
    d.tenant === c.tenant &&
      d.admin === admins.has(d.me.id) &&
      d.people.length === people.size &&
      people.has(d.me.id) &&
      d.departments.length === parents.size &&
      d.administrators.every((key) => people.has(key)) &&
      (d.admin || d.people.length === 1),
    '组织、成员或管理员授权不匹配',
    403,
  )
  const ref = (key: string) => memberKey(c.issuer, key)
  const dept = (key: string) => memberKey(c.issuer + ':department', key)
  const members = d.people.map((p) => {
    ensure(
      p.departments.every((k) => parents.has(k)),
      '组织部门无效',
      403,
    )
    return {
      key: ref(p.id),
      name: p.name,
      status: 'active',
      level: admins.has(p.id) ? 'admin' : 'member',
      local: false,
      permissions: [],
      roles: [],
      departments: p.departments.map(dept),
    }
  })
  const tree = d.departments.map(({ id, name, parent }) => {
    let depth = 0
    for (let p = parent; p && parents.has(p); p = parents.get(p))
      ensure(++depth <= 64 && p !== id, '组织层级无效', 403)
    return {
      key: dept(id),
      name,
      status: 'active',
      parent: parent && parents.has(parent) ? dept(parent) : null,
    }
  })
  const user = members.find((m) => m.key === ref(d.me.id))!
  const ctx = hostRequest.getStore()
  if (ctx) ctx.subject = user.key
  return {
    issuer: c.issuer,
    mode: 'session',
    user,
    directory: { source: 'zhimai', name: d.organization, members, positions: [], tree },
  }
}

// Only the pinned JeecgBoot service resolves the opaque token. Do not persist it with policies or jobs.
export async function verify(c: Config, token: string, request = fetch): Promise<Identity> {
  ensure(/^[^\s,;\x00-\x1f\x7f]{1,4096}$/.test(token), '组织登录无效', 401)
  try {
    const response = await request(c.backend + '/zhimai/directory/studio', {
      headers: { 'X-Access-Token': token, 'X-Tenant-Id': String(c.tenant) },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    ensure(response.status < 500, '组织服务暂时不可用', 503)
    ensure(response.ok, '组织会话已过期', 401)
    return project(c, await response.json())
  } catch (err) {
    if (err instanceof Problem) throw err
    throw new Problem(503, '无法核对组织授权，已暂停访问')
  }
}

export function exchangeHeaders(c: Config, req: IncomingMessage, res: ServerResponse) {
  ensure(req.headers.origin === c.login, '请求来源无效', 403)
  res.setHeader('Access-Control-Allow-Origin', c.login)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Methods', 'POST')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Access-Token')
  if (req.method === 'OPTIONS') return null
  const token = req.headers['x-access-token']
  ensure(req.method === 'POST' && typeof token === 'string' && token.length > 0, '请重新登录组织账号', 401)
  return token
}
export function checkSelection(c: Config, input: unknown) {
  ensure(z.strictObject({ tenant: z.literal(c.tenant) }).safeParse(input).success, '请先选择对应组织', 403)
}

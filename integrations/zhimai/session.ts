import type { IncomingHttpHeaders } from 'node:http'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { ensure, Problem } from '../../src/shared.ts'
import type { Connection } from './client.ts'

type Context = { bearer?: string; login?: Record<string, string>; subject?: string }
export const hostRequest = new AsyncLocalStorage<Context>()
export const memberKey = (company: string, id: string) =>
  createHash('sha256')
    .update(company + '\0' + id)
    .digest('hex')
    .slice(0, 24)
export function sessionCookie(raw: string | undefined) {
  const parts = (raw ?? '')
    .split(';')
    .map((x) => x.trim())
    .filter((x) => /^(?:__Secure-)?paperclip-[a-zA-Z0-9_-]{1,80}\.session_token=[^\s;,]{1,4096}$/.test(x))
  ensure(parts.length === 1, '请先登录当前智脉实例，并确保仅有一个有效实例会话', 401)
  return parts[0]
}
// Only the pinned host authenticates the tenant token. No cookie fallback on a cloud installation.
function cloudLogin(headers: IncomingHttpHeaders, stack: string) {
  const login: Record<string, string> = {}
  for (const suffix of [
    'tenant-token',
    'user-id',
    'user-email',
    'stack-id',
    'stack-role',
    'user-name',
    'paperclip-company-id',
    'paperclip-company-name',
  ]) {
    const key = 'x-paperclip-cloud-' + suffix
    const v = headers[key]
    if (v === undefined && ['user-name', 'paperclip-company-id', 'paperclip-company-name'].includes(suffix))
      continue
    ensure(
      typeof v === 'string' &&
        v.trim() &&
        v.length <= 4096 &&
        !/[\r\n]/.test(v) &&
        (!v.includes(',') || suffix.endsWith('name')),
      '需要可信网关提供完整的智脉云端身份',
      401,
    )
    login[key] = v
  }
  ensure(login['x-paperclip-cloud-stack-id'] === stack, '智脉云端租户不匹配', 403)
  return login
}
// The issuer comes from the installed connector. Never accept a URL or a user ID from a login request.
export async function identify(c: Connection, raw?: string, incoming: IncomingHttpHeaders = {}) {
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const r = await fetch(c.origin + '/api/' + path, {
      redirect: 'error',
      headers,
      signal: AbortSignal.timeout(6000),
    })
    ensure(r.ok, '智脉会话不可用，请重新登录', 401)
    return r.json()
  }
  try {
    const h = await get('health')
    const implicit = h.deploymentMode === 'local_trusted'
    ensure(
      h.commit === c.commit &&
        h.deploymentExposure === 'private' &&
        (implicit || h.deploymentMode === 'authenticated'),
      '智脉实例与已登记的连接不符',
      403,
    )
    const stack = process.env.STUDIO_CLOUD_STACK_ID
    ensure(!stack || !implicit, '云端委托需要已认证的智脉实例', 403)
    const login = stack ? cloudLogin(incoming, stack) : implicit ? undefined : { cookie: sessionCookie(raw) }
    const data = await get('auth/get-session', login)
    const id = data?.session?.userId
    ensure(
      typeof id === 'string' && id.length > 0 && id.length <= 256 && data?.user?.id === id,
      '智脉用户和会话不匹配',
      401,
    )
    const mode = (['local_implicit', 'session', 'cloud_tenant'] as const).find(
      (k) => data.session.id === 'paperclip:' + k + ':' + id,
    )
    ensure(
      mode &&
        (implicit
          ? mode === 'local_implicit' && id === 'local-board'
          : mode !== 'local_implicit' && id !== 'local-board'),
      '登录方式与智脉实例不匹配',
      401,
    )
    if (stack)
      ensure(mode === 'cloud_tenant' && id === login?.['x-paperclip-cloud-user-id'], '云端账户不匹配', 403)
    const key = memberKey(c.companyId, id)
    const ctx = hostRequest.getStore()
    if (ctx) {
      ctx.login = login
      ctx.subject = key
    }
    return { key, mode }
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem(503, '无法确认智脉登录状态，已暂停访问')
  }
}

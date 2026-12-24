import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { ensure, Problem } from '../../src/shared.ts'
import type { Connection } from './client.ts'

type Context = { cookie?: string; subject?: string }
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
// The issuer comes from the installed connector. Never accept a URL or a user ID from a login request.
export async function identify(c: Connection, raw?: string) {
  const get = async (path: string, cookie?: string) => {
    const r = await fetch(c.origin + '/api/' + path, {
      redirect: 'error',
      headers: cookie ? { cookie } : {},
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
    const cookie = implicit ? undefined : sessionCookie(raw)
    const data = await get('auth/get-session', cookie)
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
    const key = memberKey(c.companyId, id)
    const ctx = hostRequest.getStore()
    if (ctx) {
      ctx.cookie = cookie
      ctx.subject = key
    }
    return { key, mode }
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem(503, '无法确认智脉登录状态，已暂停访问')
  }
}

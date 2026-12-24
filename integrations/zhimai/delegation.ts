import { z } from 'zod'
import { hostRequest, memberKey } from './session.ts'
import type { Connection } from './client.ts'
import { ensure, Problem } from '../../src/shared.ts'

const key = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  token: z.string().min(12).max(4096),
  expiresAt: z.iso.datetime(),
})
async function host(c: Connection, path: string, method: string, token?: string, body?: object) {
  const ctx = hostRequest.getStore()
  ensure(token || ctx?.login, '需要智脉单点登录', 403)
  try {
    const res = await fetch(c.origin + '/api/' + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        origin: c.origin,
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : ctx!.login!),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    ensure(res.ok, '智脉拒绝任务委托，请检查授权', res.status >= 500 ? 503 : 403)
    return await res.json()
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem(503, '智脉委托服务暂时不可用')
  }
}
export async function verifyKey(c: Connection, member: string, id: string, token: string) {
  const user = await host(c, 'cli-auth/me', 'GET', token)
  ensure(
    user?.source === 'board_key' &&
      user.keyId === id &&
      typeof user.userId === 'string' &&
      memberKey(c.companyId, user.userId) === member &&
      Array.isArray(user.companyIds) &&
      user.companyIds.length === 1 &&
      user.companyIds[0] === c.companyId &&
      user.isInstanceAdmin === false,
    '委托的智脉成员或组织不匹配',
    403,
  )
}
export async function revokeKey(c: Connection, id: string) {
  const result = await host(c, 'board-api-keys/' + z.uuid().parse(id), 'DELETE')
  ensure(result?.ok && result.keyId === id, '智脉未确认撤销', 502)
}
export async function issueKey(c: Connection, member: string, hours: number) {
  ensure(hostRequest.getStore()?.subject === member, '单点登录账号已改变', 403)
  const end = Date.now() + hours * 3600000
  const raw = await host(c, 'board-api-keys', 'POST', undefined, {
    name: 'Ontology Studio · 后台任务',
    companyId: c.companyId,
    expiresAt: new Date(end).toISOString(),
  })
  try {
    const result = key.parse(raw)
    ensure(
      result.companyId === c.companyId &&
        Date.parse(result.expiresAt) <= end &&
        Date.parse(result.expiresAt) > Date.now(),
      '委托范围或期限无效',
      403,
    )
    await verifyKey(c, member, result.id, result.token)
    return result
  } catch (e) {
    if (z.uuid().safeParse(raw?.id).success) await revokeKey(c, raw.id).catch(() => {})
    throw e instanceof Problem ? e : new Problem(502, '智脉返回的委托无效')
  }
}

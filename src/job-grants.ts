import { z } from 'zod'
import type { Access } from './access.ts'
import { audit, type DB, type Pool } from './db.ts'
import { seal, unlock } from './local-secrets.ts'
import { ensure } from './shared.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import { issueKey, revokeKey, verifyKey } from '../integrations/zhimai/delegation.ts'
import { randomUUID } from 'node:crypto'
export type Owner = { issuer: string; member: string; author: string; grant_id?: string | null }
export const personal = (a: Access) => ['session', 'cloud_tenant'].includes(a.view.mode)
export const mine = (tx: DB, s: string, a: Access) =>
  tx`space=${s} and issuer=${a.identity.issuer} and member=${a.identity.user.key} and author=${a.actor.id}`
export async function grantStatus(db: DB, s: string, a: Access) {
  if (!personal(a)) return { required: false }
  const [row] =
    await db`select id,expires_at,expires_at>clock_timestamp() active from studio_grants where ${mine(db, s, a)} and revoked_at is null and mode=${a.view.mode} for share`
  return { required: true, id: row?.id, active: !!row?.active, expires: row?.expires_at }
}
export async function currentGrant(db: DB, s: string, a: Access) {
  const grant = await grantStatus(db, s, a)
  if (!grant.required) return null
  ensure(grant.active, '请在「后台任务 → 通知与授权」中开启或续期智脉委托', 403)
  return grant.id as string
}
export async function delegate(db: Pool, c: Connection | null, s: string, a: Access, input: unknown) {
  ensure(
    c && personal(a) && a.identity.issuer === c.companyId && a.view.current.key === 'owner',
    '仅支持已登录的智脉管理员',
    403,
  )
  const x = z
    .discriminatedUnion('action', [
      z.strictObject({
        action: z.literal('authorize'),
        hours: z.union([z.literal(1), z.literal(8), z.literal(24)]),
      }),
      z.strictObject({ action: z.literal('revoke'), id: z.uuid() }),
    ])
    .parse(input)
  if (x.action === 'revoke') {
    // Destroy local use first, even when the host cannot acknowledge revocation.
    const revoked = await db.begin(async (tx) => {
      const [row] =
        await tx`update studio_grants set revoked_at=clock_timestamp(),sealed=null where ${mine(tx, s, a)} and id=${x.id} and revoked_at is null returning key_id,origin,host_commit`
      ensure(row, '委托已变化')
      await audit(tx, s, a.actor.id, '撤销后台委托', x.id)
      return row
    })
    const ok =
      revoked.origin === c.origin &&
      revoked.host_commit === c.commit &&
      (await revokeKey(c, revoked.key_id).then(
        () => true,
        () => false,
      ))
    if (ok) await db`update studio_grants set remote_revoked=true where space=${s} and id=${x.id}`
    return { remoteRevoked: ok }
  }
  const id = randomUUID()
  const issued = await issueKey(c, a.identity.user.key, x.hours)
  try {
    const sealed = await seal('studio-grant/' + s + '/' + id, { token: issued.token })
    await db.begin(async (tx) => {
      await tx`update studio_grants set revoked_at=clock_timestamp(),sealed=null where ${mine(tx, s, a)} and revoked_at is null and expires_at<=clock_timestamp()`
      const rows =
        await tx`insert into studio_grants(space,id,issuer,member,author,mode,origin,host_commit,key_id,sealed,expires_at)
   values(${s},${id},${c.companyId},${a.identity.user.key},${a.actor.id},${a.view.mode},${c.origin},${c.commit},${issued.id},${sealed},${issued.expiresAt}) on conflict do nothing returning id`
      ensure(rows.length, '请先撤销已有委托')
      await audit(tx, s, a.actor.id, '授权后台任务', id, { hours: x.hours })
    })
  } catch (e) {
    await revokeKey(c, issued.id).catch(() => {})
    throw e
  }
  return grantStatus(db, s, a)
}
export async function delegated(db: DB, c: Connection, s: string, j: Owner) {
  const [g] =
    await db`select * from studio_grants where space=${s} and id=${j.grant_id!} and issuer=${j.issuer} and member=${j.member} and author=${j.author}
   and revoked_at is null and expires_at>clock_timestamp()`
  const ctx = hostRequest.getStore()
  ensure(
    g && ctx && g.origin === c.origin && g.host_commit === c.commit && g.issuer === c.companyId,
    '委托已失效，请重新授权后重试',
    403,
  )
  const { token } = z
    .object({ token: z.string().min(12) })
    .parse(await unlock('studio-grant/' + s + '/' + g.id, g.sealed))
  const h = await fetch(c.origin + '/api/health', {
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  }).then((r) => (r.ok ? r.json() : null))
  ensure(
    h?.deploymentMode === 'authenticated' && h.deploymentExposure === 'private' && h.commit === c.commit,
    '委托实例不匹配',
    403,
  )
  await verifyKey(c, j.member, g.key_id, token)
  ctx.bearer = token
  ctx.subject = j.member
  return g.mode as 'session' | 'cloud_tenant'
}

import { createHash } from 'node:crypto'
import { verifyAccess } from './foundry-workbench.ts'
import { ensure } from './shared.ts'
import type { DB } from './db.ts'
import type { Access } from './access.ts'

export const hash = (v: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(v, (_, a) =>
        a && typeof a === 'object' && !Array.isArray(a)
          ? Object.fromEntries(Object.entries(a).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
          : a,
      ),
    )
    .digest('hex')

export function workspaceAccess(s: string, u: Access) {
  const actor = u.actor
  const member =
    u.identity.user.local && ['demo', 'local_implicit'].includes(u.view.mode) ? actor.id : u.identity.user.key
  const current = async (tx: DB) => {
    ensure(
      u.spaces.some((w) => w.id === s) &&
        u.identity.user.status === 'active' &&
        u.identity.user.key === u.view.subject &&
        u.session.selected.get(s) === u.view.current.key,
      '工作区或身份已切换',
      403,
    )
    await verifyAccess(tx, s, u)
  }

  return { member, current }
}

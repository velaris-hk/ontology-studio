import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Directory, Member, Position } from '../../examples/organization.ts'
import { ensure } from '../../src/shared.ts'
import { request, type Connection } from './client.ts'

const text = z.string().min(1).max(256)
export const roleCode = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/)
  .refine((v) => !['owner', 'reviewer', 'viewer', 'service'].includes(v) && !Object.hasOwn(Object.prototype, v))
const orgRow = z.object({ id: text, name: text, status: text, reports: z.array(z.unknown()) })
const idRef = z.object({ companyId: text })
const rights = z.object({
  identities: z.array(
    idRef.extend({ roleKey: roleCode, displayName: text, agentId: text.nullish(), status: text }),
  ),
  memberRoles: z.array(idRef.extend({ userId: text, roleKey: roleCode, status: text.optional() })),
})
const people = z.object({
  members: z.array(
    idRef.extend({
      principalType: text,
      principalId: text,
      status: text,
      membershipRole: text,
      user: z.object({ name: text.nullish() }).nullish(),
      grants: z.array(idRef.extend({ principalId: text, permissionKey: text, scope: z.unknown() })),
    }),
  ),
})

// Store stable references to compare syncs. Do not copy emails, avatars, host IDs, agent configs or tokens.
export function projectDirectory(c: Connection, org: unknown, users: unknown, grants: unknown): Directory {
  const auth = rights.parse(grants),
    records = people.parse(users).members
  const same = (v: { companyId: string }) => ensure(v.companyId === c.companyId, '同步结果的组织不匹配', 403)
  const ref = (id: string) =>
    createHash('sha256')
      .update(c.companyId + '\0' + id)
      .digest('hex')
      .slice(0, 24)
  const tree: Directory['tree'] = [],
    seen = new Set<string>()
  function visit(rows: unknown[], parent: string | null, depth: number) {
    ensure(depth <= 64 && tree.length + rows.length <= 5000, '组织嵌套过深或成员过多')
    for (const raw of rows) {
      const x = orgRow.parse(raw)
      ensure(!seen.has(x.id), '组织架构含重复节点')
      seen.add(x.id)
      const key = ref(x.id)
      tree.push({ key, name: x.name, parent, status: x.status })
      visit(x.reports, key, depth + 1)
    }
  }
  visit(z.array(z.unknown()).parse(org), null, 1)
  for (const row of [...auth.identities, ...auth.memberRoles, ...records]) same(row)
  const members: Member[] = records
    .filter((m) => m.principalType === 'user')
    .map((m) => {
      const local = m.principalId === 'local-board'
      const roles = [
        ...new Set(
          auth.memberRoles
            .filter((r) => r.userId === m.principalId && (!r.status || r.status === 'active'))
            .map((r) => r.roleKey),
        ),
      ].sort()
      const permissions = m.grants
        .map((g) => {
          same(g)
          ensure(g.principalId === m.principalId, '成员与权限不匹配')
          return g.permissionKey + (g.scope != null ? ' · 限定范围' : '')
        })
        .sort()
      return {
        key: ref(m.principalId),
        name: local ? '本机演练用户' : m.user?.name || '成员 ' + ref(m.principalId).slice(-5),
        level: m.membershipRole,
        status: m.status,
        local,
        roles,
        permissions,
      }
    })
    .sort((a, b) => a.key.localeCompare(b.key))
  ensure(new Set(members.map((m) => m.key)).size === members.length, '成员记录重复')
  const roleKeys = [
    ...new Set([
      ...Object.keys(c.team),
      ...auth.identities.map((x) => x.roleKey),
      ...auth.memberRoles.map((x) => x.roleKey),
    ]),
  ]
  const positions: Position[] = roleKeys.sort().map((key) => {
    const active = auth.identities.filter((i) => i.roleKey === key && i.status === 'active')
    const identity = active[0] ?? auth.identities.find((i) => i.roleKey === key)
    const id = identity?.agentId
    const node = id ? tree.find((x) => x.key === ref(id)) : undefined
    const bound = active.length === 1
    const agent = !!(
      bound &&
      id &&
      node &&
      ['idle', 'running', 'active'].includes(node.status) &&
      Object.hasOwn(c.team, key) &&
      id === c.team[key].id &&
      auth.identities.filter((i) => i.status === 'active' && i.agentId === id).length === 1
    )
    const board = bound && members.some((m) => m.local && m.status === 'active' && m.roles.includes(key))
    return {
      key,
      title: identity?.displayName ?? c.team[key]?.title ?? key,
      active: bound,
      agent,
      board,
      parent: node?.parent ?? null,
      agentKey: node?.key ?? null,
    }
  })
  return {
    source: 'zhimai',
    name: c.name,
    members,
    positions,
    tree: tree.sort((a, b) => a.key.localeCompare(b.key)),
  }
}
export async function readDirectory(c: Connection) {
  const base = 'companies/' + c.companyId + '/'
  const [org, users, grants] = await Promise.all([
    request(c, base + 'org'),
    request(c, base + 'members'),
    request(c, 'plugins/zhimai.plugin-org/data/governance', {}),
  ])
  return projectDirectory(c, org, users, grants.data)
}

import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool } from '../src/db.ts'
import {
  demoDirectory,
  eligible,
  initialOrganization,
  routeFor,
  type Assignment,
} from '../examples/organization.ts'
import { capabilities } from '../examples/recovery.ts'
import { authority, originalPlan, requireDuty, versionAt } from '../src/org-access.ts'
import { organization, validateOrganization } from '../src/organization.ts'
import { projectDirectory } from '../integrations/zhimai/directory.ts'
import type { Connection } from '../integrations/zhimai/client.ts'

assert.ok(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === '/studio_test')
const db = pool()
const s = 'org-' + randomUUID()
const admin = { role: 'owner', id: 'Test operator' } as const
const op = (verb: string, data: unknown = {}) => organization(db, s, admin, null, verb, data)
const source = demoDirectory()
const common: Assignment = {
  node: 'O04',
  entry: 'all',
  reviewer: 'care',
  handler: 'logistics',
  escalation: 'finance',
}
const override: Assignment = { ...common, entry: 'agent', handler: 'finance', escalation: 'ops' }
before(async () => {
  await migrate(db)
  await db`insert into spaces(id,title)values(${s},'Organization test')`
})
after(() => db.end({ timeout: 3 }))

function host() {
  const companyId = 'tenant'
  const c = {
    companyId,
    name: 'Sample',
    team: { care: { id: 'report' }, ops: { id: 'lead' } },
  } as unknown as Connection
  const org = [
    {
      id: 'lead',
      name: 'Manager',
      status: 'idle',
      reports: [{ id: 'report', name: 'Team', status: 'running', reports: [], adapterConfig: 'unused' }],
    },
  ]
  const principalId = 'local-board'
  const members = [
    {
      companyId,
      principalId,
      principalType: 'user',
      membershipRole: 'member',
      status: 'active',
      user: { email: 'unused', name: 'Employee' },
      grants: [{ companyId, principalId, permissionKey: 'work.read', scope: { id: 'unused' } }],
    },
  ]
  const identities = ['care', 'ops'].map((roleKey, n) => ({
    companyId,
    roleKey,
    agentId: n ? 'lead' : 'report',
    status: 'active',
    displayName: roleKey,
  }))
  const memberRoles = [{ companyId, userId: principalId, roleKey: 'care', status: 'active' }]
  return {
    org,
    members,
    identities,
    memberRoles,
    read: () => projectDirectory(c, org, { members }, { identities, memberRoles }),
  }
}
test('projects reporting structure and scoped permissions without copying host identifiers or private fields', () => {
  const d = host().read()
  assert.equal(d.tree.find((x) => x.name === 'Team')?.parent, d.tree.find((x) => x.name === 'Manager')?.key)
  assert.deepEqual(d.members[0].roles, ['care'])
  assert.deepEqual(d.members[0].permissions, ['work.read · 限定范围'])
  assert.deepEqual(
    d.positions.map((p) => [p.key, p.board, p.agent]),
    [
      ['care', true, true],
      ['ops', false, true],
    ],
  )
  assert.doesNotMatch(
    JSON.stringify(d),
    /unused|local-board|adapterConfig|principalId|companyId|"lead"|"report"/,
  )
})
test('rejects mixed companies, unrelated grants, duplicate users and malformed reporting trees', () => {
  const h = host()
  h.members[0].companyId = 'another'
  assert.throws(h.read, /组织不匹配/)
  const g = host()
  g.members[0].grants[0].principalId = 'another'
  assert.throws(g.read, /权限不匹配/)
  const users = host()
  users.members.push(users.members[0])
  assert.throws(users.read, /成员记录重复/)
  const tree = host()
  tree.org.push(tree.org[0])
  assert.throws(tree.read, /重复节点/)
})
test('a suspended member, revoked grant, ambiguous identity or replaced Agent cannot act', () => {
  const h = host()
  h.members[0].status = 'suspended'
  assert.equal(h.read().positions[0].board, false)
  h.members[0].status = 'active'
  h.memberRoles[0].status = 'revoked'
  assert.equal(h.read().positions[0].board, false)
  assert.equal(h.read().positions[0].agent, true)
  h.identities[0].agentId = 'lead'
  assert.ok(h.read().positions.every((p) => !p.agent))
  h.identities.push(h.identities[0])
  assert.equal(h.read().positions[0].active, false)
})
test('a new role or member requires explicit local enablement and removed grants no longer block editing', () => {
  const d = demoDirectory()
  const old = initialOrganization(d)
  old.people[0].denied = ['care']
  d.members[0].roles = d.members[0].roles.filter((r) => r !== 'care')
  d.members.push({ ...d.members[1], key: 'new-user' })
  d.positions.push({ ...d.positions[0], key: 'new-position', title: 'New' })
  const cfg = initialOrganization(d, old)
  assert.deepEqual(cfg.people[0].denied, [])
  assert.deepEqual(cfg.people.at(-1)?.denied, ['care'])
  assert.equal(cfg.posts.at(-1)?.enabled, false)
  validateOrganization(d, cfg)
})
test('no arbitrary post, foreign department, hierarchy cycle, extra grant or invalid duty combination', () => {
  const cfg = () => initialOrganization(source)
  const a = cfg(),
    b = cfg(),
    c = cfg(),
    d = cfg(),
    e = cfg()
  a.posts[0].key = 'invented'
  assert.throws(() => validateOrganization(source, a), /同步目录/)
  b.people[0].unit = randomUUID()
  assert.throws(() => validateOrganization(source, b), /已移除/)
  const id = randomUUID()
  c.units = [{ id, name: 'Team', parent: id }]
  assert.throws(() => validateOrganization(source, c), /循环/)
  d.people[1].denied = ['ops']
  assert.throws(() => validateOrganization(source, d), /超出/)
  e.posts[0].duties = ['transfer']
  assert.throws(() => validateOrganization(source, e), /工单处理/)
})
test('entry overrides, allowed human reviewers and Agent eligibility are independent', () => {
  const d = demoDirectory(),
    cfg = initialOrganization(d)
  cfg.routes = [common, override]
  validateOrganization(d, cfg)
  assert.equal(routeFor(cfg, 'O04', 'native'), common)
  assert.equal(routeFor(cfg, 'O04', 'agent'), override)
  assert.equal(routeFor(cfg, 'O04', 'local'), undefined)
  assert.equal(routeFor(cfg, 'R12', 'agent'), undefined)
  const check = (route: Assignment) => validateOrganization(d, { ...cfg, routes: [route] })
  assert.throws(() => check({ ...common, reviewer: 'ops' }), /审核岗/)
  assert.throws(() => check({ ...common, handler: 'finance' }), /不同/)
  cfg.people[0].denied = ['care']
  assert.throws(() => check(override), /审核岗/)
  cfg.people[0].denied = []
  d.positions.find((p) => p.key === 'logistics')!.agent = false
  assert.throws(() => check(common), /处理岗/)
  check({ ...common, entry: 'native' })
  assert.ok(!eligible(d, cfg, 'ops', 'review', 'agent', d.members[1]))
})
test('only administrators can access the directory and demo cannot poll the host', async () => {
  for (const role of ['reviewer', 'viewer', 'service'] as const)
    for (const verb of ['sync', 'schedule', 'publish', 'overview'])
      await assert.rejects(organization(db, s, { id: 'test', role }, null, verb, {}), { status: 403 })
  await assert.rejects(op('schedule', { minutes: 60 }), { status: 400 })
})
test('serializes edits, preserves original reviewer and applies subsequent revocation to existing access', async () => {
  assert.deepEqual(await op('sync'), { changed: true, revision: 1 })
  assert.deepEqual(await op('sync'), { changed: false, revision: 1 })
  const config = initialOrganization(source)
  config.routes = [common, override]
  const proposal = { previous: 0, revision: 1, reason: 'Test assignment', config }
  await assert.rejects(op('publish', { ...proposal, revision: 0 }), { status: 409 })
  const results = await Promise.allSettled([op('publish', proposal), op('publish', proposal)])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  assert.equal((await authority(db, s))?.version, 1)
  await requireDuty(db, s, 'care', 'review', 'local')
  const next = structuredClone(config)
  next.routes = []
  next.people[0].denied = ['care']
  next.posts.find((p) => p.key === 'ops')!.duties = ['handle']
  await op('publish', { ...proposal, previous: 1, config: next })
  await assert.rejects(requireDuty(db, s, 'care', 'review', 'local'), { status: 403 })
  await assert.rejects(requireDuty(db, s, 'ops', 'transfer', 'local'), { status: 403 })
  await assert.rejects(requireDuty(db, s, 'ops', 'escalate', 'local'), { status: 403 })
  await assert.rejects(requireDuty(db, s, 'ops', 'handle', 'native'), { status: 403 })
  await assert.rejects(versionAt(db, s, 1, 'unrelated'), /原组织方案/)
  const plan = capabilities.O04.preset
  assert.equal((await originalPlan(db, s, { org_version: 1, entry: 'agent' }, 'O04', plan))?.reviewer, 'care')
  assert.equal(
    (await originalPlan(db, s, { org_version: 2, entry: 'agent' }, 'O04', plan))?.reviewer,
    plan.reviewer,
  )
  assert.equal(await originalPlan(db, s, { entry: 'agent' }, 'O04', plan), plan)
})

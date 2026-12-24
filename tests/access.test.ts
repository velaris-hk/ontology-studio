import { buildPlan, invite, collect, receivePlan, planCommands, planInput } from '../src/access-plan.ts'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { demoDirectory } from '../examples/organization.ts'
import { eligibleProfiles, firstPolicy, templates, type Profile } from '../examples/access.ts'
import { migrate, pool } from '../src/db.ts'
import {
  authenticate,
  accessCommand,
  principal,
  signout,
  switchProfile,
  validatePolicy,
} from '../src/access.ts'
import { checkRequest, checkRows, visibleTickets } from '../src/permissions.ts'
import { memberKey, sessionCookie, hostRequest } from '../integrations/zhimai/session.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
assert.ok(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === '/studio_test')
const db = pool()
const directory = demoDirectory()
const op = templates(directory).find((x) => x.key === 'operator')!
const scope: Profile = { ...op, scope: 'orders', orders: ['D1011-L1'], entries: ['native'] }
const owner = directory.members[0],
  operator = directory.members[1]
const id = { issuer: 'demo', directory, user: owner, mode: 'demo' as const }
const companyId = randomUUID()
const a = 'test-' + randomUUID(),
  b = 'test-' + randomUUID()
let origin = ''
let inactive = false
let lastCookie = ''
const server = createServer((req, res) => {
  const endpoint = req.url
  const session = req.headers.cookie?.split('=')[1]
  const user = session === 'alice' ? 'alice' : session === 'bob' ? 'bob' : ''
  if (endpoint !== '/api/health' && !user) {
    res.writeHead(401)
    res.end()
    return
  }
  res.setHeader('Content-Type', 'application/json')
  const send = (x: object) => res.end(JSON.stringify(x))
  if (endpoint === '/api/health')
    return send({ deploymentMode: 'authenticated', deploymentExposure: 'private', commit: 'fixture' })
  lastCookie = req.headers.cookie ?? ''
  if (endpoint === '/api/auth/get-session')
    return send({ user: { id: user }, session: { userId: user, id: 'paperclip:session:' + user } })
  if (endpoint?.endsWith('/org')) return send([])
  if (endpoint?.endsWith('/members'))
    return send({
      members: ['alice', 'bob'].map((principalId) => ({
        companyId,
        principalType: 'user',
        principalId,
        membershipRole: principalId === 'alice' ? 'owner' : 'member',
        status: inactive && principalId === 'bob' ? 'paused' : 'active',
        grants: [],
      })),
    })
  if (endpoint?.endsWith('/governance')) return send({ data: { identities: [], memberRoles: [] } })
  res.writeHead(404)
  res.end()
})
const c = () =>
  ({ companyId, origin, team: {}, name: 'Local identity fixture', commit: 'fixture' }) as unknown as Connection
const client = (who: string) => {
  let cookie = ''
  let passive = false
  const req = () =>
    ({
      headers: {
        'x-studio-passive': passive ? '1' : '0',
        cookie: 'paperclip-lab.session_token=' + who + '; ignored=private; ' + cookie,
      },
    }) as unknown as IncomingMessage
  const res = {
    setHeader: (_key: string, value: string) => {
      cookie = value.split(';')[0]
    },
  } as unknown as ServerResponse
  return {
    idle: () => {
      passive = true
    },
    cookie: () => cookie,
    set: (x: string) => {
      cookie = x
    },
    signout: () => signout(req(), res),
    get: (s: string, initial = true, explicit = false) =>
      hostRequest.run({}, () => authenticate(db, c(), s, req(), res, initial, explicit)),
  }
}
before(async () => {
  await migrate(db)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  origin = 'http://127.0.0.1:' + addr.port
  for (const s of [a, b]) {
    await db`insert into spaces(id,title)values(${s},'Test organization')`
    const policy = firstPolicy(directory, owner, false)
    policy.mappings = [
      { member: memberKey(companyId, 'alice'), profiles: ['owner'] },
      ...(s === a ? [{ member: memberKey(companyId, 'bob'), profiles: ['viewer'] }] : []),
    ]
    await db`insert into access_versions(space,version,issuer,policy,reason,author)values(${s},1,${companyId},${db.json(policy)},'test setup','fixture')`
  }
})
after(async () => {
  server.close()
  await db.end({ timeout: 3 })
})
test('authenticated host requires one scoped cookie and forwards only the host session', async () => {
  assert.throws(() => sessionCookie(undefined), { status: 401 })
  assert.throws(() => sessionCookie('studio=local; other=value'), { status: 401 })
  assert.throws(() => sessionCookie('paperclip-one.session_token=one; paperclip-two.session_token=two'), {
    status: 401,
  })
  const r = await client('bob').get(a)
  assert.equal(r.view.mode, 'session')
  assert.equal(lastCookie, 'paperclip-lab.session_token=bob')
  assert.equal(r.identity.user.key, memberKey(companyId, 'bob'))
  assert.ok(!JSON.stringify(r.view).includes('session_token'))
  await assert.rejects(client('missing').get(a), { status: 401 })
})
test('two members see different organizations and cannot request an unmapped workspace or promote themselves', async () => {
  const alice = await client('alice').get(a),
    bob = client('bob'),
    session = await bob.get(a)
  assert.deepEqual(alice.spaces.map((x) => x.id).sort(), [a, b].sort())
  assert.deepEqual(
    session.spaces.map((x) => x.id),
    [a],
  )
  await assert.rejects(bob.get(b), { status: 403 })
  await assert.rejects(switchProfile(db, a, session, { role: 'owner' }), { status: 403 })
  await assert.rejects(accessCommand(db, a, session, 'overview', {}), { status: 403 })
})
test('session cannot survive another account, timeout or explicit sign out', async () => {
  const alice = client('alice'),
    bob = client('bob')
  await alice.get(a)
  bob.set(alice.cookie())
  await assert.rejects(bob.get(a), { status: 401 })
  const expired = client('alice'),
    u = await expired.get(a)
  u.session.last = Date.now() - 3400000
  const before = u.session.last
  expired.idle()
  assert.equal((await expired.get(a)).session.last, before)
  u.session.last = Date.now() - 60 * 60 * 1000 - 1
  await assert.rejects(expired.get(a), { status: 401 })
  const me = client('alice')
  await me.get(a)
  me.signout()
  await assert.rejects(me.get(a), { status: 401 })
})
test('suspended upstream membership blocks an already authenticated session', async () => {
  const user = client('bob')
  await user.get(a)
  inactive = true
  try {
    await assert.rejects(user.get(a), { status: 403 })
  } finally {
    inactive = false
  }
})
test('stale publications fail and local revocation applies to an active session', async () => {
  const me = client('alice'),
    bob = client('bob')
  const admin = await me.get(a)
  const existing = await bob.get(a)
  assert.equal(existing.actor.role, 'viewer')
  const settings = await accessCommand(db, a, admin, 'overview', {})
  assert.ok('policy' in settings)
  const policy = settings.policy!
  policy.mappings = policy.mappings.filter((t) => t.member === admin.view.subject)
  const change = { previous: 1, policy, reason: 'Revocation test' }
  await accessCommand(db, a, admin, 'publish', change)
  await assert.rejects(accessCommand(db, a, admin, 'publish', change), { status: 409 })
  await assert.rejects(bob.get(a), { status: 403 })
  assert.equal((await me.get(b)).view.version, 1)
})
test('an organization can require confirmation before opening a session', async () => {
  const u = client('alice'),
    admin = await u.get(b)
  const data = await accessCommand(db, b, admin, 'overview', {})
  assert.ok('policy' in data)
  await accessCommand(db, b, admin, 'publish', {
    previous: 1,
    reason: 'Manual confirmation',
    policy: { ...data.policy!, login: 'confirm' },
  })
  await assert.rejects(u.get(b), { status: 401 })
  const fresh = client('alice')
  await assert.rejects(fresh.get(b), { status: 401 })
  assert.equal((await fresh.get(b, true, true)).view.current.key, 'owner')
  assert.equal((await fresh.get(b)).view.version, 2)
})
test('directory grants are the ceiling for a role mapping and the last administrator remains reachable', async () => {
  const cfg = firstPolicy(directory, owner, true)
  validatePolicy(cfg, id, [])
  cfg.mappings.push({ member: operator.key, profiles: ['ops'] })
  assert.equal(eligibleProfiles(cfg, directory, operator).length, 0)
  assert.throws(() => validatePolicy(cfg, id, []), /未获/)
  cfg.mappings[1].profiles = ['owner']
  assert.throws(() => validatePolicy(cfg, id, []), /管理员/)
  cfg.mappings = [{ member: owner.key, profiles: ['viewer'] }]
  assert.throws(() => validatePolicy(cfg, id, []), /恢复权限/)
  assert.equal((await principal(null)).mode, 'demo')
})
test('rejects inconsistent menus, unassigned orders and extra operations', () => {
  const cfg = firstPolicy(directory, owner, true)
  const p = cfg.profiles.find((x) => x.key === 'viewer')!
  p.actions = ['upload']
  assert.throws(() => validatePolicy(cfg, id, []), /超出/)
  p.actions = []
  p.scope = 'orders'
  p.orders = ['D1011-L1']
  assert.throws(() => validatePolicy(cfg, id, []), /业务范围/)
  assert.throws(() => validatePolicy(cfg, id, p.orders), /限定数据/)
})
test('menu and action checks also apply to requests made without a browser', () => {
  checkRequest(scope, '/api/native/prepare')
  assert.throws(() => checkRequest(op, '/api/ops/replay'), { status: 403 })
  assert.throws(() => checkRequest({ ...scope, menus: ['graph'] }, '/api/native/prepare'), { status: 403 })
  assert.throws(() => checkRequest({ ...scope, actions: [] }, '/api/confirm'), { status: 403 })
  for (const path of [
    '/api/apps',
    '/api/rules/state',
    '/api/organization',
    '/api/dispatch/board',
    '/api/ops/detail',
    '/api/access/publish',
    '/v1/resolve',
    '/api/unknown',
  ])
    assert.throws(() => checkRequest(scope, path), { status: 403 })
  const role = templates(directory).find((p) => p.post === 'care')!
  checkRequest(role, '/api/dispatch/move', { action: 'claim' })
  assert.throws(
    () => checkRequest({ ...role, actions: ['claim'] }, '/api/dispatch/move', { action: 'transfer' }),
    { status: 403 },
  )
})
test('order and entry restrictions intersect for both entry points and file access', async () => {
  await checkRows(db, a, scope, '/api/native/prepare', { scenario: 'D1011-L1' })
  await assert.rejects(checkRows(db, a, scope, '/api/runs', { scenario: 'D1011-L1', entry: 'agent' }), {
    status: 403,
  })
  await assert.rejects(checkRows(db, a, scope, '/api/native/prepare', { scenario: 'D1012-L1' }), {
    status: 403,
  })
  for (const path of [
    '/api/vouchers/file',
    '/api/vouchers/preview',
    '/api/vouchers/inspect',
    '/api/supplements/review',
    '/api/confirm',
    '/api/dispatch/detail',
  ])
    await assert.rejects(checkRows(db, b, scope, path, { id: randomUUID() }), { status: 403 })
  assert.equal((await visibleTickets(db, a, scope)).size, 0)
})

test('a batch of instructions is an atomic preview and cannot become an administrator grant', async () => {
  const original = firstPolicy(directory, owner, true)
  original.mappings.push({ member: operator.key, profiles: [] })
  const base = structuredClone(original)
  const sentence = await planCommands({
    previous: 0,
    text: '让业务经办只能查看订单 D1007-L2 和 D1010-L1，只能走原生工作流，不允许下载凭证。',
  })
  const operatorPlan = buildPlan(original, directory, sentence).policy.profiles.find(
    (p) => p.key === 'operator',
  )!
  assert.deepEqual(operatorPlan.orders, ['D1007-L2', 'D1010-L1'])
  assert.deepEqual(operatorPlan.entries, ['native'])
  assert.ok(!operatorPlan.actions.includes('download'))
  const parsed = await planCommands(
    planInput.parse({
      previous: 0,
      text: '业务访客只看 D1011-L1。业务经办仅用 Agent\n授予 演练观察员 业务访客\n业务经办禁止 提交补证\n空闲30分钟后退出',
    }),
  )
  const p = buildPlan(original, directory, parsed)
  assert.deepEqual(base, original)
  assert.equal(p.affected, 2)
  assert.equal(p.policy.minutes, 30)
  assert.deepEqual(p.policy.profiles.find((x) => x.key === 'viewer')!.menus, ['graph'])
  validatePolicy(p.policy, id, ['D1011-L1'])
  assert.throws(() => validatePolicy(p.policy, id, []), { status: 400 })
  assert.throws(() => buildPlan(original, directory, ['授予 演练观察员 建模管理员']), { status: 403 })
  assert.throws(() => buildPlan(original, directory, ['自动登录', '手动确认登录']), { status: 400 })
  assert.throws(() => buildPlan(original, directory, ['业务访客只看 D1011-L1', '顺便开通全部权限']), {
    status: 400,
  })
  assert.throws(
    () => validatePolicy(buildPlan(original, directory, ['授予 演练观察员 财务岗复核员']).policy, id, []),
    { status: 400 },
  )
  assert.deepEqual(base, original)
})
test('Agent proposals are one use, tied to the issuing session, workspace and policy version', () => {
  const session = {},
    { token } = invite(session, 'lab', 2),
    key = 'Bearer ' + token
  const input = { commands: ['业务经办禁止 提交补证'] }
  assert.throws(() => receivePlan(key, { ...input, policy: {} }))
  assert.deepEqual(receivePlan(key, input), { received: true })
  assert.throws(() => receivePlan(key, input), { status: 403 })
  assert.throws(() => collect({}, 'lab', 2, { token }), { status: 409 })
  assert.throws(() => collect(session, 'other', 2, { token }), { status: 409 })
  assert.throws(() => collect(session, 'lab', 3, { token }), { status: 409 })
  assert.deepEqual(collect(session, 'lab', 2, { token }), input)
  assert.throws(() => collect(session, 'lab', 2, { token }), { status: 409 })
  const fresh = invite(session, 'lab', 2)
  collect(session, 'lab', 2, { token: fresh.token, cancel: true })
  assert.throws(() => receivePlan('Bearer ' + fresh.token, input), { status: 403 })
})
test('optional text adapter accepts a bounded proposal and rejects ambiguous or unstructured replies', async (t) => {
  const env = {
    STUDIO_ACCESS_AI: '1',
    ANTHROPIC_BASE_URL: 'https://model.invalid',
    ANTHROPIC_MODEL: 'fixture',
    ANTHROPIC_AUTH_TOKEN: 'test',
  }
  for (const [k, v] of Object.entries(env)) {
    const old = process.env[k]
    process.env[k] = v
    t.after(() => {
      if (old === undefined) delete process.env[k]
      else process.env[k] = old
    })
  }
  const input = { previous: 0, ai: true, text: '半小时没有操作就退出' }
  const mock =
    (text: string): typeof fetch =>
    async (_url, opts) => {
      const body = JSON.parse(String(opts?.body))
      assert.deepEqual(body.messages, [{ role: 'user', content: input.text }])
      assert.ok(!JSON.stringify(body).includes('演练观察员'))
      return Response.json({ content: [{ type: 'text', text }] })
    }
  assert.deepEqual(await planCommands(input, mock('{"commands":["空闲30分钟后退出"]}')), ['空闲30分钟后退出'])
  for (const v of ['{}', '{"commands":[]}', '{"commands":["自动登录"],"publish":true}', '无效格式'])
    await assert.rejects(planCommands(input, mock(v)), { status: 422 })
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { settings, project, verify, exchangeHeaders, checkSelection } from '../integrations/jeecg/identity.ts'

const env = {
  STUDIO_AUTH: 'jeecg',
  ZM_TENANT: '71',
  ZM_COMPANY_ID: 'e58d460b-a661-45fe-a871-e5d319524fcb',
  JEECG_URL: 'http://127.0.0.1:18080/jeecg-boot',
  STUDIO_CLOUD_ORIGIN: 'https://ontology.example.org',
  ZM_ORG_URL: 'https://login.example.org',
}
const config = settings(env)!
const alice = { id: 'internal-1234', name: 'Alice', departments: ['d1'] }
const ben = { id: 'internal-2345', name: 'Ben', departments: [] }
const data = {
  tenant: 71,
  organization: 'Demo',
  admin: true,
  me: alice,
  people: [alice, ben],
  administrators: [alice.id],
  departments: [{ id: 'd1', name: 'Tech', parent: null }],
}
const envelope = { success: true, result: data }
test('explicit installation settings prevent mixing hosts, tenants and trial mode', () => {
  assert.equal(settings({}), null)
  for (const change of [
    { LOCAL_STUDIO: '1' },
    { ZHIMAI_ORIGIN: 'https://other.example.org' },
    { STUDIO_AUTH: undefined },
    { ZM_TENANT: '0' },
    { ZM_TENANT: '71.0' },
    { ZM_COMPANY_ID: 'demo' },
    { JEECG_URL: 'http://example.org' },
    { ZM_ORG_URL: env.STUDIO_CLOUD_ORIGIN },
    { STUDIO_CLOUD_ORIGIN: 'https://example.org/path' },
    { ZM_ORG_URL: 'https://foo@example.org' },
  ])
    assert.throws(() => settings({ ...env, ...change }))
})
test('scoped, stable principal and department identifiers, with role isolation', () => {
  const a = project(config, envelope)
  assert.equal(a.user.level, 'admin')
  assert.equal(a.user.departments?.[0], a.directory.tree[0].key)
  assert.equal(JSON.stringify(a).includes(alice.id), false)
  const member = project(config, {
    success: true,
    result: { ...data, admin: false, me: ben, people: [ben], administrators: [], departments: [] },
  })
  assert.equal(member.user.level, 'member')
  assert.equal(member.user.key, a.directory.members[1].key)
  const other = settings({ ...env, ZM_TENANT: '72' })!
  assert.notEqual(project(other, { success: true, result: { ...data, tenant: 72 } }).user.key, a.user.key)
})
test('reject invalid roles, cross-tenant users, expanded employee directories and malformed hierarchies', () => {
  for (const change of [
    { tenant: 72 },
    { admin: false },
    { administrators: [] },
    { administrators: [alice.id, 'unknown'] },
    { people: [ben] },
    { people: [alice, alice] },
    { admin: false, administrators: [] },
    { departments: [] },
    { departments: [{ id: 'd1', name: 'Tech', parent: 'd1' }] },
  ])
    assert.throws(() => project(config, { success: true, result: { ...data, ...change } }), { status: 403 })
  assert.throws(() => project(config, { success: false, result: data }), { status: 401 })
})
test('only a credentialed exchange from the registered origin, without arbitrary extra fields', () => {
  const received = new Map()
  const res = {
    setHeader: (name: string, value: string) => received.set(name, value),
  } as unknown as ServerResponse
  const req = (origin: string, method: string, token?: string) =>
    ({ headers: { origin, 'x-access-token': token }, method }) as unknown as IncomingMessage
  assert.equal(exchangeHeaders(config, req(config.login, 'OPTIONS'), res), null)
  assert.equal(received.get('Access-Control-Allow-Origin'), config.login)
  assert.equal(received.get('Access-Control-Allow-Credentials'), 'true')
  assert.throws(() => exchangeHeaders(config, req('https://else.example.org', 'POST', 'test'), res), {
    status: 403,
  })
  assert.throws(() => exchangeHeaders(config, req(config.login, 'POST'), res), { status: 401 })
  assert.equal(exchangeHeaders(config, req(config.login, 'POST', 'test'), res), 'test')
  checkSelection(config, { tenant: 71 })
  for (const input of [{ tenant: 72 }, { tenant: '71' }, { tenant: 71, admin: true }])
    assert.throws(() => checkSelection(config, input), { status: 403 })
})
test('verify only with the configured server and deny unavailable or expired sessions', async () => {
  const identity = await verify(config, 'test', async (url, options) => {
    assert.equal(url, config.backend + '/zhimai/directory/studio')
    assert.equal(options?.redirect, 'error')
    assert.deepEqual(options?.headers, { 'X-Access-Token': 'test', 'X-Tenant-Id': '71' })
    return Response.json(envelope)
  })
  assert.equal(identity.user.name, 'Alice')
  await assert.rejects(
    verify(config, 'test', async () => new Response(null, { status: 503 })),
    { status: 503 },
  )
  await assert.rejects(
    verify(config, 'test', async () => Response.json({ success: false })),
    { status: 401 },
  )
  await assert.rejects(
    verify(config, 'test', async () => {
      throw new Error('offline')
    }),
    { status: 503 },
  )
  await assert.rejects(
    verify(config, 'a,b', async () => Response.json(envelope)),
    { status: 401 },
  )
})

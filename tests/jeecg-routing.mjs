import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { start, run, pg, db, login, studio } from './jeecg-harness.mjs'

const read = (name) => JSON.parse(readFileSync(join(process.env.JEECG_TEST_FIXTURES, name + '.json')))
let current = 'owner'
globalThis.fetch = async (url, init) => {
  assert.equal(url, process.env.JEECG_URL + '/zhimai/directory/studio')
  assert.equal(init.headers['X-Tenant-Id'], '71')
  if (init.headers['X-Access-Token'] !== 'synthetic-organization') return Response.json(read('revoked'))
  return Response.json(read(current))
}
const post = '/organization/session'
const loginHeaders = { origin: login, 'x-access-token': 'synthetic-organization' }
try {
  await start()
  await run('/api/health')
  await run('/api/state', 'GET', 401)
  await run(post, 'OPTIONS', 204, { origin: login })
  await run(post, 'POST', 403, { ...loginHeaders, origin: studio }, { tenant: 71 })
  await run(post, 'POST', 403, loginHeaders, { tenant: 72 })
  await run(post, 'POST', 401, { origin: login }, { tenant: 71 })
  current = 'member'
  await run(post, 'POST', 403, loginHeaders, { tenant: 71 })
  current = 'owner'
  const signedIn = await run(post, 'POST', 200, loginHeaders, { tenant: 71 })
  await run('/', 'GET', 200, { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate' })
  const firstCookie = signedIn.headers['set-cookie'].split(';')[0]
  await run('/api/access/session', 'GET', 401, { cookie: firstCookie + '; ' + firstCookie })
  const state = await run('/api/state')
  assert.equal(JSON.parse(state.data).access.current.key, 'owner')
  await run('/api/access/session')
  const org = await run('/api/org/overview', 'POST', 200, { origin: studio })
  assert.equal(JSON.parse(org.data).live.members.length, 3)
  await run('/api/org/publish', 'POST', 403, { origin: studio })
  await run('/api/access/overview', 'POST', 200, { origin: studio })
  await run('/api/access/signout', 'POST', 200, { origin: studio })
  await run('/api/state', 'GET', 401)
  await run('/api/access/session', 'GET', 401, { cookie: firstCookie })
  await run('/api/access/signin', 'POST', 401, { origin: studio })
  await run(post, 'POST', 200, loginHeaders, { tenant: 71 })
  current = 'revoked'
  await run('/api/state', 'GET', 401)
  current = 'owner'
  await run('/api/state', 'GET', 401)
  const { managed, project } = await import('../integrations/jeecg/identity.ts')
  const { assertInstallation } = await import('../integrations/jeecg/workspace.ts')
  await assertInstallation(db, managed.issuer)
  await assert.rejects(assertInstallation(db, 'other'), { status: 403 })
  current = 'member'
  await run(post, 'POST', 403, loginHeaders, { tenant: 71 })
  const member = project(managed, read('member'))
  const [row] = await db`select policy from access_versions where space='studio'`
  row.policy.mappings.push({ member: member.user.key, profiles: ['viewer'] })
  await db`update access_versions set policy=${db.json(row.policy)} where space='studio'`
  await run(post, 'POST', 200, loginHeaders, { tenant: 71 })
  const viewer = await run('/api/state')
  assert.equal(JSON.parse(viewer.data).access.current.key, 'viewer')
  await run('/api/org/overview', 'POST', 403, { origin: studio })
  await run('/api/access/overview', 'POST', 403, { origin: studio })
  await run('/api/access/session?space=other', 'GET', 403)
  await db`insert into spaces(id,title) values('secondary','Authorized space')`
  await db`insert into access_versions(space,version,issuer,policy,author,reason)
  values('secondary',1,${managed.issuer},${db.json(row.policy)},'author','test')`
  row.policy.mappings.pop()
  await db`update access_versions set policy=${db.json(row.policy)} where space='studio'`
  await run('/api/state?space=studio', 'GET', 403)
  await run(post, 'POST', 200, loginHeaders, { tenant: 71 })
  const secondary = await run('/api/state')
  assert.equal(JSON.parse(secondary.data).space.id, 'secondary')
  await run('/api/state?space=studio', 'GET', 403)
  await run('/api/access/signout', 'POST', 200, { origin: studio })
  console.log('OK routing')
} catch (error) {
  console.error(
    error.message?.slice(0, 400),
    error.stack
      ?.split('\n')
      .slice(1, 6)
      .map((x) => x.slice(0, 180)),
  )
  process.exitCode = 1
}
await pg.close()
process.exit(process.exitCode ?? 0)

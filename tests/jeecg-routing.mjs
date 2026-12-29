import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { start, run, pg, db, login, studio } from './jeecg-harness.mjs'

const read = (name) => JSON.parse(readFileSync(join(process.env.JEECG_TEST_FIXTURES, name + '.json')))
let current = 'owner', revoked = 0, submitted = 0
const challenge = 'data:image/jpg;base64,YWJj'
const account = { username: 'alpha', password: 'synthetic login', captcha: 'a2b3' }
globalThis.fetch = async (url, init) => {
  const path = url.slice(process.env.JEECG_URL.length)
  if (/^\/sys\/randomImage\/[a-f0-9]{32}$/.test(path)) {
    return Response.json({ success: true, result: challenge })
  }
  if (path === '/sys/login') {
    submitted++
    const body = JSON.parse(init.body)
    if (body.captcha !== account.captcha)
      return Response.json({ success: false, code: 412, message: 'private challenge details' })
    assert.equal(body.username, account.username)
    assert.equal(body.password, account.password)
    return Response.json({ success: true, result: { token: 'synthetic-organization', userInfo: { loginTenantId: 71 } } })
  }
  if (path === '/sys/logout') {
    revoked++
    return Response.json({ success: true })
  }
  assert.equal(url, process.env.JEECG_URL + '/zhimai/directory/studio')
  assert.equal(init.headers['X-Tenant-Id'], '71')
  if (init.headers['X-Access-Token'] !== 'synthetic-organization') return Response.json(read('revoked'))
  return Response.json(read(current))
}
const post = '/organization/session'
const loginHeaders = { origin: login, 'x-access-token': 'synthetic-organization' }
try {
  await start()
  assert.equal(JSON.parse((await run('/api/health')).data).passwordLogin, true)
  const same = { origin: studio, 'sec-fetch-site': 'same-origin' }
  const startLogin = '/organization/captcha', direct = '/organization/login'
  await run(startLogin, 'POST', 403, { origin: login })
  await run(startLogin, 'GET', 403, same)
  const credentials = async () => {
    const r = await run(startLogin, 'POST', 200, same)
    assert.equal(r.headers['cache-control'], 'no-store')
    const { image, checkKey } = JSON.parse(r.data)
    assert.equal(image, challenge)
    assert.match(checkKey, /^[a-f0-9]{32}$/)
    return { ...account, checkKey }
  }
  const attempt = await credentials()
  await run(direct, 'POST', 403, { origin: login }, attempt)
  await run(direct, 'POST', 403, { ...same, 'sec-fetch-site': 'same-site' }, attempt)
  assert.equal(submitted, 0)
  const denial = await run(direct, 'POST', 401, same, { ...attempt, captcha: 'x2y3' })
  assert.doesNotMatch(denial.data, /private|synthetic/)
  current = 'member'
  await run(direct, 'POST', 403, same, await credentials())
  assert.equal(revoked, 1)
  await run('/api/state', 'GET', 401)
  current = 'owner'
  const result = await run(direct, 'POST', 200, same, await credentials())
  assert.deepEqual(JSON.parse(result.data), { ok: true })
  assert.equal(result.headers['access-control-allow-origin'], undefined)
  assert.equal(JSON.parse((await run('/api/state')).data).access.current.key, 'owner')
  await run('/api/access/signout', 'POST', 200, same)
  assert.equal(submitted, 3)
  assert.equal(revoked, 2)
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
  assert.equal(revoked, 2, 'Portal signout must keep the shared login intact')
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

// Run in a dedicated Node test process. PGlite keeps all migrations and SQL in memory.
// Only the HTTP listener, upstream directory transport and postgres.js driver are substituted.
// Requests run through the production server's request event and current authorization code.
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { mock } from 'node:test'
import { Readable } from 'node:stream'
import { Server } from 'node:http'
import assert from 'node:assert/strict'
const load = createRequire(
  process.env.PGLITE_TEST_ROOT
    ? pathToFileURL(join(process.env.PGLITE_TEST_ROOT, 'package.json'))
    : import.meta.url,
)
const { PGlite } = load('@electric-sql/pglite')
const pg = new PGlite()
await pg.waitReady
const wrap = (conn) => {
  const sql = (parts, ...values) => {
    let promise
    function compile(params) {
      if (typeof parts === 'string') return '"' + parts.replaceAll('"', '""') + '"'
      return parts.reduce((a, b, i) => {
        let v = values[i - 1]
        return a + (v?.compile ? v.compile(params) : '$' + params.push(v)) + b
      })
    }
    function run() {
      const params = [],
        query = compile(params)
      return (promise ??= conn.query(query, params).then((r) => r.rows))
    }
    return {
      compile,
      then: (a, b) => run().then(a, b),
      catch: (e) => run().catch(e),
      finally: (f) => run().finally(f),
    }
  }
  sql.json = JSON.stringify
  sql.unsafe = async (ddl, vals) => (vals ? (await conn.query(ddl, vals)).rows : conn.exec(ddl))
  sql.begin = (...args) => conn.transaction((tx) => args.at(-1)(wrap(tx)))
  sql.end = () => pg.close()
  return sql
}
const db = wrap(pg)
db.listen = async (channel, callback) => ({ unlisten: await pg.listen(channel, callback) })
const login = 'https://login.example.org',
  studio = 'https://ontology.example.org'
assert.ok(process.env.JEECG_TEST_FIXTURES, 'Use only the synthetic NativeLoginContract fixtures')
const fixtures = process.env.JEECG_TEST_FIXTURES
process.env = { JEECG_TEST_FIXTURES: fixtures }
Object.assign(process.env, {
  STUDIO_AUTH: 'jeecg',
  PORT: '39850',
  JEECG_URL: 'http://127.0.0.1:18080/jeecg-boot',
  ZM_ORG_URL: login,
  STUDIO_CLOUD_ORIGIN: studio,
  ZM_COMPANY_ID: 'e58d460b-a661-45fe-a871-e5d319524fcb',
  ZM_TENANT: '71',
  DATABASE_URL: 'postgres://localhost/studio_test',
})
const read = (name) => JSON.parse(readFileSync(join(process.env.JEECG_TEST_FIXTURES, name + '.json')))
let server,
  cookie,
  current = 'owner'
mock.module('postgres', { defaultExport: () => db })
mock.method(Server.prototype, 'listen', function () {
  server = this
  return this
})
globalThis.fetch = async (url, init) => {
  assert.equal(url, process.env.JEECG_URL + '/zhimai/directory/studio')
  assert.equal(init.headers['X-Tenant-Id'], '71')
  if (init.headers['X-Access-Token'] !== 'synthetic-organization') return Response.json(read('revoked'))
  return Response.json(read(current))
}
const post = '/organization/session'
const loginHeaders = { origin: login, 'x-access-token': 'synthetic-organization' }
const run = async (url, method = 'GET', code = 200, headers = {}, body = {}) => {
  const h = { host: '127.0.0.1:39850', 'content-type': 'application/json', cookie, ...headers }
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { url, method, headers: h })
  const out = await new Promise((resolve, reject) => {
    let status,
      responseHeaders = {}
    const res = {
      setHeader(k, v) {
        responseHeaders[k.toLowerCase()] = v
      },
      writeHead(code, fields) {
        status = code
        Object.assign(responseHeaders, fields)
      },
      end(data) {
        resolve({ status, headers: responseHeaders, data: data?.toString() })
      },
    }
    server.emit('request', req, res)
  })
  console.log(method, url, out.status)
  if (out.status !== code) console.error(out.data?.slice(0, 150))
  assert.equal(out.status, code)
  if (out.headers['set-cookie']) {
    assert.match(out.headers['set-cookie'], /^__Host-studio=.*; HttpOnly; SameSite=Strict; Path=\/; Secure$/)
    cookie = out.headers['set-cookie'].split(';')[0]
  }
  assert.ok(!out.data?.includes('synthetic-organization'))
  return out
}
try {
  await import('../src/server.ts')
  const [migrations] = await db`select count(*) as count from studio_migrations`
  assert.ok(migrations.count >= 41)
  await run('/api/health')
  await run('/api/state', 'GET', 401)
  await run(post, 'OPTIONS', 204, { origin: login })
  await run(post, 'POST', 403, { ...loginHeaders, origin: studio }, { tenant: 71 })
  await run(post, 'POST', 403, loginHeaders, { tenant: 72 })
  await run(post, 'POST', 401, { origin: login }, { tenant: 71 })
  current = 'member'
  await run(post, 'POST', 403, loginHeaders, { tenant: 71 })
  current = 'owner'
  await run(post, 'POST', 200, loginHeaders, { tenant: 71 })
  await run('/', 'GET', 200, { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate' })
  const firstCookie = cookie
  await run('/api/access/session', 'GET', 401, { cookie: cookie + '; ' + cookie })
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

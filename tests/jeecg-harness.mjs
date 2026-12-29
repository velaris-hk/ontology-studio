// Run in a dedicated Node test process. PGlite keeps all migrations and SQL in memory.
// Only the HTTP listener, upstream directory transport and postgres.js driver are substituted.
// Requests run through the production server's request event and current authorization code.
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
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
let server, cookie
mock.module('postgres', { defaultExport: () => db })
mock.method(Server.prototype, 'listen', function () {
  server = this
  return this
})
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
  assert.equal(out.status, code)
  if (out.headers['set-cookie']) {
    assert.match(out.headers['set-cookie'], /^__Host-studio=.*; HttpOnly; SameSite=Strict; Path=\/; Secure$/)
    cookie = out.headers['set-cookie'].split(';')[0]
  }
  const token = headers['x-access-token']
  if (token) assert.ok(!out.data?.includes(token), 'Response must not expose the Jeecg token')
  return out
}
async function start() {
  await import('../src/server.ts')
  const [migrations] = await db`select count(*) as count from studio_migrations`
  assert.ok(migrations.count >= 41)
}
export { start, run, pg, db, login, studio }

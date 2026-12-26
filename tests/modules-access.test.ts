import { after, before, test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { modules } from '../src/modules.ts'
import { migrate, pool } from '../src/db.ts'
import { firstPolicy } from '../examples/access.ts'
import { demoDirectory } from '../examples/organization.ts'
import { builtins } from '../modules/builtins.ts'
import { defaults } from '../modules/registry.ts'
import type { Access } from '../src/access.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  alpha = randomUUID(),
  beta = randomUUID(),
  directory = demoDirectory()
const policy = firstPolicy(directory, directory.members[0], true)
function user(s: string, role = 'owner', subject = role, issuer = s): Access {
  const current = policy.profiles.find((p) => p.key === role)!
  return {
    identity: {
      issuer,
      mode: 'session',
      directory,
      user: { ...directory.members[0], local: false, key: subject },
    },
    actor: { role: current.role, id: subject + '-' + role },
    policy,
    view: { subject, mode: 'session', version: 1, label: subject, current, choices: [] },
    spaces: [{ id: s, title: 'lab' }],
    session: { issuer, subject, last: Date.now(), confirmed: true, selected: new Map([[s, role]]) },
  }
}
const status = { action: 'status' }
const invoke = async (s: string, body: object, agent = user(s)) =>
  (await modules(db, s, agent, body)) as Record<string, any>
before(async () => {
  await migrate(db)
  for (const s of [alpha, beta]) {
    await db`insert into spaces(id,title) values(${s},'隔离测试')`
    await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${s},1,${s},${db.json(policy)},'owner','test')`
  }
})
after(async () => {
  await db.end()
})

test('workspace registration invokes only authorized workers, pins endpoints and checks concurrent review', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'modules-'))
  process.env.STUDIO_MODULES = join(dir, 'routes.json')
  process.env.STUDIO_MODULE_KEY_LAB = randomUUID()
  const plugin = builtins.get('studio-simulation')!
  let calls = 0
  const app = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const part of req) chunks.push(part)
    if (req.headers.authorization !== 'Bearer ' + process.env.STUDIO_MODULE_KEY_LAB) {
      res.writeHead(401)
      res.end()
      return
    }
    calls++
    const data = JSON.parse(Buffer.concat(chunks).toString())
    assert.deepEqual(Object.keys(data).sort(), ['cases', 'checks', 'definition', 'edges', 'nodes'])
    res.end(JSON.stringify({ manifest: plugin.manifest, value: plugin.run(data) }))
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(async () => {
    app.close()
    delete process.env.STUDIO_MODULES
    delete process.env.STUDIO_MODULE_KEY_LAB
    await rm(dir, { recursive: true })
  })
  const address = app.address()
  assert.ok(address && typeof address !== 'string')
  const config = async (port: number) =>
    writeFile(
      process.env.STUDIO_MODULES!,
      JSON.stringify([
        {
          alias: 'custom',
          url: 'http://127.0.0.1:' + port,
          pin: plugin.manifest,
          spaces: [alpha],
          tokenEnv: 'STUDIO_MODULE_KEY_LAB',
        },
      ]),
    )
  await config(address.port)
  const body = {
    action: 'configure',
    aliases: defaults.map((x) => (x === 'studio-simulation' ? 'custom' : x)),
    revision: 0,
  }
  assert.equal((await invoke(alpha, body)).revision, 1)
  assert.equal((await invoke(alpha, body)).revision, 1)
  await assert.rejects(invoke(beta, body), /不可用/)
  await assert.rejects(invoke(alpha, status, user(alpha, 'owner', 'owner', beta)), /授权/)
  await assert.rejects(invoke(alpha, status, user(beta)), /工作区/)
  const restricted = user(alpha)
  restricted.view.current = { ...restricted.view.current, scope: 'orders', orders: ['only'] }
  await assert.rejects(invoke(alpha, status, restricted), /权限/)
  const ticket = await invoke(alpha, {
    action: 'preview',
    revision: 1,
    source: { kind: 'package', id: 'changqing', version: '1.0.0', samples: true },
  })
  assert.equal(calls, 1)
  const reviewer = user(alpha, 'reviewer')
  assert.equal((await invoke(alpha, status, reviewer)).record, null)
  await assert.rejects(invoke(beta, { action: 'submit', ...ticket }), /申请/)
  await config(1)
  await assert.rejects(invoke(alpha, { action: 'submit', ...ticket }), /变化/)
  await config(address.port)
  await invoke(alpha, { action: 'submit', ...ticket })
  const action = { action: 'review', approve: true, reason: '已复核', ...ticket }
  await assert.rejects(invoke(alpha, action, user(alpha, 'reviewer', 'owner')), /另一位/)
  await assert.rejects(invoke(alpha, action, user(alpha, 'viewer')), /权限/)
  await Promise.all([invoke(alpha, action, reviewer), invoke(alpha, action, reviewer)])
  const [result] = await db`select count(*)::int n from sources where space=${alpha} and state='published'`
  assert.equal(result.n, 4)
  assert.equal(calls, 1)
  assert.equal((await invoke(beta, status)).record, null)
  assert.equal((await invoke(alpha, status)).record.state, 'installed')
})
test('policy change invalidates review and withholds the entire pending graph from a new reviewer', async () => {
  const ticket = await invoke(beta, {
    action: 'preview',
    revision: 0,
    source: { kind: 'materials', question: '资产属于部门', files: [] },
  })
  await invoke(beta, { action: 'submit', ...ticket })
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${beta},2,${beta},${db.json(policy)},'owner','revoke')`
  const reviewer = user(beta, 'reviewer')
  await assert.rejects(invoke(beta, status, reviewer), /授权/)
  reviewer.view.version = 2
  const view = await invoke(beta, status, reviewer)
  assert.equal(view.record.stale, true)
  assert.equal(view.record.body, undefined)
  await assert.rejects(
    invoke(beta, { action: 'review', ...ticket, approve: true, reason: '已核对' }, reviewer),
    /授权/,
  )
  const [row] = await db`select model_rev from spaces where id=${beta}`
  assert.equal(row.model_rev, 0)
})

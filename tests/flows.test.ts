import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { builtins } from '../modules/builtins.ts'
import { installed } from '../src/modeling.ts'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { modules } from '../src/modules.ts'
import { migrate, pool } from '../src/db.ts'
import { firstPolicy } from '../examples/access.ts'
import { demoDirectory } from '../examples/organization.ts'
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
  (await compositions(db, s, agent, body)) as Record<string, any>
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

import { recipe } from '../modules/flow.ts'
import { compositions } from '../src/compositions.ts'
import { reconcile } from '../src/flow-runtime.ts'
const save = (graph = recipe('pack', 'haohu'), id = randomUUID(), base = 0) =>
  invoke(alpha, { action: 'save', base, id, graph })
const trial = (r: object, request = randomUUID()) => invoke(alpha, { action: 'simulate', ...r, request })
const reviewer = user(alpha, 'reviewer')
test('strict portable graph: rejects disjoint, duplicate, ill-typed, cyclic or non-declarative input', async () => {
  const g = recipe('pack', 'haohu')
  for (const bad of [
    { ...g, edges: g.edges.slice(1) },
    { ...g, edges: [...g.edges, g.edges[0]] },
    { ...g, nodes: [...g.nodes, g.nodes[0]] },
    { ...g, edges: [{ from: 'n1', to: 'n5' }] },
    { ...g, nodes: [...g.nodes, { ...g.nodes[0], id: 'z' }] },
    { ...g, approval: true },
    { ...g, nodes: g.nodes.map((n) => ({ ...n, url: 'http://127.0.0.1' })) },
    { ...g, edges: [...g.edges, { from: 'n5', to: 'n1' }] },
    { ...g, nodes: g.nodes.map((n) => (n.id === 'n2' ? { ...n, use: 'unregistered' } : n)) },
    recipe('pair'),
  ])
    await assert.rejects(invoke(alpha, { action: 'validate', graph: bad }))
  assert.deepEqual((await invoke(alpha, { action: 'validate', graph: g })).graph, g)
})

test('tenant, policy and principal boundaries, replay-safe runs, independent publication and preview handoff', async () => {
  const id = randomUUID(),
    g = recipe('pack', 'haohu')
  const key = await save(g, id)
  assert.deepEqual(await save(g, id), key)
  await assert.rejects(save({ ...g, title: '并发变更' }, id))
  await assert.rejects(invoke(alpha, status, user(alpha, 'viewer')))
  await assert.rejects(invoke(alpha, status, user(alpha, 'owner', 'owner', beta)))
  await assert.rejects(invoke(alpha, status, user(beta)))
  await assert.rejects(invoke(beta, { action: 'simulate', ...key, request: randomUUID() }))
  assert.equal((await invoke(beta, status)).editions.length, 0)
  await assert.rejects(invoke(alpha, { action: 'run', ...key, request: randomUUID() }))
  const req = randomUUID(),
    t = await trial(key, req)
  assert.equal(t.state, 'done')
  assert.deepEqual(await trial(key, req), t)
  assert.equal(t.steps.length, 5)
  assert.equal(t.steps.find((s: any) => s.id === 'n3').items[1].value, 17)
  const submit = { action: 'submit', ...key, trial: t.id }
  await assert.rejects(invoke(alpha, { ...submit, trial: randomUUID() }))
  await invoke(alpha, submit)
  await assert.rejects(save(g, id, 1))
  const review = { ...submit, action: 'review', approve: true, reason: '核验差异并通过' }
  await assert.rejects(invoke(alpha, review, user(alpha, 'reviewer', 'owner')))
  await assert.rejects(invoke(alpha, review))
  await invoke(alpha, review, reviewer)
  await invoke(alpha, review, reviewer)
  const job = { ...key, action: 'run', request: randomUUID() }
  const pair = await Promise.all([invoke(alpha, job), invoke(alpha, job)])
  assert.equal(pair[0].id, pair[1].id)
  const [count] =
    await db`select count(*)::int n from composition_runs where space=${alpha} and id=${job.request}`
  assert.equal(count.n, 1)
  const handoff = { action: 'stage', ...key, request: randomUUID() }
  assert.equal((await invoke(alpha, handoff)).state, 'done')
  const p = (await modules(db, alpha, user(alpha), status)) as any
  assert.equal(p.record.state, 'preview')
  assert.equal(p.blank, true)
  const next = await save({ ...g, title: '版本二' }, id, 1)
  assert.equal((await invoke(alpha, { ...job, request: randomUUID() })).state, 'done')
  const tr = await trial(next)
  await invoke(alpha, { ...next, action: 'submit', trial: tr.id })
  await invoke(alpha, { ...review, ...next, trial: tr.id }, reviewer)
  await assert.rejects(invoke(alpha, { ...job, request: randomUUID() }))
  await assert.rejects(
    modules(db, alpha, user(alpha), { action: 'submit', id: p.record.id, fingerprint: p.record.fingerprint }),
  )
  assert.equal(((await modules(db, alpha, user(alpha), status)) as any).record.stale, true)
})

test('gates stop the affected run and failed trials never unlock review', async () => {
  const g = recipe('pack', 'haohu')
  g.nodes.push({ id: 'gate', use: 'gate', x: 110, y: 140, limit: 0 })
  g.edges = g.edges.filter((e) => e.from !== 'n3')
  g.edges.push({ from: 'n3', to: 'gate' }, { from: 'gate', to: 'n5' })
  const r = await save(g),
    t = await trial(r)
  assert.equal(t.state, 'failed')
  assert.equal(t.steps.at(-1).id, 'gate')
  await assert.rejects(invoke(alpha, { ...r, action: 'submit', trial: t.id }))
})
test('new business material enters the registered graph without retaining raw data in the trace', async () => {
  const r = await save(recipe('upload')),
    input = {
      files: [{ name: '设备.csv', data: Buffer.from('编号,位置\nK9,PRIVATE_CELL').toString('base64') }],
      question: '设备属于车间',
    }
  const req = { action: 'simulate', ...r, request: randomUUID(), input }
  const t = await invoke(alpha, req)
  assert.equal(t.state, 'done')
  assert.equal(t.steps[2].items[2].value, 1)
  await assert.rejects(invoke(alpha, { ...req, input: { ...input, question: '新内容' } }))
  const [row] = await db`select * from composition_runs where space=${alpha} and id=${t.id}`
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_CELL|设备|车间/)
  const failed = await invoke(alpha, { ...req, request: randomUUID(), input: { files: [], question: '' } })
  assert.equal(failed.state, 'failed')
  await assert.rejects(invoke(alpha, { ...r, action: 'submit', trial: t.id }))
})
test('receipt comparison fails closed on an absent peer, drift or incomplete recalculation', () => {
  const a = { id: '1', scenario: 'a', node: 'one', steps: ['x'], valid: true, value: 1 },
    b = { ...a, id: '2' }
  for (const peers of [
    [],
    [a],
    [{ ...b, value: 2 }],
    [{ ...b, valid: false }],
    [{ ...b, steps: [] }],
    [{ ...b, scenario: 'b' }],
  ])
    assert.throws(() => reconcile([a], peers))
  assert.equal(reconcile([a], [b]).items[0].value, 1)
})

test('authorized worker runs with explicit consent, no stale pin reuse or cross-space import', async (t) => {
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
  const graph = recipe('pack', 'haohu')
  graph.nodes.find((n) => n.use === 'studio-simulation')!.use = 'custom'
  await assert.rejects(invoke(beta, { action: 'validate', graph }))
  const r = await save(graph)
  await assert.rejects(trial(r))
  assert.equal(calls, 0)
  const simulate = { ...r, action: 'simulate', remote: true, request: randomUUID() }
  const out = await invoke(alpha, simulate)
  assert.equal(out.state, 'done')
  assert.equal(calls, 1)
  await invoke(alpha, simulate)
  assert.equal(calls, 1)
  await config(1)
  await assert.rejects(invoke(alpha, { ...r, action: 'submit', trial: out.id }))
  assert.equal((await invoke(alpha, status)).editions.find((a: any) => a.id === r.id).stale, true)
})

test(
  'local Ontology Anything and NVIDIA extraction enrich the registered semantic path',
  { skip: !(installed().oa && installed().nv) },
  async () => {
    const graph = recipe('upload')
    graph.nodes.push({ id: 'extra', use: 'extract', x: 100, y: 30 })
    graph.edges[0].from = 'extra'
    graph.edges.push({ from: 'n1', to: 'extra' })
    const r = await save(graph)
    const files = await Promise.all(
      ['皓湖演练台账.xlsx', '皓湖退款与经营贡献规范.docx'].map(async (name) => ({
        name,
        data: (await readFile('examples/modeling/' + name)).toString('base64'),
      })),
    )
    const out = await invoke(alpha, {
      ...r,
      action: 'simulate',
      request: randomUUID(),
      input: { question: '退款属于订单', files },
    })
    assert.equal(out.state, 'done', JSON.stringify(out.steps))
    assert.equal(out.steps[1].items[1].value, 6)
    assert.equal(out.steps[1].items[2].value, 1)
    assert.equal(out.steps[3].items[2].value, 16)
  },
)

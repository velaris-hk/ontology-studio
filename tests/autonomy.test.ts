import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import {
  db,
  alpha,
  beta,
  user,
  prompt,
  invoke,
  flow,
  accept,
  request,
  query,
  setup,
  reviewer,
  policy,
  status,
} from './market-fixture.ts'
import { flowTasks, claimTask, performTask, runTask, type TaskView } from '../src/flow-tasks.ts'
import { developer, type CatalogView } from '../src/developer.ts'
import { market, publishRelease, partnerSandbox } from '../src/market.ts'
import { tuning } from '../src/tuning.ts'
import { examples } from '../solutions/market.ts'
import { builtins } from '../modules/builtins.ts'
import { createPublisher } from '../modules/market.ts'
const owner = user(alpha)
owner.view.mode = 'demo'
const act = async (body: object, u = owner, s = alpha) =>
  (await flowTasks(db, s, u, body)) as unknown as { id: string; tasks: TaskView[]; graph?: unknown }
const enqueue = async (input: object) => (await act({ action: 'enqueue', input })).id
const find = async (id: string) => (await act(status)).tasks.find((t) => t.id === id)!
const work = () => runTask(db, (j) => performTask(db, j, owner, null), alpha)
const key = (v: TaskView) => ({ id: v.id, revision: v.revision })
const dev = async (body: object, u = owner, s = alpha) =>
  (await developer(db, s, u, body)) as Record<string, any>
const cert = async (digest: string) => (await dev(status)).items.find((i: CatalogView) => i.digest === digest)
const tune = async (body: object, u = owner, s = alpha) => (await tuning(db, s, u, body)) as Record<string, any>

test('ambiguous instructions pause, reject stale updates and support deliberate corrections after takeover', async () => {
  const input = prompt('请帮我建模')
  await assert.rejects(act({ action: 'enqueue', input }, user(alpha)), /委托/)
  await assert.rejects(act({ action: 'enqueue', input }, reviewer))
  const id = await enqueue(input)
  assert.equal(await enqueue(input), id)
  await assert.rejects(enqueue({ ...input, question: 'another' }))
  await work()
  const q = await find(id)
  assert.equal(q.state, 'question')
  assert.ok(!(await act(status, user(beta), beta)).tasks.length)
  await assert.rejects(act({ action: 'resume', ...key(q) }, user(beta), beta))
  await assert.rejects(act({ action: 'cancel', ...key(q) }, user(alpha, 'owner', 'different')))
  await act({ action: 'take', ...key(q) })
  await assert.rejects(act({ action: 'cancel', ...key(q) }))
  const held = await find(id)
  await act({ action: 'resume', ...key(held), question: '检查单包含编号和名称' })
  await work()
  const completed = await find(id)
  assert.equal(completed.state, 'ready')
  assert.equal(completed.completed, completed.total)
  const [row] = await db`select input,checkpoint from flow_tasks where space=${alpha} and id=${id}`
  assert.deepEqual({ ...row }, { input: null, checkpoint: null })
  assert.equal((await flow(completed.flow)).state, 'draft')
})

test('exclusive leases fence stale workers and continuation does not redo a completed remote node', async (t) => {
  const { manifest, run } = builtins.get('studio-quality')!
  const pin = { ...manifest, id: 'lab-audit', title: '样本审核' }
  let calls = 0
  const server = createServer(async (req, res) => {
    const bytes = []
    for await (const c of req) bytes.push(c)
    calls++
    res.end(JSON.stringify({ manifest: pin, value: run(JSON.parse(Buffer.concat(bytes).toString())) }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  process.env.STUDIO_MODULE_KEY_LAB = randomUUID()
  t.after(() => {
    server.close()
    delete process.env.STUDIO_MODULE_KEY_LAB
  })
  const { sign } = await setup(t, [
    {
      id: pin.id,
      version: pin.version,
      url: 'http://127.0.0.1:' + addr.port,
      tokenEnv: 'STUDIO_MODULE_KEY_LAB',
    },
  ])
  const signed = sign({ ...examples()[0], item: { kind: 'module', manifest: pin } })
  const { digest } = await publishRelease(db, signed)
  await assert.rejects(dev({ action: 'probe', remote: false, digest }))
  assert.equal(calls, 0)
  const result = await dev({ action: 'probe', remote: true, digest })
  assert.equal(result.test.remote, true)
  assert.equal(calls, 2)
  await market(db, alpha, reviewer, await request(digest))
  const use = (await invoke(alpha, status)).capabilities.find((c: any) => c.title === pin.title).key
  const input = {
    ...prompt('检查样本审核，告警上限 3 条'),
    external: [use],
    files: [{ name: '设备.csv', data: Buffer.from('编号,名称\nEQ1,SENSITIVE').toString('base64') }],
  }
  const id = await enqueue(input)
  const claim = await claimTask(db, alpha)
  assert.ok(claim)
  assert.equal(claim.id, id)
  assert.ok(!(await claimTask(db, alpha)))
  await db`update flow_tasks set expires_at=now()-interval '1 second' where id=${id}`
  const replacement = await claimTask(db, alpha)
  assert.ok(replacement)
  assert.notEqual(replacement.lease, claim.lease)
  await assert.rejects(performTask(db, claim, owner, null))
  // Lose the lease just after the last worker result is persisted, before draft commit.
  await assert.rejects(
    performTask(db, replacement, owner, null, fetch, async (n, total) => {
      if (n === total) await db`update flow_tasks set expires_at=now()-interval '1 second' where id=${id}`
    }),
  )
  const [saved] = await db`select checkpoint,input from flow_tasks where id=${id}`
  assert.ok(saved.checkpoint)
  assert.doesNotMatch(saved.input + saved.checkpoint, /SENSITIVE|设备/)
  assert.equal(calls, 3)
  await work()
  assert.equal((await find(id)).state, 'ready')
  assert.equal(calls, 3)
  const next = await enqueue({ ...input, id: randomUUID() })
  const row = await find(next)
  await assert.rejects(act({ action: 'take', ...key(row) }, user(beta), beta))
  await assert.rejects(act({ action: 'handoff', ...key(row) }))
  const other = await claimTask(db, alpha)
  assert.ok(other)
  await assert.rejects(
    performTask(db, other, owner, null, fetch, async (n) => {
      if (n === 1) await act({ action: 'take', ...key(await find(next)) })
    }),
  )
  const held = await find(next)
  assert.equal(held.state, 'manual')
  assert.equal(held.completed, 1)
  assert.ok((await act({ action: 'handoff', ...key(held) })).graph)
  assert.equal((await find(next)).state, 'cancelled')
})

test('trusted sandbox and upgrade review isolate tenants and bind tests to digest, routes and policy', async (t) => {
  const { sign, trust } = await setup(t)
  const [r, , v2] = examples()
  const signed = sign(r)
  const { digest } = await publishRelease(db, signed)
  assert.equal((await partnerSandbox(signed)).digest, digest)
  await assert.rejects(partnerSandbox({ ...signed, release: { ...signed.release, notes: '篡改' } }))
  await assert.rejects(dev({ action: 'probe', remote: false, digest }, user(beta), beta))
  await assert.rejects(dev({ action: 'preview', source: r }, reviewer))
  await assert.rejects(dev({ action: 'preview', source: { ...r, code: 'not accepted' } }))
  const probe = { action: 'probe', remote: false, digest }
  const { receipt } = await dev(probe)
  const submit = { ...probe, action: 'submit', id: randomUUID(), receipt }
  await assert.rejects(dev({ ...submit, receipt: '0'.repeat(64) }))
  await dev(submit)
  const review = { action: 'review', id: submit.id, approve: true, reason: '合成样本与接入范围已核对' }
  await assert.rejects(dev(review, user(alpha, 'reviewer', 'owner')))
  await assert.rejects(dev(review, user(beta, 'reviewer'), beta))
  process.env.STUDIO_REQUIRE_CERTIFICATE = '1'
  t.after(() => {
    delete process.env.STUDIO_REQUIRE_CERTIFICATE
  })
  await assert.rejects(request(digest))
  await dev(review, reviewer)
  await dev(review, reviewer)
  assert.equal((await cert(digest)).status, 'certified')
  assert.equal((await query()).items.find((i) => i.digest === digest)?.installed, false)
  await market(db, alpha, reviewer, await request(digest))
  const second = await publishRelease(db, sign(v2))
  assert.ok((await cert(second.digest)).changes.length)
  assert.equal(v2.item.kind, 'module')
  const bad = await publishRelease(
    db,
    sign({
      ...v2,
      item: { ...v2.item, manifest: { ...v2.item.manifest, version: '1.2.0' }, metrics: ['fields'] },
    }),
  )
  assert.ok((await cert(bad.digest)).issues.length)
  const trial = await dev({ ...probe, digest: bad.digest })
  await assert.rejects(dev({ ...submit, digest: bad.digest, id: randomUUID(), receipt: trial.receipt }))
  await trust(createPublisher().publicKey)
  assert.ok(!(await cert(digest)))
})

test('runtime evidence creates one reviewed successor and executes only after approval', async () => {
  const id = await enqueue(prompt('使用长青制造方案包的示例数据检查结构'))
  await work()
  const { flow: ref } = await find(id)
  const e = await flow(ref)
  const key = { id: ref, version: e.version, seal: e.seal }
  await accept(key, e.trial.id)
  const before = (await tune(status)).items.find((v: any) => v.id === ref)
  assert.equal(before.count, 0)
  await invoke(alpha, { ...key, action: 'run', request: randomUUID() })
  const item = (await tune(status)).items.find((v: any) => v.id === ref)
  assert.ok(item.metrics.length && item.tips.length)
  const action = { action: 'trial', id: ref, model: false, evidence: item.evidence }
  await assert.rejects(tune({ ...action, evidence: before.evidence }))
  await assert.rejects(tune(action, user(beta), beta))
  await assert.rejects(tune(action, reviewer))
  const { id: job } = await tune(action)
  await assert.rejects(tune(action))
  assert.equal((await find(job)).state, 'approval')
  assert.equal(await work(), false)
  const candidate = await flow(ref)
  const review = {
    action: 'review',
    id: ref,
    version: candidate.version,
    trial: candidate.trial.id,
    seal: candidate.seal,
    approve: true,
    reason: '核对测试结果',
  }
  await assert.rejects(invoke(alpha, review, user(alpha, 'reviewer', 'owner')))
  await invoke(alpha, review, reviewer)
  await work()
  assert.equal((await find(job)).state, 'ready')
  assert.equal(await work(), false)
  const latest = await flow(ref)
  assert.equal(latest.health.count, 1)
  assert.ok(latest.health.modules.length > 2)
  const followup = (await tune(status)).items.find((v: any) => v.id === ref)
  assert.equal(followup.previous.source, 1)
  assert.equal(followup.previous.count, 1)
  assert.equal(followup.count, 1)
  assert.equal(latest.latest.mode, 'run')
  assert.equal(latest.latest.state, 'done')
  assert.equal(latest.version, 2)
})

test('policy changes and expiration cannot authorize a stale continuation', async () => {
  const id = await enqueue(prompt('设备包含编号'))
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${alpha},2,${alpha},${db.json(policy)},'owner','policy changed')`
  await work()
  const row = await db`select state from flow_tasks where id=${id}`
  assert.equal(row[0].state, 'failed')
  await db`update flow_tasks set created_at=now()-interval '8 days' where id=${id}`
  await claimTask(db, alpha)
  const [expired] = await db`select state,input from flow_tasks where id=${id}`
  assert.equal(expired.state, 'cancelled')
  assert.equal(expired.input, null)
})

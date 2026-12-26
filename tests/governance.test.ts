import { test } from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import {
  db,
  alpha,
  beta,
  status,
  user,
  query,
  invoke,
  request,
  reviewer,
  accept,
  setup,
  prompt,
  flow,
} from './market-fixture.ts'
import { governance, inspectNext, type RolloutView } from '../src/governance.ts'
import { partnerLimits, type LimitsView, type Limits } from '../src/partner-limits.ts'
import { autonomous } from '../src/autonomous.ts'
import { tuning } from '../src/tuning.ts'
import { market, publishRelease } from '../src/market.ts'
import { developer } from '../src/developer.ts'
import { builtins } from '../modules/builtins.ts'
import { examples } from '../solutions/market.ts'

const owner = user(alpha)
owner.view.mode = 'demo'
const limits = async (x: object, u = owner, s = alpha) =>
  (await partnerLimits(db, s, u, x)) as { items: LimitsView[] }
const item = async (d: string) => (await limits(status)).items.find((v) => v.digest === d)!
const control = async (x: object, u = owner, s = alpha) =>
  (await governance(db, s, u, x)) as unknown as { id: string; items: RolloutView[] }
const check = async (id: string) => (await control(status)).items.find((v) => v.id === id)!
const inspect = () => inspectNext(db, async () => owner, null, alpha)
const config = { minutes: 10, percent: 25, minimum: 1, warnings: 100, ms: 10000 }
const ref = (e: { id: string; version: number; seal: string }) => ({
  id: e.id,
  version: e.version,
  seal: e.seal,
})
const run = (e: Parameters<typeof ref>[0], request = randomUUID()) =>
  invoke(alpha, { action: 'run', ...ref(e), request }, owner)
const decide = (r: RolloutView) => ({
  action: 'review',
  id: r.id,
  revision: r.revision,
  evidence: r.evidence,
  approve: true,
  reason: '核对生效范围和预授权回滚',
})
async function change(id: string, intent: string) {
  const r = await check(id)
  await control({ action: 'propose', intent, id, revision: r.revision })
  await control(decide(await check(id)), reviewer)
}
async function configure(digest: string, next: Partial<Limits>) {
  const c = await item(digest)
  await limits({
    action: 'propose',
    digest,
    revision: c.revision,
    rules: { ...c.rules, ...next },
    impact: c.impact,
  })
  const cmd = {
    action: 'review',
    approve: true,
    digest,
    revision: c.revision + 1,
    reason: '合成输入和配额复核',
  }
  await assert.rejects(limits(cmd, owner))
  await assert.rejects(limits(cmd, user(beta, 'reviewer'), beta))
  await limits(cmd, reviewer)
  await assert.rejects(limits(cmd, reviewer))
}
async function original(question = '使用长青制造方案包的示例数据检查结构') {
  const k = await autonomous(db, alpha, owner, prompt(question))
  const before = await flow(k.id)
  await accept(ref(before), before.trial.id)
  const v = await flow(k.id)
  assert.equal((await run(v)).state, 'done')
  return v
}
async function trial(id: string) {
  const snapshot = (await tuning(db, alpha, owner, status)) as { items: { id: string; evidence: string }[] }
  const v = snapshot.items.find((v) => v.id === id)!
  return (await tuning(db, alpha, owner, {
    action: 'trial',
    model: false,
    id,
    evidence: v.evidence,
    rollout: config,
  })) as { id: string }
}

test('leased watches are independent, scoped and stop after grant loss', async () => {
  const v = await original()
  const cmd = { action: 'watch', id: v.id, version: 1, config }
  await assert.rejects(control(cmd, user(alpha)), /委托/)
  await assert.rejects(control(cmd, reviewer))
  const { id } = await control(cmd)
  await assert.rejects(control(cmd))
  assert.equal(await inspect(), false)
  assert.ok(!(await control(status, user(beta), beta)).items.length)
  const review = decide(await check(id))
  await assert.rejects(control(review, user(beta, 'reviewer'), beta))
  await assert.rejects(control(review, user(alpha, 'reviewer', 'owner')))
  await control(review, reviewer)
  await assert.rejects(control(review, reviewer))
  const work = await Promise.all([inspect(), inspect()])
  assert.equal(work.filter(Boolean).length, 1)
  const r = await check(id)
  assert.equal(r.metrics[0].source, 'probe')
  assert.equal(r.metrics[0].n, 1)
  assert.equal(r.current.length, 0)
  await control({ id, action: 'inspect', revision: r.revision })
  await inspectNext(db, async () => user(beta), null, alpha)
  assert.equal((await check(id)).state, 'finished')
  assert.equal(await inspect(), false)
})
test('no approval bypass, replay-safe balanced assignment, fresh review at expansion, promotion and rollback', async () => {
  const v = await original(),
    { id } = await trial(v.id)
  const [draft] = await db<
    { id: string; version: number; seal: string; trial: string }[]
  >`select * from composition_versions where space=${alpha} and id=${v.id} and version=2`
  await assert.rejects(
    invoke(
      alpha,
      { ...ref(draft), action: 'review', approve: true, trial: draft.trial, reason: '普通发布' },
      reviewer,
    ),
  )
  await assert.rejects(run(draft))
  await control(decide(await check(id)), reviewer)
  const warmup = await run(v)
  assert.equal(warmup.state, 'done')
  assert.equal(warmup.rollout, undefined)
  await inspect()
  const r = await check(id)
  assert.equal(r.metrics.length, 2)
  assert.ok(!r.ready)
  await assert.rejects(change(id, 'expand'))
  const ids = Array.from({ length: 4 }, () => randomUUID())
  const traffic = await Promise.all(ids.map((k) => run(v, k)))
  assert.deepEqual(traffic.map((t) => t.edition).sort(), [1, 1, 1, 2])
  assert.equal((await run(v, ids[0])).edition, traffic[0].edition)
  const after = await check(id)
  assert.ok(after.ready)
  assert.equal(
    after.current.reduce((a, m) => a + m.n, 0),
    4,
  )
  await control({ action: 'propose', id, revision: after.revision, intent: 'expand' })
  const review = decide(await check(id))
  await run(v)
  await assert.rejects(control(review, reviewer), /刷新/)
  await control(decide(await check(id)), reviewer)
  assert.equal((await check(id)).percent, 50)
  await inspect()
  await run(v)
  await run(v)
  await change(id, 'promote')
  assert.equal((await flow(v.id)).version, 2)
  await assert.rejects(run(v))
  await inspect()
  const live = await run(draft)
  assert.equal(live.edition, 2)
  await change(id, 'rollback')
  assert.equal((await check(id)).state, 'rolled')
  assert.equal((await flow(v.id)).version, 1)
  assert.equal((await run(v)).state, 'done')
  await assert.rejects(run(draft))
})

test('independently approved upload and package scopes, version-specific worker quota and automatic restoration', async (t) => {
  const { sign } = await setup(t)
  const [m1, , m2] = examples()
  const a = await publishRelease(db, sign(m1))
  await market(db, alpha, reviewer, await request(a.digest))
  const v = await original('用长青制造方案包的示例数据检查资料完整度')
  assert.ok(v.graph.nodes.some((n: { use: string }) => n.use === 'addon-' + a.digest.slice(0, 28)))
  const b = await publishRelease(db, sign(m2))
  await market(db, alpha, reviewer, await request(b.digest, a.digest))
  assert.ok(!(await limits(status, user(beta), beta)).items.some((v) => v.digest === a.digest))
  const { id } = await trial(v.id)
  assert.match((await check(id)).change, /1.1.0/)
  await control(decide(await check(id)), reviewer)
  await inspect()
  assert.equal((await check(id)).state, 'canary')
  for (let i = 0; i < 4; i++) assert.equal((await run(v)).state, 'done')
  await change(id, 'expand')
  await inspect()
  await run(v)
  await run(v)
  await change(id, 'promote')
  await inspect()
  const newer = await flow(v.id)
  assert.equal(newer.version, 2)
  await configure(b.digest, { packages: false })
  assert.equal((await run(newer)).state, 'failed')
  const restored = await check(id)
  assert.equal(restored.state, 'rolled')
  assert.match(restored.note, /回滚/)
  assert.equal((await item(b.digest)).denied, 1)
  assert.equal((await run(v)).state, 'done')
  await configure(b.digest, { mode: 'paused' })
  assert.ok(!(await item(b.digest)).installed)
  await configure(b.digest, { mode: 'retired' })
  await assert.rejects(configure(b.digest, { mode: 'enabled' }))
  assert.ok((await query()).items.some((a) => a.digest === b.digest && !a.installed))
})

test('parallel service probes share reservations and cannot return results after suspension', async (t) => {
  const { manifest, run } = builtins.get('studio-quality')!
  const pin = { ...manifest, id: 'meter', title: '测试计量' }
  function latch() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }
  const active = latch(),
    go = latch()
  let calls = 0
  const service = createServer(async (req, res) => {
    const data = []
    for await (const chunk of req) data.push(chunk)
    calls++
    active.resolve()
    await go.promise
    res.end(JSON.stringify({ manifest: pin, value: run(JSON.parse(Buffer.concat(data).toString())) }))
  })
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  const address = service.address()
  assert.ok(address && typeof address !== 'string')
  process.env.STUDIO_MODULE_KEY_LAB = randomUUID()
  t.after(() => {
    go.resolve()
    service.close()
    delete process.env.STUDIO_MODULE_KEY_LAB
  })
  const { sign } = await setup(t, [
    {
      id: pin.id,
      version: pin.version,
      url: 'http://127.0.0.1:' + address.port,
      tokenEnv: 'STUDIO_MODULE_KEY_LAB',
    },
  ])
  const { digest } = await publishRelease(
    db,
    sign({ ...examples()[0], item: { kind: 'module', manifest: pin } }),
  )
  const probe = () => developer(db, alpha, owner, { action: 'probe', digest, remote: true })
  await configure(digest, { concurrent: 1, perMinute: 2 })
  const call = probe()
  await active.promise
  await assert.rejects(probe(), /并发/)
  await configure(digest, { mode: 'paused' })
  go.resolve()
  await assert.rejects(call, /策略/)
  assert.equal(calls, 1)
  await configure(digest, { mode: 'enabled' })
  await assert.rejects(probe(), /每分钟/)
  assert.equal(calls, 2)
  assert.equal((await item(digest)).failed, 1)
})

test('patrol discovers a lost candidate run, rolls back once and fences the 90 second lease', async () => {
  const v = await original()
  const { id } = await trial(v.id)
  const approval = decide(await check(id))
  await control(approval, reviewer)
  await inspect()
  const r = await check(id)
  // A crashed process has no completion callback and sends no follow-up requests.
  const missing = randomUUID()
  await db`insert into composition_runs(space,issuer,flow,version,id,mode,member,digest,state,rollout,created_at)
 values(${alpha},${alpha},${v.id},2,${missing},'run','owner','fixture','running',${id},now()-interval '11 minutes')`
  await control({ action: 'inspect', id, revision: r.revision })
  assert.ok(await inspect())
  const stopped = await check(id)
  assert.equal(stopped.state, 'rolled')
  assert.match(stopped.note, /超时/)
  assert.equal(stopped.metrics.find((m) => m.source === 'traffic')?.failed, 1)
  const restored = await flow(v.id)
  assert.equal(restored.version, 1)
  assert.ok(restored.active)
  const draft = await invoke(alpha, { action: 'save', id: v.id, base: restored.head, graph: v.graph })
  assert.equal(draft.version, 3)
  assert.equal(await inspect(), false)
  await assert.rejects(control(approval, reviewer))
})
test('a rejected pilot never receives traffic and cannot block a later reviewed experiment', async () => {
  const v = await original()
  const { id } = await trial(v.id)
  await control({ ...decide(await check(id)), approve: false }, reviewer)
  assert.equal((await check(id)).state, 'rejected')
  assert.equal((await run(v)).edition, undefined)
  const next = await trial(v.id)
  await control(decide(await check(next.id)), reviewer)
  await db`update flow_rollouts set lease=${randomUUID()},expires_at=clock_timestamp()+interval '50 seconds' where space=${alpha} and id=${next.id}`
  assert.equal(await inspect(), false)
  await db`update flow_rollouts set expires_at=clock_timestamp()-interval '1 second' where space=${alpha} and id=${next.id}`
  assert.ok(await inspect())
  const active = await check(next.id)
  assert.equal(active.candidate, 3)
  assert.ok(active.checked)
  await change(next.id, 'rollback')
})

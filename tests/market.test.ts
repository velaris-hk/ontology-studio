import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { builtins } from '../modules/builtins.ts'
import { after, before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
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
import { createPublisher, seal, type Release } from '../modules/market.ts'
import { examples } from '../solutions/market.ts'
import { market, publishRelease, type MarketItem } from '../src/market.ts'
import { autonomous } from '../src/autonomous.ts'
import { compositions } from '../src/compositions.ts'
const reviewer = user(alpha, 'reviewer')
const query = async (s = alpha) => (await market(db, s, user(s), status)) as { items: MarketItem[] }
const request = async (digest: string, previous: string | null = null, s = alpha) => {
  const cmd = { action: 'request', id: randomUUID(), digest, previous }
  await market(db, s, user(s), cmd)
  return { action: 'review', id: cmd.id, digest, approve: true, reason: '独立复核能力与范围' }
}
const prompt = (question: string) => ({
  id: randomUUID(),
  action: 'generate',
  question,
  files: [],
  useModel: false,
})
const accept = async (key: object, trial: string) => {
  await invoke(alpha, { action: 'submit', ...key, trial })
  await invoke(alpha, { action: 'review', ...key, trial, approve: true, reason: '核对模拟通过' }, reviewer)
}
const flow = async (id: string) => (await invoke(alpha, status)).editions.find((e: any) => e.id === id)
async function setup(t: import('node:test').TestContext, routes: object[] = []) {
  const dir = await mkdtemp(join(tmpdir(), 'partner-'))
  const keys = createPublisher(),
    publisher = 'lab-' + randomUUID().slice(0, 8)
  process.env.STUDIO_MARKET = join(dir, 'trust.json')
  const trust = async (publicKey = keys.publicKey) =>
    writeFile(
      process.env.STUDIO_MARKET!,
      JSON.stringify([{ id: publisher, name: '测试发布方', publicKey, spaces: [alpha], routes }]),
    )
  await trust()
  t.after(async () => {
    delete process.env.STUDIO_MARKET
    await rm(dir, { recursive: true })
  })
  const sign = (r: Release) => seal({ ...r, publisher }, keys.privateKey)
  return { sign, publisher, trust }
}

test('signed partner modules and solutions require review and pin both old and new versions', async (t) => {
  const { sign, publisher, trust } = await setup(t)
  const [m1, p1, m2, p2] = examples()
  const signed = sign(m1)
  await assert.rejects(publishRelease(db, { ...signed, release: { ...signed.release, notes: '改动' } }))
  await assert.rejects(
    publishRelease(db, { ...signed, release: { ...signed.release, url: 'https://example.com' } }),
  )
  const a = await publishRelease(db, signed)
  assert.equal((await publishRelease(db, signed)).digest, a.digest)
  await assert.rejects(publishRelease(db, sign({ ...m1, notes: '覆盖已发布版本' })))
  const pack = await publishRelease(
    db,
    sign({ ...p1, requires: [{ id: 'completeness', publisher, minimum: '1.0.0' }] }),
  )
  await assert.rejects(request(pack.digest))
  assert.equal(
    (await query(beta)).items.some((i) => i.digest === a.digest),
    false,
  )
  assert.equal(
    (await invoke(alpha, status)).offers.some((i: any) => i.digest === a.digest),
    true,
  )
  assert.equal(
    (await invoke(beta, status)).offers.some((i: any) => i.digest === a.digest),
    false,
  )
  await assert.rejects(autonomous(db, alpha, user(alpha), prompt('使用资料完整度来检查设备')), /申请安装/)
  await assert.rejects(request(a.digest, null, beta))
  const approve = await request(a.digest)
  await assert.rejects(market(db, alpha, user(alpha, 'reviewer', 'owner'), approve))
  await assert.rejects(market(db, alpha, user(alpha), approve))
  await assert.rejects(market(db, beta, user(beta, 'reviewer'), approve))
  await market(db, alpha, reviewer, approve)
  await market(db, alpha, reviewer, approve)
  await market(db, alpha, reviewer, await request(pack.digest))
  const body = prompt('用资产台账方案包示例检查资料完整度')
  const key = await autonomous(db, alpha, user(alpha), body)
  const v1 = await flow(key.id)
  assert.equal(v1.trial.state, 'done')
  assert.equal(v1.planning.impact.records, 2)
  const alias = v1.graph.nodes.find((n: any) => n.use.startsWith('addon-')).use
  await accept(key, v1.trial.id)
  const second = await publishRelease(db, sign(m2))
  const nextPack = await publishRelease(db, sign(p2))
  await assert.rejects(request(second.digest))
  await market(db, alpha, reviewer, await request(second.digest, a.digest))
  await market(db, alpha, reviewer, await request(nextPack.digest, pack.digest))
  const v2 = await flow((await autonomous(db, alpha, user(alpha), { ...body, id: randomUUID() })).id)
  assert.equal(v2.planning.impact.fields, v1.planning.impact.fields + 1)
  assert.notEqual(v2.graph.nodes.find((n: any) => n.use.startsWith('addon-')).use, alias)
  assert.equal((await invoke(alpha, { action: 'run', ...key, request: randomUUID() })).state, 'done')
  await assert.rejects(invoke(beta, { action: 'validate', graph: v2.graph }))
  await trust(createPublisher().publicKey)
  assert.ok((await flow(key.id)).stale)
  await assert.rejects(invoke(alpha, { action: 'run', ...key, request: randomUUID() }))
})

test('local discovery uses headers, not values, and repairs a consistent delimiter mismatch', async (t) => {
  const { sign } = await setup(t)
  const { digest } = await publishRelease(db, sign({ ...examples()[0], tags: ['检测批号'] }))
  await market(db, alpha, reviewer, await request(digest))
  const input = (text: string) => ({
    ...prompt('检查资料'),
    files: [{ name: '检测单.csv', data: Buffer.from(text).toString('base64') }],
  })
  const plan = await flow((await autonomous(db, alpha, user(alpha), input('检测批号\t日期\nAB1\t2026'))).id)
  assert.equal(plan.trial.state, 'done')
  assert.equal(plan.planning.impact.fields, 2)
  assert.equal(plan.planning.impact.records, 1)
  assert.match(plan.planning.corrections.join(), /分隔符/)
  assert.ok(plan.graph.nodes.some((n: any) => n.use.startsWith('addon-')))
  const control = await flow((await autonomous(db, alpha, user(alpha), input('编号,备注\nAB1,检测批号'))).id)
  assert.ok(!control.graph.nodes.some((n: any) => n.use.startsWith('addon-')))
  const onlyText = await flow(
    (await autonomous(db, alpha, user(alpha), prompt('检查单包含编号和日期，检查关联覆盖'))).id,
  )
  assert.equal(onlyText.planning.impact.types, 1)
  assert.equal(onlyText.planning.impact.fields, 2)
})

test('real worker dispatch requires consent and rechecks pins before one bounded retry', async (t) => {
  const m = builtins.get('studio-quality')!
  let calls = 0
  const pin = { ...m.manifest, title: '校对专员', id: 'inspector' }
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + process.env.STUDIO_MODULE_KEY_INSPECTOR) {
      res.writeHead(403)
      res.end()
      return
    }
    const data: Buffer[] = []
    for await (const c of req) data.push(c)
    if (!calls++) {
      res.writeHead(503)
      res.end()
      return
    }
    res.end(JSON.stringify({ manifest: pin, value: m.run(JSON.parse(Buffer.concat(data).toString())) }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  process.env.STUDIO_MODULE_KEY_INSPECTOR = randomUUID()
  t.after(() => {
    server.close()
    delete process.env.STUDIO_MODULE_KEY_INSPECTOR
  })
  const { sign } = await setup(t, [
    {
      id: pin.id,
      version: pin.version,
      url: 'http://127.0.0.1:' + addr.port,
      tokenEnv: 'STUDIO_MODULE_KEY_INSPECTOR',
    },
  ])
  const pkg = await publishRelease(db, sign({ ...examples()[0], item: { kind: 'module', manifest: pin } }))
  await market(db, alpha, reviewer, await request(pkg.digest))
  const input = prompt('设备包含编号和名称，调用校对专员')
  await assert.rejects(autonomous(db, alpha, user(alpha), input))
  assert.equal(calls, 0)
  const worker = (await invoke(alpha, status)).capabilities.find((item: any) => item.title === pin.title)
  const key = await autonomous(db, alpha, user(alpha), { ...input, external: [worker.key] })
  const row = await flow(key.id)
  assert.equal(row.trial.state, 'done')
  assert.equal(row.planning.attempts, 2)
  assert.equal(row.planning.impact.services, 1)
  assert.equal(calls, 2)
})
test('one model plan per request, only text and generic capabilities go to provider', async (t) => {
  const env = { ...process.env }
  process.env.STUDIO_AI_PROVIDER = 'gemini'
  process.env.GEMINI_API_KEY = randomUUID()
  t.after(() => {
    for (const k of ['GEMINI_API_KEY', 'STUDIO_AI_PROVIDER']) {
      if (env[k]) process.env[k] = env[k]
      else delete process.env[k]
    }
  })
  let requests = 0
  const send: typeof fetch = async (_url, init) => {
    requests++
    assert.doesNotMatch(String(init?.body), /reader|PRIVATE|secret.csv|addon-/)
    const json = {
      source: 'workspace',
      checks: ['studio-coverage', 'unavailable', 'agent'],
      samples: false,
      extract: false,
      limit: 150,
    }
    return Response.json({
      modelVersion: 'planner',
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(json) }] } }],
    })
  }
  const b = {
    ...prompt('设备包含编号和名称，允许告警不超过 1 条'),
    useModel: true,
    files: [{ name: 'secret.csv', data: Buffer.from('编号,位置\nA1,PRIVATE').toString('base64') }],
  }
  const run = () => autonomous(db, alpha, user(alpha), b, null, send)
  const pair = await Promise.all([run(), run()])
  assert.deepEqual(pair[0], pair[1])
  assert.deepEqual(await run(), pair[0])
  assert.equal(requests, 1)
  const v = await flow(b.id)
  assert.equal(v.planning.engine, 'planner')
  assert.equal(v.trial.state, 'done')
  assert.ok(v.planning.corrections.length >= 2)
  assert.ok(v.graph.nodes.some((n: any) => n.use === 'gate' && n.limit === 1))
  assert.doesNotMatch(JSON.stringify(v), /secret.csv|PRIVATE|reader/)
  await assert.rejects(autonomous(db, alpha, user(alpha), { ...b, question: '不同输入' }))
})
test('AI cannot skip business gates, approve its own run or access a different tenant', async () => {
  const b = prompt('用皓湖电商方案包的示例试算规则，超过 0 条告警就停止')
  await assert.rejects(
    autonomous(db, alpha, user(alpha), prompt('告警上限 3 条，超过 2 条告警就停止')),
    /不一致/,
  )
  for (const u of [
    reviewer,
    user(alpha, 'viewer'),
    user(alpha, 'operator'),
    user(beta),
    user(alpha, 'owner', 'owner', beta),
  ])
    await assert.rejects(autonomous(db, alpha, u, b))
  const k = await autonomous(db, alpha, user(alpha), b)
  const result = await flow(k.id)
  assert.equal(result.latest.state, 'failed')
  assert.equal(result.trial, undefined)
  assert.equal(result.planning.attempts, 1)
  await assert.rejects(invoke(alpha, { ...k, action: 'submit', trial: result.latest.id }))
  await assert.rejects(autonomous(db, beta, user(beta), prompt('双入口对账')))
  await assert.rejects(invoke(beta, { ...k, action: 'simulate', request: randomUUID() }))
})
test('candidate is opt-in, private to its author and workspace, and expires after seven days', async () => {
  const input = {
    ...prompt('设备包含编号和名称'),
    files: [{ name: '设备.csv', data: Buffer.from('编号,名称\nEQ1,PRIVATE_TARGET').toString('base64') }],
  }
  const simple = await autonomous(db, alpha, user(alpha), input)
  assert.equal((await flow(simple.id)).prepared, false)
  const key = await autonomous(db, alpha, user(alpha), { ...input, id: randomUUID(), prepare: true })
  const draft = await flow(key.id)
  assert.equal(draft.prepared, true)
  assert.doesNotMatch(JSON.stringify(draft), /PRIVATE_TARGET/)
  const transfer = { ...key, action: 'prepare', trial: draft.trial.id }
  await assert.rejects(invoke(alpha, transfer))
  await accept(key, draft.trial.id)
  await assert.rejects(invoke(alpha, transfer, user(alpha, 'owner', 'another-owner')))
  await assert.rejects(invoke(beta, transfer))
  const [row] = await db`select count(*)::int as retained from composition_previews where space=${alpha}`
  assert.equal(row.retained, 1)
  await db`update composition_previews set created_at=now()-interval '7 days' where space=${alpha} and flow=${key.id}`
  assert.equal((await flow(key.id)).prepared, false)
  await assert.rejects(invoke(alpha, transfer))
  const [after] = await db`select count(*)::int as retained from composition_previews where space=${alpha}`
  assert.equal(after.retained, 0)
})

test('workspace approval cannot outlive the requesting policy', async () => {
  const item = (await query(beta)).items.find((i) => i.version === '1.0.0')!
  const cmd = await request(item.digest, null, beta)
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${beta},2,${beta},${db.json(policy)},'owner','new policy')`
  const approver = user(beta, 'reviewer')
  approver.view.version = 2
  await assert.rejects(market(db, beta, approver, cmd))
})

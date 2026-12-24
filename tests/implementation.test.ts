import postgres from 'postgres'
import { seed } from '../examples/haohu.ts'
import { seedReceipts } from '../src/feed-lab.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { migrate, pool } from '../src/db.ts'
import { center } from '../src/config-center.ts'
import { context } from '../src/config-runtime.ts'
import { compare, replayHistory } from '../src/history-replay.ts'
import {
  activeDefinition,
  discover,
  grounded,
  implementation,
  indexFields,
  fingerprint,
  assertSafe,
  modelInput,
} from '../src/implementation.ts'
import { askModel, provider } from '../src/model-gateway.ts'
import { resultSchema, type Intent } from '../src/config-language.ts'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy } from '../examples/access.ts'
import { type Access } from '../src/access.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool()
const directory = demoDirectory()
const user = directory.members[0]
const policy = firstPolicy(directory, user, true)
function account(key: string, id: string): Access {
  const current = policy.profiles.find((p) => p.key === key)!
  return {
    identity: { directory, user, issuer: 'demo', mode: 'demo' },
    policy,
    actor: { id, role: current.role },
    spaces: [],
    session: { subject: id, issuer: 'demo', selected: new Map(), last: Date.now(), confirmed: true },
    view: { version: 0, current, choices: [], subject: id, label: id, mode: 'demo' },
  }
}
const admin = account('owner', 'author'),
  reviewer = account('reviewer', 'reader')

const schema = 'impl_' + randomUUID().replaceAll('-', '')
const temp = postgres(process.env.DATABASE_URL!, { connection: { search_path: schema }, onnotice: () => {} })
const s = 'haohu'
const c = {
  origin: 'http://127.0.0.1:1',
  companyId: randomUUID(),
  version: 'haohu-demo',
  steps: ['O04', 'O09', 'R12'].map((code) => ({
    code,
    name: '测试节点' + code,
    mode: 'review',
    role: code === 'R12' ? 'finance' : 'care',
  })),
} as Connection
const definition = {
  version: c.version,
  enabled: true,
  scene: 'return',
  rev: 1,
  stepCount: c.steps.length,
  name: '退款',
}
const read = async () => ({ definitions: [definition] })
const intent = (cap = 1200) =>
  resultSchema.parse({
    title: '差异处理',
    summary: '按制度执行，保留权限',
    reuse: ['Receipt'],
    routes: [
      { node: 'O04', source: 'api', entries: ['native', 'agent'], reviewer: 'care', targets: ['R10', 'R12'] },
      {
        node: 'O09',
        source: 'postgres',
        entries: ['native', 'agent'],
        reviewer: 'finance',
        targets: ['R02', 'R10', 'R12'],
      },
      {
        node: 'R12',
        source: 'feishu',
        entries: ['native', 'agent'],
        reviewer: 'ops',
        targets: ['R12'],
        thresholdFen: cap,
      },
    ],
  }) as Intent
const reply =
  (value: unknown): typeof fetch =>
  async (url, req) => {
    assert.equal(new Headers(req?.headers).get('x-goog-api-key'), 'scoped-test')
    assert.equal(req?.redirect, 'error')
    assert.match(
      String(url),
      /^https:\/\/(www|nocfapi)\.97api\.com\/v1beta\/models\/gemini-4-neon:generateContent$/,
    )
    assert.doesNotMatch(String(req?.body), /179\.99|17999|LOCAL-ONLY|scoped-test|evidence_id/)
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
      usageMetadata: { totalTokenCount: 82 },
    })
  }
const scope = () => context(temp, s, admin, c)
const discoverDemo = async () => discover(temp, s, admin, c, await scope(), { demo: true }, read)
before(async () => {
  Object.assign(process.env, {
    STUDIO_AI_PROVIDER: '97api',
    STUDIO_AI_MODEL: '',
    GEMINI_API_KEY: 'google-fixture',
    API97_GEMINI_KEY: 'scoped-test',
    API97_BASE_URL: 'https://www.97api.com',
  })
  await db`create schema ${db(schema)}`
  await migrate(temp)
  await seed(temp, true)
  await seedReceipts(temp)
})
after(async () => {
  await temp.end()
  await db`drop schema ${db(schema)} cascade`
  await db.end()
})

test('97API pins the origin, requires a separate key and does not forward on failure', async () => {
  const shape = z.object({ ok: z.boolean() })
  for (const edge of ['www', 'nocfapi']) {
    process.env.API97_BASE_URL = 'https://' + edge + '.97api.com'
    const { receipt } = await askModel('system', 'goal', shape, reply({ ok: true }))
    assert.equal(receipt.kind, '97api')
  }
  process.env.API97_BASE_URL = 'https://www.97api.com.invalid'
  assert.equal(provider(), null)
  process.env.API97_BASE_URL = 'https://www.97api.com'
  process.env.API97_GEMINI_KEY = ''
  assert.equal(provider(), null)
  process.env.API97_GEMINI_KEY = 'scoped-test'
  let calls = 0
  await assert.rejects(
    askModel('system', 'goal', shape, async () => {
      calls++
      return new Response('private', { status: 401 })
    }),
    (e: any) => e.status === 502 && !e.message.includes('private'),
  )
  assert.equal(calls, 1)
})
test('disabled, mismatched, duplicated and unreachable definitions stop discovery', async () => {
  for (const broken of [{ enabled: false }, { stepCount: 4 }, { version: 'unregistered' }]) {
    await assert.rejects(
      activeDefinition(c, async () => ({ definitions: [{ ...definition, ...broken }] })),
      /不一致/,
    )
  }
  await assert.rejects(
    activeDefinition(c, async () => ({ definitions: [definition, definition] })),
    /不一致/,
  )
  await assert.rejects(
    activeDefinition(c, async () => {
      throw Error()
    }),
    /无法从智脉/,
  )
})
test('secrets, invalid workbooks, missing grants and cross-tenant reads are refused', async () => {
  assert.throws(() => assertSafe('password=hidden'), /凭据/)
  assert.equal(fingerprint({ x: 1, y: [2, 3] }), fingerprint({ y: [2, 3], x: 1 }))
  await assert.rejects(center(temp, s, reviewer, c, 'discover', { demo: true }), (e: any) => e.status === 403)
  const ctx = await scope()
  const file = (name: string, text: string) => ({ name, data: Buffer.from(text).toString('base64') })
  for (const f of [file('a.xlsx', 'wrong'), file('a.md', '密钥：hidden'), file('a.csv', '对象,对象\na,b')]) {
    await assert.rejects(discover(temp, s, admin, c, ctx, { files: [f] }, read))
  }
  const d = await discoverDemo()
  assert.equal(d.feeds.length, 0)
  assert.throws(() => grounded(d, intent()), /授权连接/)
  for (const [tenant, actor] of [
    [s, 'other'],
    ['other', admin.actor.id],
  ]) {
    await assert.rejects(implementation(temp, tenant, d.id, actor, c, ctx, read), /找不到本人/)
  }
  await assert.rejects(
    implementation(temp, s, d.id, admin.actor.id, c, ctx, async () => ({
      definitions: [{ ...definition, rev: 2 }],
    })),
    /已变化/,
  )
})
test('sheet names opt in to local replay. Ambiguous aliases and unrelated columns never supply facts', async () => {
  const ctx = await scope()
  const d = await discover(
    temp,
    s,
    admin,
    c,
    ctx,
    {
      files: [
        {
          name: 'history.csv',
          data: Buffer.from('entry,允许路径,未分摊金额（元）,客户\nagent,仅退款,12.01,LOCAL-ONLY').toString(
            'base64',
          ),
        },
      ],
    },
    read,
  )
  const input = await implementation(temp, s, d.id, admin.actor.id, c, ctx, read)
  assert.equal(input.samples[0].facts['Allocation.unallocated'], 1201)
  assert.doesNotMatch(JSON.stringify(input), /LOCAL-ONLY/)
  assert.doesNotMatch(JSON.stringify(modelInput(d)), /12.01|LOCAL-ONLY/)
  const field = { key: 'amount', label: '金额', type: 'money' as const, required: true }
  const index = indexFields(
    { links: [], types: ['A', 'B'].map((key) => ({ key, label: key, fields: [field] })) },
    [],
  )
  assert.equal(index('金额').ambiguous, true)
  assert.equal(index('A.amount').key, 'A.amount')
})
test('live rule compiler replays both paths and detects mismatched source, reviewer, cap and missing routes', async () => {
  const proposal = await center(temp, s, admin, c, 'describe', { text: '启用演练规则' }, reply(intent(1000)))
  assert.ok('id' in proposal)
  const id = proposal.id
  await center(temp, s, admin, c, 'simulate', { id, revision: 1 })
  await center(temp, s, reviewer, c, 'review', { id, revision: 2, note: '演练授权', accept: true })
  await center(temp, s, admin, c, 'publish', { id, revision: 3 })
  const d = await discoverDemo()
  assert.equal(d.feeds.length, 3)
  assert.equal(d.tables.find((t) => t.history)?.columns.filter((t) => t.key).length, 8)
  assert.equal(d.clauses.length, 7)
  assert.doesNotMatch(JSON.stringify(d), /179\.99|17999|samples|LOCAL-ONLY/)
  grounded(d, intent())
  for (const modify of [
    (v: Intent) => v.routes.pop(),
    (v: Intent) => (v.routes[1].reviewer = 'ops'),
    (v: Intent) => (v.routes[0].source = 'feishu'),
    (v: Intent) => (v.routes[2].thresholdFen = 999),
    (v: Intent) => v.routes[0].targets.pop(),
  ]) {
    const v = intent()
    modify(v)
    assert.throws(() => grounded(d, v))
  }
  const ctx = await scope()
  const input = await implementation(temp, s, d.id, admin.actor.id, c, ctx, read)
  const old = ctx.program,
    next = structuredClone(old)
  const cap = next.find((r) => r.binding?.node === 'R12')!
  cap.expression = 'Allocation.unallocated <= 1200'
  const model = ctx.catalog.model
  const { uploaded: b } = await replayHistory(temp, s, c, input, model, old, next, intent())
  assert.deepEqual(
    [b.total, b.compared, b.skipped, b.native, b.agent, b.before, b.after, b.changed],
    [8, 8, 0, 4, 4, 16, 12, 4],
  )
  assert.equal(b.byNode.find((n) => n.node === 'R12')?.removed, 4)
  const broken = { ...input.samples[0], facts: {} }
  const observed = { ...input.samples[0], visited: ['O04'], observed: [] }
  const result = compare([observed, broken], model, old, next, intent())
  assert.equal(result.skipped, 1)
  assert.equal(result.byNode[0].added, 1)
  await assert.rejects(
    replayHistory(temp, s, c, { snapshot: d, samples: [broken] }, model, old, next, intent()),
    /缺少/,
  )
  const value = { snapshot: d, samples: [...input.samples, broken] }
  await assert.rejects(replayHistory(temp, s, c, value, model, old, next, intent()), /无法回放/)
})
test('real validation and rollback protect replay at review and publish, including source revocation', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: await read() }))
  const d = await discoverDemo()
  const make = async () => {
    const row = await center(
      temp,
      s,
      admin,
      c,
      'describe',
      { discovery: d.id, text: '按规则表实施' },
      reply(intent()),
    )
    assert.ok('id' in row)
    const id = row.id
    await center(temp, s, admin, c, 'simulate', { id, revision: 1 })
    await center(temp, s, reviewer, c, 'review', { id, revision: 2, note: '审核演练', accept: true })
    return { id, revision: 3 }
  }
  const plan = await make()
  await temp`update implementation_inputs set samples=jsonb_set(samples,'{0,facts,Allocation.unallocated}','1210') where id=${d.id}`
  await assert.rejects(center(temp, s, admin, c, 'publish', plan), /不一致/)
  assert.equal((await scope()).base.rules, 1)
  await temp`update proof_feeds set enabled=false where node='O04'`
  await assert.rejects(center(temp, s, admin, c, 'publish', plan), /已变化/)
  assert.equal((await discoverDemo()).feeds.length, 2)
})

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool } from '../src/db.ts'
import { seed } from '../examples/haohu.ts'
import { preset, type Kind } from '../examples/feeds.ts'
import { initialPolicy, defaultDocs } from '../examples/verification.ts'
import { capabilities } from '../examples/recovery.ts'
import { feedCommand, feeds, onFailure, resolveFeed, sync, tick } from '../src/feeds.ts'
import { seedReceipts, sampleRows } from '../src/feed-lab.ts'
import { feedSchema, validateFeed, materialize } from '../src/feed-schema.ts'
import { allowedAddress, fetchRows, pull } from '../src/feed-adapters.ts'

assert.ok(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === '/studio_test')
const db = pool(),
  s = 'haohu',
  owner = { id: '演练', role: 'owner' as const }
const sample = (node = 'O09', kind: Kind = 'postgres') => {
  const base = { ...capabilities[node].preset, documents: defaultDocs(node), verification: 'required' as const }
  const plan = { ...base, policy: initialPolicy(node, base) }
  const config = preset(
    kind,
    node,
    plan.policy.fields.map((x) => x.column),
  )
  config.title = 'feed-' + randomUUID().slice(0, 10)
  return { node, plan, config, access: {} }
}
before(async () => {
  await migrate(db)
  await seed(db)
  await seedReceipts(db)
})
after(() => db.end({ timeout: 3 }))
test('地址、密钥与参数约束', () => {
  for (const addr of [
    '127.1.2.3',
    'localhost',
    '10.0.1.2',
    '0.0.0.0',
    '169.254.169.254',
    '192.168.3.1',
    '224.0.1.2',
    '::1',
  ])
    assert.equal(allowedAddress(addr), false)
  assert.equal(allowedAddress('10.4.5.8', ['10.4.5.8']), true)
  assert.equal(allowedAddress('127.0.0.1', ['127.0.0.1']), false)
  const { config } = sample('O04', 'api')
  assert.throws(() => validateFeed(config, { secret: 'private' }))
  for (const endpoint of ['http://example.com', 'https://a:b@example.com', 'https://example.com?key=x'])
    assert.throws(() => validateFeed({ ...config, demo: false, endpoint }, {}))
  assert.throws(() => feedSchema.parse({ ...config, sql: 'select true' }))
  assert.throws(() => validateFeed({ ...config, maxAge: config.every }, {}))
  assert.throws(() => validateFeed({ ...config, mapping: config.mapping.slice(1) }, {}))
  const pg = sample().config
  assert.throws(() =>
    validateFeed(
      { ...pg, demo: false, host: 'db.example.com', database: 'db', table: 'not a table' },
      { user: 'test', secret: 'test' },
    ),
  )
})
test('飞书租户令牌、字段投影、查询和翻页通过相同传输接口', async () => {
  const { config } = sample('R12', 'feishu')
  const reqs: string[] = []
  const rows = await fetchRows(
    { ...config, demo: false, table: 'tblTest' },
    { app: 'baseTest', user: 'cli_demo', secret: 'demo' },
    async (url, token, body) => {
      reqs.push(url.pathname)
      assert.equal(url.hostname, 'open.feishu.cn')
      if (reqs.length === 1) {
        assert.deepEqual(body, { app_id: 'cli_demo', app_secret: 'demo' })
        return { code: 0, tenant_access_token: 'temporary' }
      }
      assert.equal(token, 'temporary')
      assert.ok(url.pathname.endsWith('/baseTest/tables/tblTest/records/search'))
      const q = body as { field_names: string[]; filter: { conditions: unknown[] } }
      assert.ok(q.field_names.includes('company'))
      assert.deepEqual(q.filter.conditions, [{ field_name: 'company', operator: 'is', value: ['皓湖电商'] }])
      if (reqs.length === 3) assert.equal(url.searchParams.get('page_token'), 'next')
      return {
        code: 0,
        data: { has_more: reqs.length === 2, page_token: 'next', items: [{ fields: { batch: 'test' } }] },
      }
    },
  )
  assert.equal(rows.length, 2)
  await assert.rejects(
    fetchRows(config, {}, async () => ({ code: 999 })),
    /授权失败/,
  )
})
test('HTTP 数组路径、嵌套列、查询、重复游标和不完整响应', async () => {
  const { config } = sample('O04', 'api')
  config.endpoint = 'https://example.com/test'
  const raw = await sampleRows('O04')
  const rows = await fetchRows(config, {}, async (url) => {
    assert.equal(url.searchParams.get('company'), '皓湖电商')
    return { data: { items: raw.map((r) => ({ ...r, nested: { line: r.order_line } })) } }
  })
  config.mapping[0].from = 'nested.line'
  config.filters.push({ field: 'channel', op: 'ne', value: 'agent' })
  assert.equal(materialize('O04', config, rows).records.length, 2)
  await assert.rejects(
    fetchRows(config, {}, async () => ({ data: { items: raw, next: 'one' } })),
    /游标异常/,
  )
  await assert.rejects(
    fetchRows(config, {}, async () => ({ data: { items: raw, has_more: true } })),
    /仍有下一页/,
  )
  assert.throws(() => materialize('O04', config, [...rows, ...rows]))
  assert.throws(() => materialize('O04', config, Array(501).fill(rows[0])))
})
for (const node of ['O04', 'O09', 'R12'])
  test(node + ' · 三种连接结果相同，过滤可用，空结果拒绝', async () => {
    let last
    for (const k of ['api', 'postgres', 'feishu'] as const) {
      const { config } = sample(node, k)
      const result = await pull(db, node, config, {})
      assert.equal(result.records.length, node === 'R12' ? 10 : 4)
      if (last) assert.deepEqual(result, last)
      last = result
      config.filters = []
      assert.deepEqual(await pull(db, node, config, {}), last)
      config.filters.push({ field: 'channel', op: 'eq', value: 'native' })
      assert.equal((await pull(db, node, config, {})).records.length, result.records.length / 2)
      config.filters[0].value = 'unknown'
      await assert.rejects(pull(db, node, config, {}), /没有命中/)
    }
  })
test('岗位、空间、跨节点隔离，过期、重复同步、失败拦截、暂停和恢复', async () => {
  const { node, config, plan, access } = sample()
  config.every = 0
  config.failure = 'pause'
  const run = (verb: string, input: unknown) => feedCommand(db, s, owner, verb, input)
  for (const role of ['reviewer', 'viewer', 'service'] as const)
    await assert.rejects(feedCommand(db, s, { ...owner, role }, 'preview', { node, config, access }))
  await assert.rejects(feedCommand(db, 'other', owner, 'preview', { node, config, access }))
  const created = await run('create', { node, config, access })
  assert.ok('id' in created && 'batch' in created)
  const id = created.id
  plan.policy.source = id
  const lookup = () => resolveFeed(db, s, node, plan)
  assert.equal((await lookup())?.batch?.id, created.batch)
  assert.equal(await resolveFeed(db, s, 'O04', plan), undefined)
  await assert.rejects(run('sync', { node: 'R12', id }))
  const list = await feeds(db, s, node)
  assert.ok(list.every((x) => !Object.hasOwn(x, 'sealed')))
  const existing = list.find((x) => x.id === id)!
  assert.equal(existing.next_at, null)
  await db`update proof_feeds set next_at=now(),last_success=now()-interval '5 days' where space=${s} and id=${id}`
  assert.equal((await lookup())?.records.length, 0)
  await tick(db)
  assert.ok((await lookup())?.records.length)
  assert.equal((await lookup())?.batch?.id, created.batch)
  const [entry] = await db`select * from proof_sync_log where feed=${id} order by id desc limit 1`
  assert.equal(entry.actor, '定时同步')
  await db`update proof_feeds set lease_until=now()+interval '1 minute',claim=gen_random_uuid() where id=${id}`
  await assert.rejects(sync(db, s, node, id, '演练'))
  await run('pause', { node, id })
  assert.equal((await lookup())?.records.length, 0)
  await run('resume', { node, id })
  const [source] =
    await db`select receipt_key,payload from proof_demo_receipts where payload->>'refunded' is not null limit 1`
  try {
    await db`update proof_demo_receipts set payload=payload||'{"state":"revoked"}'::jsonb where receipt_key=${source.receipt_key}`
    const next = await sync(db, s, node, id, '演练')
    assert.notEqual(next.batch, created.batch)
    assert.ok((await lookup())?.records.some((t) => t.status === 'revoked'))
    await db`update proof_demo_receipts set payload=payload-'sha256' where receipt_key=${source.receipt_key}`
    await assert.rejects(run('sync', { node, id }))
    assert.equal((await lookup())?.records.length, 0)
    const [failed] = await db`select enabled,current_batch,failures from proof_feeds where id=${id}`
    assert.equal(failed.enabled, false)
    assert.equal(failed.current_batch, next.batch)
    assert.equal(failed.failures, 1)
  } finally {
    await db`update proof_demo_receipts set payload=${db.json(source.payload)} where receipt_key=${source.receipt_key}`
  }
  await run('resume', { node, id })
  assert.equal((await lookup())?.records.length, 4)
})
test('可配置同步重试间隔，暂停时不再调度', () => {
  const { config } = sample()
  assert.deepEqual(
    [1, 2, 3, 4].map((n) => onFailure({ ...config, failure: 'retry' }, n).wait),
    [1, 5, 15, 60],
  )
  assert.deepEqual(onFailure({ ...config, failure: 'pause' }, 1), { enabled: false, wait: 0 })
  assert.deepEqual(onFailure({ ...config, failure: 'block' }, 1), { enabled: true, wait: 60 })
})

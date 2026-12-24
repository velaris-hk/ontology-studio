import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool } from '../src/db.ts'
import { seed } from '../examples/haohu.ts'
import { preset, type FeedConfig, type Kind } from '../examples/feeds.ts'
import { initialPolicy, defaultDocs } from '../examples/verification.ts'
import { capabilities } from '../examples/recovery.ts'
import { seedReceipts } from '../src/feed-lab.ts'
import { feedCommand, tick } from '../src/feeds.ts'
import { changedDigests, incident, watch } from '../src/feed-events.ts'
import { operations } from '../src/operations.ts'
import type { Actor } from '../src/shared.ts'
import type { Board, Details } from '../web/ops-data.ts'

assert.ok(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === '/studio_test')
const db = pool(),
  s = 'haohu',
  owner: Actor = { role: 'owner', id: '演练管理员' },
  reviewer: Actor = { role: 'reviewer', id: '资料审核员' }
before(async () => {
  await migrate(db)
  await seed(db)
  await seedReceipts(db)
})
after(() => db.end({ timeout: 3 }))
const reason = '仅在隔离库验证故障处理'
const op = (verb: string, input: object = {}, actor = owner) => operations(db, s, actor, null, verb, input)
const board = (input: object = {}) => op('overview', input) as Promise<Board>
const info = (alert: string) => op('detail', { alert }) as Promise<Details>
async function create(failure: FeedConfig['failure'] = 'block', node = 'O09', kind: Kind = 'postgres') {
  const base = { ...capabilities[node].preset, documents: defaultDocs(node), verification: 'required' as const }
  const config = preset(
    kind,
    node,
    initialPolicy(node, base).fields.map((t) => t.column),
  )
  Object.assign(config, { title: '运维验证 ' + randomUUID().slice(0, 8), failure, every: 0 })
  const r = await feedCommand(db, s, owner, 'create', { node, config, access: {} })
  assert.ok('id' in r && 'batch' in r)
  return { feed: r.id as string, batch: String(r.batch) }
}
async function fail(feed: string) {
  const out = await op('drill', { feed, reason })
  assert.ok('alert' in out && out.alert)
  return (await board()).alerts.find((a) => a.id === out.alert)!
}
async function pending(feed: string, entry: string) {
  const [item] =
    await db`insert into runs(space,scenario,actor,company,version,request_key,case_id,state,current_step,external_rev,entry,resumable,recovery)
 values(${s},'D1010-L1',${owner.id},${randomUUID()},'ops-test',${randomUUID()},${randomUUID()},'need','O09',4,${entry},true,
 ${db.json({ node: 'O09', plan: { policy: { source: feed }, targets: ['R02', 'R10', 'R12'] } })}) returning id`
  return item.id
}
test('公开的监控字段不含连接配置，复核只读，业务访客、岗位及跨工作区隔离', async () => {
  const { feed } = await create()
  for (const role of ['viewer', 'service'] as const)
    await assert.rejects(op('overview', {}, { role, id: 'other' }))
  await assert.rejects(op('overview', {}, { ...reviewer, post: 'finance' }))
  await assert.rejects(operations(db, 'other', owner, null, 'badge', {}))
  assert.ok('feeds' in (await op('overview', {}, reviewer)))
  for (const k of ['ack', 'drill', 'compensate', 'replay'])
    await assert.rejects(op(k, { feed, reason }, reviewer), /仅建模管理员/)
  const f = (await board()).feeds.find((t) => t.id === feed)!
  for (const key of ['config', 'sealed', 'user', 'secret', 'host', 'access', 'endpoint'])
    assert.ok(!Object.hasOwn(f, key))
  await assert.rejects(op('drill', { feed, reason: '短' }))
  await assert.rejects(op('drill', { feed, reason, config: { demo: true } }))
  await assert.rejects(op('replay', {}), /未连接智脉/)
  await assert.rejects(op('overview', { before: '1 OR 1=1' }))
})
test('定时调度重试恢复原批次，自动关闭未涉及案件的告警', async () => {
  const { feed, batch } = await create('retry', 'O04', 'api')
  const a = await fail(feed)
  assert.equal(a.total, 0)
  const [row] =
    await db`select failures,extract(epoch from next_at-now())::int as delay from proof_feeds where id=${feed}`
  assert.equal(row.failures, 1)
  assert.ok(row.delay > 50 && row.delay <= 60)
  await db`update proof_feeds set next_at=now() where id=${feed}`
  await tick(db)
  const page = await board({ feed, filter: 'retry' })
  assert.equal(page.logs.length, 1)
  assert.equal(page.logs[0].batch, batch)
  assert.equal(page.logs[0].retry_no, 1)
  assert.equal(page.logs[0].alert, a.id)
  assert.ok(page.alerts.find((x) => x.id === a.id)?.closed_at)
  await assert.rejects(op('compensate', { alert: a.id, rev: a.rev, reason }))
})
test('暂停后补偿只允许执行一次，操作和原因入日志', async () => {
  const { feed, batch } = await create('pause', 'R12', 'feishu')
  const a = await fail(feed),
    ref = { alert: a.id, rev: a.rev }
  assert.equal((await board()).feeds.find((t) => t.id === feed)!.enabled, false)
  await op('ack', ref)
  await assert.rejects(op('ack', ref))
  await assert.rejects(op('compensate', { ...ref, reason }))
  const x = { ...ref, rev: a.rev + 1, reason }
  const results = await Promise.allSettled([op('compensate', x), op('compensate', x)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const page = await board({ feed, filter: 'compensate' })
  assert.equal(page.logs.length, 1)
  assert.equal(page.logs[0].note, reason)
  assert.equal(page.logs[0].batch, batch)
  assert.equal(page.logs[0].actor, owner.id)
  assert.ok(page.feeds.find((t) => t.id === feed)?.enabled)
})
test('过期只建一个告警，超时任务释放租约并安排重试', async () => {
  const { feed } = await create('retry')
  await db`update proof_feeds set last_success=now()-interval '3 days' where id=${feed}`
  await watch(db)
  await watch(db)
  let x = await board({ feed })
  assert.equal(x.alerts.filter((t) => t.feed === feed).length, 1)
  assert.equal(x.logs[0].result, 'expired')
  await db`update proof_feeds set claim=gen_random_uuid(),lease_until=now()-interval '1 minute' where id=${feed}`
  await watch(db)
  x = await board({ feed })
  assert.equal(x.alerts.filter((t) => t.feed === feed).length, 1)
  assert.equal(x.logs[0].result, 'failed')
  assert.ok(x.logs[0].retry_at)
  const a = x.alerts.find((t) => t.feed === feed)!
  await op('compensate', { alert: a.id, rev: a.rev, reason })
})
test('相同订单按真实来源和案件去重，恢复连接不能跳过原案审核', async () => {
  const { feed } = await create(),
    other = await create()
  const ids = [await pending(feed, 'native'), await pending(feed, 'agent')]
  const skip = await pending(other.feed, 'agent')
  const a = await fail(feed)
  assert.equal(a.total, 2)
  assert.deepEqual((await info(a.id)).cases.map((x) => x.id).sort(), ids.sort())
  assert.ok(!(await info(a.id)).cases.some((x) => x.id === skip))
  await op('compensate', { alert: a.id, rev: a.rev, reason })
  const current = (await board()).alerts.find((t) => t.id === a.id)!
  assert.ok(current.recovered_at && !current.closed_at && current.pending === 2)
  assert.ok((await info(a.id)).cases.every((x) => x.status === 'need'))
})
test('同步记录按游标翻页、过滤且不会因翻页期间新增记录而重复', async () => {
  const { feed } = await create()
  await db`insert into proof_sync_log(space,feed,actor,result,message)
 select ${s},${feed},'test','same','测试翻页' from generate_series(1,24)`
  const x = await board({ feed, filter: 'ok', window: 1440 })
  assert.equal(x.logs.length, 20)
  assert.ok(x.more)
  await db`insert into proof_sync_log(space,feed,actor,result,message) values(${s},${feed},'test','same','实时写入')`
  const y = await board({ feed, filter: 'ok', before: x.logs.at(-1)!.id })
  assert.equal(y.logs.length, 5)
  assert.equal(new Set([...x.logs, ...y.logs].map((t) => t.id)).size, 25)
  assert.ok(y.logs.every((t) => t.feed === feed))
  assert.ok(x.buckets.every((b) => b.slot >= 0 && b.slot < 60))
})
test('新增无关行不影响已验真原件，撤销、删除和更正才重新检查', async () => {
  const { feed } = await create()
  const [b] = await db`select records from proof_feed_batches where feed=${feed}`
  const [r, t] = b.records
  assert.deepEqual(changedDigests([r], [t, r]), [])
  assert.deepEqual(changedDigests([r, t], [{ ...r, status: 'revoked' }]), [r.sha256, t.sha256])
  assert.deepEqual(changedDigests([r], [{ ...r, fields: { ...r.fields, extra: 12 } }]), [r.sha256])
  assert.equal(await db.begin((tx) => incident(tx, s, feed, 'changed', '无关变更', [r.sha256])), undefined)
})

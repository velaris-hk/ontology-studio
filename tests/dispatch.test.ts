import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool } from '../src/db.ts'
import { seed } from '../examples/haohu.ts'
import { preset, type FeedConfig, type Kind } from '../examples/feeds.ts'
import { initialPolicy, defaultDocs } from '../examples/verification.ts'
import { capabilities } from '../examples/recovery.ts'
import { seedReceipts } from '../src/feed-lab.ts'
import { feedCommand } from '../src/feeds.ts'
import { incident } from '../src/feed-events.ts'
import { operations } from '../src/operations.ts'
import type { Actor } from '../src/shared.ts'
import type { Board } from '../web/ops-data.ts'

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

async function create(failure: FeedConfig['failure'] = 'block', node = 'O09', kind: Kind = 'postgres') {
  const base = { ...capabilities[node].preset, documents: defaultDocs(node), verification: 'required' as const }
  const config = preset(
    kind,
    node,
    initialPolicy(node, base).fields.map((t) => t.column),
  )
  Object.assign(config, { title: '工单验证 ' + randomUUID().slice(0, 8), failure, every: 0 })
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

import { dispatch } from '../src/dispatch.ts'
import { tickTickets } from '../src/tickets.ts'
import { sendDue, deliver, feishuBody } from '../src/notify.ts'
import { consumeTicket } from '../src/ticket-gateway.ts'
import { draftPolicy, type ChannelKind, type Policy } from '../examples/dispatch.ts'
import type { DispatchBoard } from '../web/dispatch-data.ts'

const doIt = (verb: string, data: object = {}, actor = owner) => dispatch(db, s, actor, null, verb, data)
const list = () => doIt('board') as unknown as Promise<DispatchBoard>
const channels = async (kind: ChannelKind = 'webhook') => {
  const r = await doIt('channel', { kind, title: '测试渠道 ' + randomUUID().slice(0, 9), demo: true })
  assert.ok('id' in r)
  return String(r.id)
}
const save = (config: Policy, previous = 0) => doIt('policy', { config, previous })
const orders = async (alert: string) => (await list()).tickets.filter((t) => t.alert === alert)
const load = async () => {
  const { feed } = await create()
  const id = await channels()
  const cfg = draftPolicy(feed, [id])
  await save(cfg)
  const alert = await fail(feed)
  const [ticket] = await orders(alert.id)
  return { feed, id, cfg, alert, ticket }
}
test('权限、空间与外部渠道密钥隔离', async () => {
  for (const role of ['viewer', 'service'] as const) await assert.rejects(doIt('board', {}, { role, id: 'x' }))
  await assert.rejects(dispatch(db, 'elsewhere', owner, null, 'board', {}))
  await assert.rejects(doIt('board', {}, { ...reviewer, post: 'care' }))
  for (const k of ['channel', 'policy', 'toggle', 'retry', 'test']) await assert.rejects(doIt(k, {}, reviewer))
  const token = 'secret-' + randomUUID(),
    url = 'https://example.invalid/' + randomUUID()
  const added = await doIt('channel', {
    kind: 'webhook',
    demo: false,
    title: '外部 ' + randomUUID(),
    destination: { kind: 'webhook', token, url },
  })
  assert.ok('id' in added)
  const [row] = await db`select sealed from notice_channels where id=${added.id}`
  assert.ok(row.sealed && !row.sealed.includes(token))
  const raw = JSON.stringify(await list())
  for (const key of [token, url, row.sealed]) assert.ok(!raw.includes(key))
  const { feed } = await create()
  await assert.rejects(save(draftPolicy(feed, [String(added.id)])), /演练来源/)
  await assert.rejects(consumeTicket('Ticket ' + randomUUID(), {}))
})
test('阻止明文、伪装、夹带地址与越权字段', async () => {
  for (const x of [
    { kind: 'webhook', url: 'http://example.invalid' },
    { kind: 'webhook', url: 'https://user:pwd@example.invalid' },
    { kind: 'feishu', url: 'https://example.invalid/open-apis/bot/v2/hook/abcdef123456' },
    { kind: 'webhook', url: 'https://example.invalid', token: 'x\nheader' },
    { kind: 'email', port: 25, host: 'example.invalid' },
  ]) {
    await assert.rejects(doIt('channel', { kind: x.kind, demo: false, title: '外部', destination: x }))
  }
  await assert.rejects(
    doIt('channel', {
      kind: 'webhook',
      demo: true,
      title: '本机',
      destination: { kind: 'webhook', url: 'https://example.invalid' },
    }),
  )
  const body = feishuBody('hello', 'test')
  assert.equal(body.content.text, 'hello')
  assert.ok(body.sign && body.timestamp)
})
test('时限校验、策略版本冲突、停用和渠道归属', async () => {
  const { feed } = await create()
  const id = await channels(),
    cfg = draftPolicy(feed, [id])
  await assert.rejects(save({ ...cfg, remind: 2 }))
  await assert.rejects(save({ ...cfg, limit: 21 }))
  await assert.rejects(save({ ...cfg, stages: [...cfg.stages, ...cfg.stages] }))
  await assert.rejects(save({ ...cfg, channels: [randomUUID()] }))
  const r = await Promise.allSettled([save(cfg), save(cfg)])
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1)
  await save({ ...cfg, enabled: false }, 1)
  assert.equal((await orders((await fail(feed)).id)).length, 0)
})
test('三种客户端分别收到本机接收确认，并发扫描不会重复投递', async () => {
  for (const kind of ['webhook', 'email', 'feishu'] as const) {
    const id = await channels(kind)
    const job = await doIt('test', { id })
    assert.ok('id' in job)
    for (let i = 0; i < 5; i++) {
      await Promise.all([sendDue(db), sendDue(db)])
      if ((await list()).log.find((r) => r.id === job.id)?.status === 'sent') break
    }
    const result = (await list()).log.find((q) => q.id === job.id)!
    assert.equal(result.attempts, 1)
    assert.match(result.receipt ?? '', /本机演练/, kind)
    assert.equal(result.history?.length, 1)
    await assert.rejects(doIt('retry', { id: job.id }))
    await assert.rejects(
      deliver({ id: randomUUID(), channel: id, demo: false, kind, sealed: null, payload: result.payload }),
    )
  }
})
test('重复故障合并，原生和 Agent 根据入口独立领单，管理员不可冒用岗位', async () => {
  const { feed } = await create()
  const id = await channels(),
    cfg = draftPolicy(feed, [id])
  await save(cfg)
  await save({ ...cfg, handler: 'care', entry: 'native' })
  await pending(feed, 'agent')
  await pending(feed, 'native')
  const a = await fail(feed)
  await db.begin((tx) => incident(tx, s, feed, 'failure', '同一来源重复失败'))
  const tickets = await orders(a.id)
  assert.equal(tickets.length, 2)
  for (const t of tickets) {
    assert.equal(t.total, 1)
    assert.equal(t.handler, t.entry === 'agent' ? 'logistics' : 'care')
    await assert.rejects(doIt('move', { ticket: t.id, revision: t.revision, action: 'claim', note: reason }))
  }
})
test('独立演练不接管智脉工单，无法核实升级授权时保留原岗并安排重试', async () => {
  const { feed } = await create()
  await save(draftPolicy(feed, [await channels()]))
  await pending(feed, 'agent')
  const alert = await fail(feed)
  const [ticket] = await orders(alert.id)
  assert.equal(ticket.org_version, null)
  assert.equal(ticket.handler, 'logistics')
  await db`update incident_tickets set escalate_at=now() where id=${ticket.id}`
  await tickTickets(db)
  const [blocked] = await orders(alert.id)
  assert.equal(blocked.handler, ticket.handler)
  assert.equal(blocked.tier, 0)
  assert.equal(blocked.escalated, false)
  assert.match(blocked.blocked_reason ?? '', /保留原岗位/)
  assert.ok(blocked.escalate_at && new Date(blocked.escalate_at).valueOf() > Date.now())
  const log = await db`select kind from ticket_events where space=${s} and ticket=${ticket.id}`
  assert.deepEqual(
    log.map((r) => r.kind),
    ['opened'],
  )
})
test('计时器抢占、版本快照、升级重派与旧修订拦截', async () => {
  const { ticket: t, cfg, alert } = await load()
  await save({ ...cfg, handler: 'finance', stages: [] }, 1)
  await db`update incident_tickets set remind_at=now() where id=${t.id}`
  await Promise.all([tickTickets(db), tickTickets(db)])
  const [r] = await orders(alert.id)
  assert.equal(r.reminders, 1)
  await db`update incident_tickets set escalate_at=now() where id=${t.id}`
  await Promise.all([tickTickets(db), tickTickets(db)])
  const [e] = await orders(alert.id)
  assert.equal(e.tier, 1)
  assert.equal(e.handler, 'ops')
  assert.equal(e.severity, cfg.stages[0].severity)
  assert.equal(e.version, 1)
  assert.equal(e.escalate_at, null)
  await assert.rejects(doIt('move', { ticket: t.id, action: 'claim', note: reason, revision: t.revision }))
})
test('接单停表，转派重启计时，恢复前禁止结单，恢复后仅可结单一次', async () => {
  const { alert: a, ticket: t } = await load()
  const move = async (action: string, to?: string) => {
    const [r] = await orders(a.id)
    return doIt('move', { ticket: t.id, revision: r.revision, note: reason, action, to })
  }
  await move('claim')
  const [r] = await orders(a.id)
  assert.equal(r.remind_at, null)
  assert.equal(r.escalate_at, null)
  await assert.rejects(move('close'), /恢复来源/)
  await move('transfer', 'finance')
  const [n] = await orders(a.id)
  assert.equal(n.handler, 'finance')
  assert.ok(n.escalate_at)
  await move('claim')
  await op('compensate', { alert: a.id, rev: a.rev, reason })
  const [v] = await orders(a.id)
  assert.ok(v.verified_at)
  await move('close')
  await assert.rejects(move('close'))
  assert.equal((await orders(a.id))[0].status, 'closed')
})
test('渠道暂停阻止新发送，启用后仅失败消息可恢复', async () => {
  const id = await channels()
  await doIt('toggle', { id, enabled: false })
  await assert.rejects(doIt('test', { id }))
  await doIt('toggle', { id, enabled: true })
  const r = await doIt('test', { id })
  assert.ok('id' in r)
  await doIt('toggle', { id, enabled: false })
  for (let i = 0; i < 4; i++) await sendDue(db)
  await assert.rejects(doIt('retry', { id: r.id }))
  await doIt('toggle', { id, enabled: true })
  await doIt('retry', { id: r.id })
  await sendDue(db)
  assert.equal((await list()).log.find((t) => t.id === r.id)?.status, 'sent')
})

test('在途催办失败时已接单，保留尝试记录并停止重试', async () => {
  const { ticket, alert } = await load()
  const trail = await doIt('detail', { id: ticket.id })
  assert.ok('events' in trail)
  assert.match(trail.events[0].note, /V1 /)
  await db`update incident_tickets set remind_at=now() where id=${ticket.id}`
  await tickTickets(db)
  const [q] =
    await db`select q.id from notice_queue q join ticket_events e on e.space=q.space and e.id=q.event where e.ticket=${ticket.id} and e.kind='reminded'`
  await db`update notice_queue set due_at=now()-interval '1 day' where id=${q.id}`
  await sendDue(db, async (job) => {
    if (job.id !== q.id) return deliver(job)
    await doIt('move', { ticket: ticket.id, revision: ticket.revision, note: reason, action: 'claim' })
    throw Error('outcome unknown')
  })
  const [r] =
    await db`select q.status,q.due_at,a.state from notice_queue q join notice_attempts a on q.space=a.space and q.id=a.notice where q.id=${q.id}`
  assert.equal((await orders(alert.id))[0].status, 'working')
  assert.deepEqual([r.status, r.due_at, r.state], ['canceled', null, 'failed'])
  await assert.rejects(doIt('retry', { id: q.id }))
})
test('未确认的通知按 1、5 分钟退避，第三次失败后仅能人工重投', async () => {
  const id = await channels()
  const result = await doIt('test', { id })
  assert.ok('id' in result)
  for (const [i, delay] of [60, 300, 0].entries()) {
    await db`update notice_queue set due_at=now()-interval '1 day' where id=${result.id}`
    await sendDue(db, async (job) => {
      if (job.id === result.id) throw Error('internal details')
      return deliver(job)
    })
    const [r]: { status: string; attempts: number; last_error: string; delay: number }[] = await db<
      { status: string; attempts: number; last_error: string; delay: number }[]
    >`select status,attempts,last_error,extract(epoch from due_at-now())::int as delay from notice_queue where id=${result.id}`
    assert.equal(r.status, delay ? 'queued' : 'failed')
    assert.equal(r.attempts, i + 1)
    assert.ok(!r.last_error.includes('internal'))
    if (delay) assert.ok(r.delay <= delay && r.delay >= delay - 5)
    else assert.equal(r.delay, null)
  }
  await doIt('retry', { id: result.id })
  await sendDue(db)
  const [res] = await db`select status,attempts,cycle from notice_queue where id=${result.id}`
  assert.deepEqual([res.status, res.attempts, res.cycle], ['sent', 4, 1])
})

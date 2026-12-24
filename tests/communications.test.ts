import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { after, before, test } from 'node:test'
import { EventDispatcher, LoggerLevel } from '@larksuiteoapi/node-sdk'
import { firstPolicy } from '../examples/access.ts'
import { request, type Connection } from '../integrations/zhimai/client.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import { authenticate, principal, jobAccess, type Access } from '../src/access.ts'
import { pool, migrate } from '../src/db.ts'
import { center } from '../src/config-center.ts'
import { grantStatus, delegate } from '../src/job-grants.ts'
import { jobSettings } from '../src/job-settings.ts'
import { topics, sendNext } from '../src/job-outbox.ts'
import { labBot, receiveFeishu } from '../src/job-feishu.ts'
import { claim, checkpoint, jobCommand, readJob } from '../src/studio-jobs.ts'
import { executeJob, runOne } from '../src/studio-worker.ts'
import { Problem } from '../src/shared.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  space = 'sso-' + randomUUID(),
  companyId = randomUUID(),
  userId = randomUUID()
const bot = labBot(space),
  cookie = 'ignored=private'
const stack = 'fixture',
  headers = {
    cookie,
    'x-paperclip-cloud-tenant-token': randomUUID(),
    'x-paperclip-cloud-user-id': userId,
    'x-paperclip-cloud-user-email': 'owner@example.invalid',
    'x-paperclip-cloud-stack-id': stack,
    'x-paperclip-cloud-stack-role': 'owner',
    'x-paperclip-cloud-extra': 'never-forward',
  }
const issued = new Map<string, string>()
let c: Connection,
  owner: Access,
  badCompany = false,
  elevated = false,
  member = 'owner',
  offline = false,
  delegatedReads = 0
// Reject ambient credentials, redirects, and requests with both cookies and bearer tokens.
const host = createServer(async (req, res) => {
  const path = req.url!.slice(5)
  const respond = (data: unknown, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
  }
  if (path === 'health')
    return respond({ deploymentMode: 'authenticated', deploymentExposure: 'private', commit: 'fixture' })
  const keyId = issued.get((req.headers.authorization ?? '').slice(7))
  const cloud = req.headers['x-paperclip-cloud-tenant-token']
  const sso =
    cloud === headers['x-paperclip-cloud-tenant-token'] &&
    req.headers['x-paperclip-cloud-stack-id'] === stack &&
    !req.headers.cookie &&
    !req.headers.authorization &&
    !req.headers['x-paperclip-cloud-extra']
  if (!sso && (!keyId || req.headers.cookie || cloud)) return respond({}, 403)
  if (sso && path === 'auth/get-session')
    return respond({ session: { userId, id: 'paperclip:cloud_tenant:' + userId }, user: { id: userId } })
  if (sso && path === 'board-api-keys' && req.method === 'POST') {
    let raw = ''
    for await (const part of req) raw += part
    const q = JSON.parse(raw),
      id = randomUUID(),
      token = randomUUID()
    if (
      q.companyId !== companyId ||
      !(Date.parse(q.expiresAt) > Date.now() && Date.parse(q.expiresAt) <= Date.now() + 3600000)
    )
      return respond({}, 403)
    issued.set(token, id)
    return respond({ id, token, companyId, expiresAt: q.expiresAt }, 201)
  }
  if (sso && path.startsWith('board-api-keys/') && req.method === 'DELETE' && !offline) {
    for (const [token, id] of issued)
      if (id === path.split('/')[1]) {
        issued.delete(token)
        return respond({ ok: true, keyId: id })
      }
  }
  if (keyId && path === 'cli-auth/me')
    return respond({
      source: 'board_key',
      userId,
      isInstanceAdmin: elevated,
      keyId,
      companyIds: badCompany ? [companyId, randomUUID()] : [companyId],
    })
  if (keyId) delegatedReads++
  if (path === 'companies') return respond([{ id: companyId, name: 'test' }])
  if (path === 'companies/' + companyId + '/org') return respond([])
  if (path === 'companies/' + companyId + '/members')
    return respond({
      members: [
        {
          companyId,
          principalId: userId,
          principalType: 'user',
          user: { name: '测试管理员' },
          status: 'active',
          membershipRole: member,
          grants: [],
        },
      ],
    })
  if (path === 'plugins/zhimai.plugin-org/data/governance')
    return respond({ data: { identities: [], memberRoles: [] } })
  respond({}, 403)
})
if (process.env.STUDIO_CLOUD_UI === '1')
  test('cloud gateway, user consent, closed tab, Feishu answer and independent release gate', async () => {
    const { exercise } = await import('./communications-browser.ts')
    const { cookie: _ignore, ...cloud } = headers
    try {
      await exercise(db, c, cloud)
    } finally {
      issued.clear()
    }
  })
const withSession = <T>(fn: () => Promise<T>) =>
  hostRequest.run({}, async () => {
    const a = await authenticate(
      db,
      c,
      space,
      { headers } as unknown as IncomingMessage,
      { setHeader() {} } as unknown as ServerResponse,
      true,
    )
    assert.equal(a.view.mode, 'cloud_tenant')
    owner = a
    return fn()
  })
const configure = (action: string, opts: object = {}) => jobSettings(db, space, owner, bot, { action, ...opts })
const read = async () => {
  const d = await configure('read')
  assert.ok(d.policy && d.log)
  return d
}
const authorize = () => withSession(() => delegate(db, c, space, owner, { action: 'authorize', hours: 1 }))
const revoke = (id: string) => withSession(() => delegate(db, c, space, owner, { action: 'revoke', id }))
const start = async () => {
  const j = await center(db, space, owner, null, 'describe', {
    background: randomUUID(),
    text: '增加供应商的合作天数',
  })
  assert.ok('job' in j)
  return j.job
}
const run = async (value: unknown) => {
  const mock = async () =>
    Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
    })
  assert.ok(await runOne(db, (j) => executeJob(db, c, j, mock)))
}
const drain = async () => {
  let n = 0
  while (await sendNext(db, c, bot)) {
    assert.ok(++n < 24)
  }
}
const open: string = randomUUID()
const event = (text: string, parent_id?: string, props: object = {}) => ({
  app_id: bot.app,
  tenant_key: bot.tenant,
  sender: { sender_id: { open_id: open }, sender_type: 'user' },
  message: {
    message_type: 'text',
    chat_type: 'p2p',
    message_id: randomUUID(),
    chat_id: 'oc_' + open,
    parent_id,
    create_time: String(Date.now()),
    content: JSON.stringify({ text }),
    ...props,
  },
})
before(async () => {
  await migrate(db)
  await new Promise<void>((r) => host.listen(0, '127.0.0.1', r))
  const address = host.address()
  assert.ok(address && typeof address === 'object')
  c = {
    origin: 'http://127.0.0.1:' + address.port,
    companyId,
    commit: 'fixture',
    team: {},
    name: '皓湖电商 · 本体隔离联调',
  } as Connection
  process.env.STUDIO_CLOUD_STACK_ID = stack
  const i = await hostRequest.run({}, () => principal(c, cookie, headers))
  const policy = firstPolicy(i.directory, i.user, true)
  await db`insert into spaces(id,title) values(${space},'Private delegation tests')`
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${space},1,${companyId},${db.json(policy)},'owner','test')`
  await withSession(async () => {})
  Object.assign(process.env, {
    STUDIO_AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'fixture',
    ZHIMAI_GEMINI_KEY: '',
    STUDIO_AI_MODEL: 'fixture',
  })
})
after(async () => {
  host.close()
  await db`delete from studio_deliveries where space=${space}`
  await db`delete from studio_job_events where space=${space}`
  await db`delete from studio_jobs where space=${space}`
  await db`delete from studio_subscriptions where space=${space}`
  await db`delete from studio_grants where space=${space}`
  await db.end()
})
test('pinned SSO grants require consent, restrict identity, recheck roles and prevent writes after revocation', async () => {
  await assert.rejects(principal(c, 'paperclip-test.session_token=ignored'), /可信网关/)
  await assert.rejects(principal(c, cookie, { ...headers, 'x-paperclip-cloud-stack-id': 'other' }), /租户/)
  await assert.rejects(principal(c, cookie, { ...headers, 'x-paperclip-cloud-tenant-token': 'wrong' }), /会话/)
  await assert.rejects(principal(c, cookie, { ...headers, 'x-paperclip-cloud-user-id': 'other' }), /账户/)
  await assert.rejects(start(), /委托/)
  await assert.rejects(delegate(db, c, space, owner, { action: 'authorize', hours: 1 }), /登录/)
  elevated = true
  await assert.rejects(authorize(), /不匹配/)
  elevated = false
  assert.equal(issued.size, 0)
  await authorize()
  const g = await grantStatus(db, space, owner)
  assert.ok(g.active && g.id)
  const [row] = await db`select * from studio_grants where space=${space}`
  assert.ok(
    row.sealed &&
      !JSON.stringify(row).includes([...issued.keys()][0]) &&
      !JSON.stringify(row).includes(headers['x-paperclip-cloud-tenant-token']),
  )
  const id = await start()
  const job = await claim(db)
  assert.ok(job && job.id === id && job.grant_id === g.id)
  const access = () => hostRequest.run({}, () => jobAccess(db, c, space, job))
  badCompany = true
  await assert.rejects(access(), /不匹配/)
  badCompany = false
  member = 'member'
  await assert.rejects(access(), /权限/)
  member = 'owner'
  await hostRequest.run({}, async () => {
    await jobAccess(db, c, space, job)
    assert.ok(!hostRequest.getStore()?.login)
    await assert.rejects(request(c, 'plugins/zhimai.plugin-org/actions/flow-start', {}), /不允许/)
    await assert.rejects(request(c, 'plugins/zhimai.plugin-org/data/flows', { scene: 'other' }), /不允许/)
  })
  assert.ok(delegatedReads >= 3)
  assert.deepEqual(await revoke(g.id), { remoteRevoked: true })
  assert.equal(issued.size, 0)
  await assert.rejects(access(), /失效/)
  await assert.rejects(
    db.begin((tx) => checkpoint(tx, job, { phase: 'done' })),
    /失效/,
  )
  await db`update studio_jobs set expires_at=now()-interval '1 second' where space=${space} and id=${id}`
  await run(null)
  assert.equal((await readJob(db, space, owner, id)).state, 'failed')
  await authorize()
  await db`update studio_grants set expires_at=now()-interval '1 second' where space=${space} and revoked_at is null`
  await assert.rejects(start(), /委托/)
  const expired = await grantStatus(db, space, owner)
  offline = true
  assert.deepEqual(await revoke(expired.id), { remoteRevoked: false })
  offline = false
  assert.ok((await db`select sealed from studio_grants where space=${space}`).every((x) => !x.sealed))
})

test('Feishu SDK direct reply resumes one cloud job, questions remain private and the result stays a draft', async () => {
  await authorize()
  const subscription = await read()
  const channels = []
  for (const name of ['webhook', 'email', 'feishu']) {
    const [t] =
      await db`insert into notice_channels(space,kind,title,author,demo) values(${space},${name},${name},'test',true) returning id`
    channels.push(t.id)
  }
  const [external] =
    await db`insert into notice_channels(space,kind,title,author,demo,sealed) values(${space},'email','disabled fixture','test',false,'disabled') returning id`
  const version = subscription.policy.version
  const pref = { version, channels, direct: true, events: topics, external: false }
  await assert.rejects(configure('save', { ...pref, direct: false, channels: [external.id] }), /外部投递/)
  await assert.rejects(configure('save', pref), /绑定/)
  const expired = await configure('pair', { version })
  assert.ok(expired.code)
  await db`update studio_subscriptions set deadline=now()-interval '1 second' where space=${space}`
  assert.equal(await receiveFeishu(db, c, bot, event(expired.code)), false)
  const pair = await configure('pair', { version })
  assert.ok(pair.code)
  const dispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.error }).register({
    'im.message.receive_v1': (data) => receiveFeishu(db, c, bot, data),
  })
  const invoke = (e: ReturnType<typeof event>) =>
    dispatcher.invoke(
      {
        schema: '2.0',
        header: {
          event_id: randomUUID(),
          event_type: 'im.message.receive_v1',
          app_id: e.app_id,
          tenant_key: e.tenant_key,
        },
        event: { sender: e.sender, message: e.message },
      },
      { needCheck: false },
    )
  const binding = event(pair.code)
  assert.equal(await invoke({ ...binding, tenant_key: 'other' }), false)
  assert.equal(await invoke(binding), true)
  assert.equal(await invoke(binding), false)
  await assert.rejects(configure('save', pref), /已变化/)
  await assert.rejects(
    configure('save', { ...pref, version: version + 1, channels: [external.id], external: true }),
    /混用/,
  )
  await configure('save', { ...pref, version: version + 1 })
  const id = await start()
  await drain()
  await run({ questions: ['合作期限用什么单位？'] })
  assert.equal((await readJob(db, space, owner, id)).state, 'waiting')
  const sent: string[] = []
  while (
    await sendNext(db, c, bot, async (_job, _s, body) => {
      sent.push(body)
      return 'accepted'
    })
  ) {}
  assert.ok(sent.length === 3 && sent.every((x) => !x.includes('合作期限')))
  const [q] =
    await db`select * from studio_deliveries where space=${space} and job=${id} and channel is null and event='question'`
  assert.ok(q.thread && q.status === 'sent')
  const parent = 'om_' + q.id
  for (const opts of [
    { chat_type: 'group' },
    { chat_id: 'wrong' },
    { message_type: 'image' },
    { create_time: String(Date.now() - 600000) },
  ])
    assert.equal(await invoke(event('天', parent, opts)), false)
  const answer = event('天', parent)
  assert.equal(
    await invoke({ ...answer, sender: { ...answer.sender, sender_id: { open_id: 'other' } } }),
    false,
  )
  assert.deepEqual((await Promise.all([invoke(answer), invoke(answer)])).sort(), [false, true])
  assert.equal((await readJob(db, space, owner, id)).state, 'queued')
  await drain()
  await run({
    title: '供应商准入',
    summary: '记录供应商的合作天数',
    types: [
      {
        key: 'Supplier',
        label: '供应商',
        fields: [{ key: 'days', label: '合作天数', type: 'integer', required: true }],
      },
    ],
  })
  await drain()
  await run(null)
  await drain()
  const final = await readJob(db, space, owner, id)
  assert.equal(final.state, 'done', final.error ?? '')
  const [p] = await db`select stage,body from configuration_plans where space=${space} and id=${final.plan}`
  assert.ok(p.stage === 'draft' && p.body.report)
  const log = (await read()).log!
  assert.equal(log.filter((x) => x.replied_at).length, 1)
  assert.equal(log.filter((x) => x.status === 'sent' && x.event === 'completion').length, 4)
})
test('multi-line graph answers are bound to a single round and prior decisions cannot release a later step', async () => {
  const id = await start()
  await drain()
  const first = await claim(db)
  assert.ok(first && first.id === id)
  await db.begin((tx) =>
    checkpoint(tx, first, {
      phase: 'build',
      question: {
        kind: 'graph',
        message: '核对图谱',
        prompts: ['退货物流的主键？', '退款到账的主键？'],
        round: 2,
      },
    }),
  )
  await drain()
  const lastDM = async () => {
    const [d] =
      await db`select id,seq from studio_deliveries where space=${space} and job=${id} and event='question' and channel is null and status='sent' order by seq desc limit 1`
    return { parent: 'om_' + d.id, seq: d.seq }
  }
  const graph = await lastDM()
  const reply = (text: string, parent?: string) => receiveFeishu(db, c, bot, event(text, parent))
  assert.equal(await reply('运单号'), false)
  await assert.rejects(reply('运单号', graph.parent), /全部图谱/)
  assert.ok(await reply('运单号\n流水号', graph.parent))
  const next = await claim(db)
  assert.ok(next && next.id === id)
  assert.deepEqual(next.input, { round: 2, answers: ['运单号', '流水号'] })
  await db.begin((tx) =>
    checkpoint(tx, next, { phase: 'done', question: { kind: 'confirm', message: '保留更改？' } }),
  )
  await drain()
  const impact = await lastDM()
  assert.notEqual(graph.seq, impact.seq)
  assert.equal(await reply('确认', graph.parent), false)
  assert.equal(await reply('审核通过', impact.parent), false)
  await jobCommand(db, space, owner, 'job-action', { id, seq: impact.seq, action: 'confirm' })
  assert.equal(await reply('确认', impact.parent), false)
  assert.equal((await readJob(db, space, owner, id)).state, 'done')
  await drain()
})
test('failures are redacted, transport retries are bounded and a failed delivery can be requeued', async () => {
  const sample = await start()
  await runOne(db, async () => {
    throw new Problem(403, 'fixture')
  })
  await drain()
  assert.equal(
    (await read()).log!.filter((t) => t.job === sample && t.event === 'failure' && t.status === 'sent').length,
    4,
  )
  const id = await start()
  await drain()
  await runOne(db, async () => {
    throw new Problem(403, 'private-detail')
  })
  const failure = (await read()).log!.filter((x) => x.job === id && x.event === 'failure')
  assert.equal(failure.length, 4)
  const [target] =
    await db`select id from studio_deliveries where space=${space} and job=${id} and event='failure' and channel is not null limit 1`
  const seen: string[] = []
  for (let i = 0; i < 4; i++) {
    await db`update studio_deliveries set due_at=clock_timestamp() where space=${space} and id=${target.id}`
    while (
      await sendNext(db, c, bot, async (j, _, body) => {
        seen.push(body)
        if (j.id === target.id) throw Error('no ack')
        return 'accepted'
      })
    ) {}
  }
  assert.ok(seen.length === 6 && seen.every((t) => !t.includes('private-detail')))
  const r = (await read()).log!.find((t) => t.id === target.id)
  assert.ok(r?.status === 'failed' && r.attempts === 4)
  await configure('resend', { id: target.id })
  await drain()
  assert.equal((await read()).log!.find((t) => t.id === target.id)?.status, 'sent')
  const j = await readJob(db, space, owner, id)
  await jobCommand(db, space, owner, 'job-action', { id, action: 'retry', seq: j.events[0].seq })
  const current = await read()
  await configure('unlink', { version: current.policy.version })
  await drain()
  assert.ok((await read()).log!.some((t) => t.job === id && t.status === 'canceled'))
  await run(null)
})

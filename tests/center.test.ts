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
import { mergeOntology } from '../src/config-compiler.ts'
import { askModel, provider } from '../src/model-gateway.ts'
import { resultSchema, type Intent } from '../src/config-language.ts'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy } from '../examples/access.ts'
import { type Access } from '../src/access.ts'
import { checkRequest } from '../src/permissions.ts'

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
const space = async () => {
  const s = 'center-' + randomUUID()
  await db`insert into spaces(id,title) values(${s},'Demonstration')`
  return s
}
const supplier = {
  key: 'Supplier',
  label: '供应商',
  fields: [{ key: 'days', label: '合作天数', type: 'integer', required: true }],
}
const goal = {
  title: '准入',
  summary: '新增供应商与准入天数，空闲半小时后退出。',
  types: [supplier],
  rules: [
    {
      step: 'Custom1',
      label: '准入',
      expression: 'Supplier.days >= 30',
      samples: [
        { label: '通过', values: { 'Supplier.days': 30 }, expected: true },
        { label: '禁止', values: { 'Supplier.days': 29 }, expected: false },
      ],
    },
  ],
  access: ['空闲30分钟后退出'],
}
const mock =
  (value: unknown): typeof fetch =>
  async (url, req) => {
    assert.match(String(url), /^https:\/\/generativelanguage\.googleapis\.com\//)
    assert.equal(req?.redirect, 'error')
    assert.ok(!String(req?.body).includes(user.name))
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
      usageMetadata: { totalTokenCount: 81 },
    })
  }
const plan = async (s: string, value: unknown = goal, other: object = {}) => {
  const result = await center(
    db,
    s,
    admin,
    null,
    'describe',
    { ...other, text: '新增供应商并核对访问权限' },
    mock(value),
  )
  assert.ok('id' in result)
  const row = await read(s, result.id)
  return ref(row)
}
const read = async (s: string, id: string) =>
  (await db`select * from configuration_plans where space=${s} and id=${id}`)[0]
const ref = (p: Record<string, any>) => ({ id: p.id, revision: p.revision })
const act = async (s: string, verb: string, p: object, a = admin) => center(db, s, a, null, verb, p)
const approve = async (s: string, p: ReturnType<typeof ref>) => {
  await act(s, 'simulate', p)
  const pending = await read(s, p.id)
  assert.equal(pending.stage, 'pending')
  await act(s, 'review', { ...ref(pending), note: '审核已通过', accept: true }, reviewer)
  return ref(await read(s, p.id))
}
before(async () => {
  await migrate(db)
  Object.assign(process.env, {
    STUDIO_AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'fixture',
    ZHIMAI_GEMINI_KEY: '',
    STUDIO_AI_MODEL: 'fixture',
  })
})
after(async () => {
  await db.end()
})

test('new workflows reach creation while questions and negations remain read-only', async () => {
  const s = await space()
  for (const text of ['如何新建补证流程？', '查询新建的连接', '暂不添加规则', '不要新建补证流程']) {
    const result = await center(db, s, admin, null, 'converse', { text }, mock({ mode: 'create' }))
    assert.ok('reading' in result)
  }
  let calls = 0
  const route: typeof fetch = (...args) =>
    mock(calls++ === 0 ? { mode: 'create' } : { questions: ['未分摊上限是多少元？'] })(...args)
  const next = await center(
    db,
    s,
    admin,
    null,
    'converse',
    { text: '从头新建皓湖三个补证流程和三条演练连接' },
    route,
  )
  assert.equal(calls, 2)
  assert.ok('stage' in next && next.stage === 'clarifying')
  assert.equal((await db`select * from configuration_plans where space=${s}`).length, 1)
})

test('read-only intent cannot become a draft and catalog access respects the workspace and actor', async () => {
  const s = await space()
  const edit = {
    mode: 'edit',
    title: '显示名修订',
    changes: [{ kind: 'label', target: 'object', key: 'Supplier', label: '厂商' }],
  }
  await assert.rejects(act(s, 'converse', { text: '查询当前模型' }, reviewer), { status: 403 })
  const readOnly = await center(
    db,
    s,
    admin,
    null,
    'converse',
    { text: '查询现有模型和岗位权限，不要修改。' },
    mock(edit),
  )
  assert.ok('reading' in readOnly && readOnly.reading)
  assert.ok(readOnly.reading.rows.some((t) => t.name === '登录策略'))
  assert.equal((await db`select * from configuration_plans where space=${s}`).length, 0)
  const all = await center(
    db,
    s,
    admin,
    null,
    'converse',
    { text: '查看所有工作区配置' },
    mock({ mode: 'read', topics: ['inbox', ...admin.view.current.menus.filter((k) => k !== 'center')] }),
  )
  assert.ok('reading' in all && all.reading)
  assert.equal(
    all.reading.rows.some((t) => t.value.includes('Supplier')),
    false,
  )
  assert.ok(!JSON.stringify(all).includes(user.name))
  await assert.rejects(
    center(
      db,
      s,
      admin,
      null,
      'converse',
      { text: '修改一项配置' },
      mock({ ...edit, changes: [{ kind: 'delete', key: 'Supplier' }] }),
    ),
    { status: 422 },
  )
  const guessed = await center(
    db,
    s,
    admin,
    null,
    'converse',
    { text: '修改退货物流验真同步间隔' },
    mock({ mode: 'edit', title: '验真策略', changes: [{ kind: 'feed', node: 'O04', every: 60 }] }),
  )
  assert.ok('stage' in guessed && guessed.stage === 'clarifying')
  const response = await center(
    db,
    s,
    admin,
    null,
    'converse',
    { id: guessed.id, revision: 1, text: '先查一下同步频率' },
    mock(edit),
  )
  assert.ok('reading' in response && response.reading)
  assert.equal((await read(s, guessed.id)).revision, 1)
})
test('existing objects keep their keys and rule program through preview, submission and review', async () => {
  const s = await space()
  const seed = await plan(s, { ...goal, access: [] })
  await act(s, 'publish', await approve(s, seed))
  const describe = async (text: string, answer: unknown, data: object = {}) =>
    center(db, s, admin, null, 'converse', { text, ...data }, mock(answer))
  const first = await describe('查询当前供应商字段', { mode: 'read', topics: ['model'] })
  assert.ok('reading' in first && first.reading)
  assert.equal(first.reading.rows[0].name, '供应商')
  const request = {
    mode: 'edit',
    title: '业务显示名',
    changes: [{ kind: 'label', target: 'object', key: 'Supplier', label: '合作伙伴' }],
  }
  const { question, stamp } = first.reading
  const denied = account('owner', 'author')
  denied.view = {
    ...denied.view,
    current: { ...denied.view.current, menus: denied.view.current.menus.filter((k) => k !== 'model') },
  }
  await assert.rejects(
    center(db, s, denied, null, 'converse', { text: '把供应商显示名改成合作伙伴' }, mock(request)),
    { status: 403 },
  )
  const access = await describe('将空闲时限改为 30 分钟', {
    mode: 'edit',
    title: '登录时限',
    changes: [{ kind: 'access', command: '空闲30分钟后退出' }],
  })
  assert.ok('id' in access)
  await act(s, 'preview', { id: access.id, revision: 1 })
  assert.equal((await read(s, access.id)).body.report.diff[0].after, '30 分钟')
  const draft = await describe('把供应商显示名改成合作伙伴', request, { previous: { question, stamp } })
  assert.ok('id' in draft)
  const current = async () => read(s, draft.id)
  const initial = await current()
  assert.deepEqual(initial.body.differences, [
    { target: 'Supplier', field: '显示名称', before: '供应商', after: '合作伙伴' },
  ])
  await assert.rejects(act(s, 'submit', ref(initial)), /模拟验证/)
  await assert.rejects(act(s, 'simulate', ref(initial)), /预览/)
  await act(s, 'preview', ref(initial))
  const tested = await current()
  assert.equal(tested.stage, 'draft')
  assert.equal(tested.body.report.passed, 2)
  assert.equal((await db`select model_rev from spaces where id=${s}`)[0].model_rev, 1)
  await assert.rejects(act(s, 'submit', ref(initial)), { status: 409 })
  await act(s, 'submit', ref(tested))
  const pending = await current()
  assert.equal(pending.stage, 'pending')
  const decision = { ...ref(pending), note: '已核对显示名称', accept: true }
  await assert.rejects(act(s, 'review', decision, account('reviewer', 'author')), { status: 403 })
  await act(s, 'review', decision, reviewer)
  await act(s, 'publish', ref(await current()))
  await assert.rejects(act(s, 'submit', { id: access.id, revision: 2 }), { status: 409 })
  const last = await describe('查看对象属性', { mode: 'read', topics: ['model'] })
  assert.ok('reading' in last && last.reading)
  assert.equal(last.reading.rows[0].ref, 'Supplier')
  assert.equal(last.reading.rows[0].name, '合作伙伴')
  assert.equal(last.reading.rows[0].value, first.reading.rows[0].value)
  await assert.rejects(
    describe('把供应商显示名改成合作伙伴', request, { previous: { question, stamp } }),
    /查询后配置已改变/,
  )
})

test('selected provider only, upstream rejection stays separate from the Studio session', async () => {
  const shape = z.strictObject({ ok: z.boolean() })
  for (const status of [401, 403, 429]) {
    let calls = 0
    await assert.rejects(
      askModel('instructions', 'text', shape, async (_, r) => {
        calls++
        assert.equal(new Headers(r?.headers).get('x-goog-api-key'), 'fixture')
        assert.equal(new Headers(r?.headers).get('authorization'), null)
        return new Response('private provider diagnostic', { status })
      }),
      (e: any) => e.status === (status === 429 ? 429 : 502) && !e.message.includes('private'),
    )
    assert.equal(calls, 1)
  }
  process.env.STUDIO_AI_PROVIDER = 'off'
  assert.equal(provider(), null)
  await assert.rejects(askModel('a', 'b', shape, mock({ ok: true })), { status: 409 })
  process.env.STUDIO_AI_PROVIDER = 'gemini'
})
test('inbox isolates workspaces, excludes self-review, and returns only actionable summaries', async () => {
  const s = await space()
  const p = await plan(s)
  const tasks = async (space: string, a = admin) => JSON.parse(JSON.stringify(await act(space, 'tasks', {}, a)))
  assert.deepEqual(await tasks(s), [{ id: p.id, stage: 'draft', title: goal.title }])
  assert.deepEqual(await tasks(s, reviewer), [])
  assert.deepEqual(await tasks(await space()), [])
  assert.deepEqual(await tasks(s, account('owner', 'someone-else')), [])
  await act(s, 'simulate', p)
  assert.deepEqual(await tasks(s), [])
  assert.deepEqual(await tasks(s, account('reviewer', 'author')), [])
  assert.deepEqual(await tasks(s, reviewer), [{ id: p.id, stage: 'pending', title: goal.title }])
  await act(s, 'review', { ...ref(await read(s, p.id)), note: '审核已通过', accept: true }, reviewer)
  assert.deepEqual(await tasks(s, reviewer), [])
  assert.deepEqual(await tasks(s), [{ id: p.id, stage: 'approved', title: goal.title }])
})
test('center enforces menu, action, row scope, tenant and actor before model access', async () => {
  for (const key of ['viewer', 'operator'])
    assert.throws(() => checkRequest(account(key, 'x').view.current, '/api/center/overview'), { status: 403 })
  for (const override of [{ menus: [] }, { scope: 'orders' as const }, { actions: [] }]) {
    assert.throws(() => checkRequest({ ...reviewer.view.current, ...override }, '/api/center/review'), {
      status: 403,
    })
  }
  const s = await space(),
    x = await plan(s)
  for (const verb of ['insights', 'adopt']) {
    for (const key of ['reviewer', 'viewer', 'operator'])
      await assert.rejects(act(s, verb, {}, account(key, 'other')), { status: 403 })
    await assert.rejects(act(s, verb, {}), { status: 409 })
    const limited = account('owner', 'author')
    limited.view = {
      ...limited.view,
      current: { ...limited.view.current, menus: limited.view.current.menus.filter((k) => k !== 'runs') },
    }
    await assert.rejects(act(s, verb, {}, limited), { status: 403 })
  }
  await assert.rejects(act(await space(), 'simulate', x), { status: 404 })
  await assert.rejects(act(s, 'simulate', x, account('owner', 'other')), { status: 403 })
  await assert.rejects(act(s, 'describe', { text: 'password: <private>' }), { status: 400 })
  await assert.rejects(plan(s, { ...goal, publish: true }), { status: 422 })
})
test('clarification, complete simulation rollback, independent review and atomic release', async () => {
  const s = await space(),
    q = await plan(s, { questions: ['请问具体准入门槛？'] })
  await assert.rejects(act(s, 'simulate', q))
  const x = await plan(s, goal, q)
  await assert.rejects(act(s, 'simulate', q), { status: 409 })
  await act(s, 'simulate', x)
  const p = await read(s, x.id)
  assert.equal(p.body.turns.length, 4)
  assert.equal(p.body.report.passed, 2)
  assert.equal(p.body.report.accessRev, 1)
  assert.equal((await db`select * from releases where space=${s}`).length, 0)
  assert.equal((await db`select * from rule_versions where space=${s}`).length, 0)
  assert.equal((await db`select * from access_versions where space=${s}`).length, 0)
  const vote = { ...ref(p), accept: true, note: '可以发布了' }
  await assert.rejects(act(s, 'review', vote, account('reviewer', 'author')), { status: 403 })
  await assert.rejects(act(s, 'publish', ref(p)), { status: 409 })
  await act(s, 'review', vote, reviewer)
  const approved = ref(await read(s, x.id))
  const completed = await Promise.allSettled([act(s, 'publish', approved), act(s, 'publish', approved)])
  assert.equal(completed.filter((t) => t.status === 'fulfilled').length, 1)
  const [r] = await db`select * from rule_versions where space=${s}`
  assert.equal(r.state, 'published')
  assert.equal(r.reviewer, 'reader')
  assert.equal((await db`select model_rev from spaces where id=${s}`)[0].model_rev, 1)
  assert.equal((await db`select policy from access_versions where space=${s}`)[0].policy.minutes, 30)
  assert.equal((await read(s, x.id)).stage, 'published')
})
test('errors late in access or rule checks roll back all model and rule writes', async () => {
  for (const value of [
    { ...goal, access: ['授予 演练观察员 建模管理员'] },
    { ...goal, rules: [{ ...goal.rules[0], expression: 'Supplier.days >= 28' }] },
  ]) {
    const s = await space(),
      x = await plan(s, value)
    await assert.rejects(act(s, 'simulate', x))
    assert.equal((await read(s, x.id)).stage, 'draft')
    assert.equal((await db`select * from releases where space=${s}`).length, 0)
    assert.equal((await db`select * from rule_versions where space=${s}`).length, 0)
  }
})
test('editing after rejection clears approval, version drift blocks release', async () => {
  const s = await space(),
    x = await plan(s)
  await act(s, 'simulate', x)
  await act(s, 'review', { ...ref(await read(s, x.id)), accept: false, note: '请补充说明' }, reviewer)
  const rejected = await read(s, x.id)
  assert.equal(rejected.stage, 'rejected')
  await assert.rejects(act(s, 'publish', ref(rejected)))
  const revised = await plan(s, goal, ref(rejected))
  assert.equal((await read(s, x.id)).reviewer, null)
  const approved = await approve(s, revised)
  await db`update spaces set edit_seq=edit_seq+1 where id=${s}`
  await assert.rejects(act(s, 'publish', approved), /已变化/)
  assert.equal((await db`select * from releases where space=${s}`).length, 0)
})
test('report mismatch aborts a real publish after all writes', async () => {
  const s = await space(),
    x = await approve(s, await plan(s))
  await db`update configuration_plans set body=jsonb_set(body,'{report,passed}','0') where space=${s}`
  await assert.rejects(act(s, 'publish', x), /不一致/)
  assert.equal((await db`select model_rev from spaces where id=${s}`)[0].model_rev, 0)
  assert.equal((await db`select * from access_versions where space=${s}`).length, 0)
  assert.equal((await db`select * from rule_versions where space=${s}`).length, 0)
})
test('reuse is additive and rejects conflicting names, required additions and invalid links', () => {
  const intent = resultSchema.parse(goal) as Intent
  const base = mergeOntology({ types: [], links: [] }, intent).definition
  const field = { key: 'city', label: '城市', type: 'string' as const, required: false }
  const next = {
    ...intent,
    types: [{ ...intent.types[0], fields: [field] }],
    links: [{ key: 'owns', from: 'Supplier', to: 'Supplier', label: '上级' }],
  }
  assert.equal(mergeOntology(base, next).changes.length, 2)
  assert.equal(base.types[0].fields.length, 1)
  assert.throws(() => mergeOntology(base, { ...next, types: [{ ...next.types[0], key: 'Seller' }] }))
  assert.throws(() =>
    mergeOntology(base, { ...next, types: [{ ...next.types[0], fields: [{ ...field, required: true }] }] }),
  )
  assert.throws(() => mergeOntology(base, { ...next, links: [{ ...next.links[0], to: 'Missing' }] }))
})

test('empty lab builds all three feeds, forecasts both paths, and reuses them next time', async () => {
  const schema = 'trial_' + randomUUID().replaceAll('-', '')
  await db`create schema ${db(schema)}`
  const temp = postgres(process.env.DATABASE_URL!, { connection: { search_path: schema }, onnotice: () => {} })
  try {
    await migrate(temp)
    await seed(temp, true)
    await seedReceipts(temp)
    const s = 'haohu'
    const c = {
      companyId: randomUUID(),
      version: 'haohu-synthetic',
      steps: ['O04', 'O09', 'R12'].map((code) => ({ code, role: code === 'R12' ? 'finance' : 'care' })),
    } as Connection
    const routes = [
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
        thresholdFen: 1000,
      },
    ]
    const generate = async (cap: number) => {
      const adjusted = structuredClone(routes)
      adjusted[2].thresholdFen = cap
      const item = await center(
        temp,
        s,
        admin,
        c,
        'describe',
        { text: '退款及分摊双入口' },
        mock({ title: '联调', summary: '三节点补证演练', routes: adjusted, reuse: ['Receipt'] }),
      )
      assert.ok('id' in item)
      return { id: item.id, revision: 1 }
    }
    const x = await generate(1000)
    const latest = async (id: string) =>
      (await temp`select * from configuration_plans where space=${s} and id=${id}`)[0]
    await center(temp, s, admin, c, 'simulate', x)
    const r = (await latest(x.id)).body.report
    assert.equal(r.passed, 47)
    assert.equal(r.routes.filter((t: any) => t.created && t.demo).length, 3)
    assert.equal(r.proofs.length, 6)
    assert.equal(r.impact.length, 8)
    for (const entry of ['native', 'agent']) {
      const find = (code: string) => r.impact.find((t: any) => t.scenario === code && t.entry === entry).nodes
      assert.deepEqual(find('D1011-L1'), ['O04', 'R12'])
      assert.deepEqual(find('D1010-L1'), ['O09', 'R12'])
      assert.deepEqual(find('D1012-L1'), ['R12'])
      assert.deepEqual(find('D1013-L1'), ['O04', 'O09', 'R12'])
    }
    assert.equal((await temp`select id from proof_feeds`).length, 0)
    await center(temp, s, reviewer, c, 'review', { ...x, revision: 2, note: '演练验证通过', accept: true })
    await center(temp, s, admin, c, 'publish', { ...x, revision: 3 })
    assert.equal((await temp`select id from proof_feeds`).length, 3)
    const second = await generate(1200)
    await center(temp, s, admin, c, 'simulate', second)
    const updated = (await latest(second.id)).body.report
    assert.equal(updated.routes.filter((t: any) => !t.created).length, 3)
    assert.equal(updated.impact.filter((t: any) => t.nodes.includes('R12')).length, 4)
    await center(temp, s, reviewer, c, 'review', { ...second, revision: 2, note: '第二批复核', accept: true })
    await temp`update proof_feeds set enabled=false where node='O04'`
    await assert.rejects(center(temp, s, admin, c, 'publish', { ...second, revision: 3 }), /已变化/)
  } finally {
    await temp.end()
    await db`drop schema ${db(schema)} cascade`
  }
})

import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { compile } from '../src/expression.ts'
import { activeRule, editRules, ruleState, simulate, evaluate, type Spec } from '../src/rulebook.ts'
import { consume, invokeRule } from '../src/rule-gateway.ts'
import { pool, migrate } from '../src/db.ts'
import { saveModel, addObject, submit, decide } from '../src/catalog.ts'
import { applyRules, purpose } from '../src/apply-rules.ts'
import {
  matches,
  validateRoute,
  allowedSources,
  routedEffect,
  mappedValues,
  type Route,
} from '../src/routing.ts'
import { resolve, renew } from '../src/bindings.ts'
import { listRuns } from '../src/runs.ts'
import { definition } from '../examples/haohu.ts'
import { returns } from '../examples/return-rules.ts'
import type { Actor } from '../src/shared.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  space = 'rule-' + randomUUID().slice(0, 10)
const owner: Actor = { id: 'author', role: 'owner' },
  reviewer: Actor = { id: 'auditor', role: 'reviewer' }
const program: Spec[] = returns.map(({ step, label, expression }) => ({ step, label, expression }))
const body = { program, modelRev: 1, parent: null }
const act = (action: string, x: object, a = owner) =>
  editRules(db, space, a, action, x).then((v) => {
    assert.ok('rev' in v)
    return v
  })
const note = '本机合成演练审核'
before(async () => {
  await migrate(db)
  await db.begin(async (tx) => {
    await tx`insert into spaces(id,title) values(${space},'验证规则')`
    await saveModel(tx, space, owner, { definition, seq: 0, note }, true)
  })
})
after(() => db.end({ timeout: 3 }))

test('表达式按优先级处理布尔、比较和整数分，拒绝脚本、隐式转换、越权和越界', () => {
  const calc = (expr: string) => compile(expr, ['Order.fee']).evaluate({ 'Order.fee': 25 })
  assert.equal(calc('Order.fee - (10 + 12)'), 3)
  assert.equal(calc('Order.fee < 2 || !(Order.fee == 26) && true'), true)
  for (const bad of [
    'alert(1)',
    'Order.fee.constructor',
    'Order.fee + "0"',
    'Order.fee + 9999999999999',
    'Order.fee == true',
    'Order.fee / 0',
    'Other.value == 0',
    'true',
    '('.repeat(35) + 'Order.fee' + ')'.repeat(35),
  ])
    assert.throws(() => calc(bad))
  assert.throws(() => compile('Order.fee == 0', ['Order.fee']).evaluate({}))
})
test('场景的 35 项基准均成功，错误金额表达式失败且样本不能被请求替换', () => {
  const result = simulate(space, definition, program)
  assert.equal(result.total, 35)
  assert.deepEqual(
    result.rows.filter((r) => !r.pass),
    [],
  )
  const copy = structuredClone(program)
  copy[7].expression = 'Result.gross - Allocation.variable - Allocation.unallocated'
  assert.ok(simulate(space, definition, copy).passed < result.total)
  copy[7].samples = []
  assert.throws(() => simulate(space, definition, copy))
  assert.throws(() => simulate(space, definition, program.slice(1)))
  assert.throws(() =>
    evaluate(definition, { ...program[0], expression: 'Approval.cap > 1' }, returns[0], { 'Approval.cap': 10 }),
  )
})
test('非皓湖本体也可建独立检查，要求正反例与已有属性', () => {
  const model = { types: definition.types.slice(0, 1), links: [] }
  const local: Spec = {
    step: 'Custom1',
    label: '数量',
    expression: 'OrderLine.qty > 0',
    samples: [
      { label: '正常', values: { 'OrderLine.qty': 1 }, expected: true },
      { label: '缺货', values: { 'OrderLine.qty': 0 }, expected: false },
    ],
  }
  assert.equal(simulate(space, model, [local]).passed, 2)
  assert.equal(simulate(space, model, [{ ...local, expression: 'Period.paid > 0' }]).passed, 0)
  assert.throws(() => simulate(space, model, [{ ...local, source: 'Unknown' }]))
})
test('规则调用绑定岗位和案件，一次性凭证不可复用或跨步骤', async () => {
  const claim = { caseId: randomUUID(), step: 'O08', agentId: 'a', heartbeat: randomUUID(), role: 'care' }
  let total = 0
  const compute = async () => {
    total++
    return { id: randomUUID(), verdict: { paths: [], value: true, outcome: 'pass' } }
  }
  const a = await invokeRule(claim, compute, async ({ token }) => {
    const result = await consume('Rule ' + token, claim)
    await assert.rejects(consume('Rule ' + token, claim))
    return result.id
  })
  assert.equal(a.outcome, 'pass')
  await assert.rejects(
    invokeRule(
      claim,
      compute,
      async ({ token }) => (await consume('Rule ' + token, { ...claim, step: 'R12' })).id,
    ),
  )
  await assert.rejects(invokeRule(claim, compute, async () => randomUUID()))
  assert.equal(total, 1)
})
test('未模拟、失败、伪造报告、未审核、作者自审、访客及跨空间读取均被拒绝', async () => {
  await assert.rejects(activeRule(db, space, 1))
  await assert.rejects(act('simulate', { ...body, report: { passed: 999 } }))
  await assert.rejects(act('simulate', body, reviewer))
  const draft = await act('draft', body)
  await assert.rejects(act('submit', { rev: draft.rev, note }))
  const wrong = structuredClone(program)
  wrong[0].expression = 'Policy.path != "诉求"'
  const failed = await act('simulate', { ...body, program: wrong })
  assert.equal(failed.state, 'failed')
  await assert.rejects(act('submit', { rev: failed.rev, note }))
  const { rev } = await act('simulate', body)
  await assert.rejects(act('publish', { rev, note }))
  await assert.rejects(ruleState(db, space, { id: 'visitor', role: 'viewer' }))
  await assert.rejects(ruleState(db, 'invalid-space', owner, String(rev)))
  await act('submit', { rev, note })
  await assert.rejects(act('review', { rev, note, accept: true }, { id: owner.id, role: 'reviewer' }), /自审/)
  await act('review', { rev, note, accept: false }, reviewer)
  await assert.rejects(act('publish', { rev, note }))
})
test('并发发布唯一生效，在办案件、过期规则或本体更新阻止切换', async () => {
  const approve = async () => {
    const { rev } = await act('simulate', body)
    await act('submit', { rev, note })
    await act('review', { rev, note, accept: true }, reviewer)
    return rev
  }
  const a = await approve(),
    b = await approve()
  await db`insert into scenarios(space,code,label,object_ids) values(${space},'case','演练','{}')`
  await db`insert into runs(space,scenario,actor,company,version,request_key,state) values(${space},'case','author',${randomUUID()},'1',${randomUUID()},'running')`
  await assert.rejects(act('publish', { rev: a, note }), /办结/)
  const next = structuredClone(definition)
  next.types[0].label = '订单明细'
  await assert.rejects(
    db.begin((tx) => saveModel(tx, space, owner, { definition: next, seq: 1, note }, true)),
    /办结/,
  )
  await db`update runs set state='stopped' where space=${space}`
  const results = await Promise.allSettled([a, b].map((rev) => act('publish', { rev, note })))
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const live = await activeRule(db, space, 1)
  await assert.rejects(act('publish', { rev: live.rev, note }))
  await db.begin((tx) => saveModel(tx, space, owner, { definition: next, seq: 1, note }, true))
  await assert.rejects(activeRule(db, space, 2), /版本不一致/)
})
test('生效表达式可收紧退款条件，取数只认同案同岗位凭据，撤销后隐藏调用并拦截', async () => {
  const s = 'pilot-' + randomUUID().slice(0, 10),
    role = 'support',
    agentId = randomUUID(),
    heartbeat = randomUUID()
  const actor: Actor = { id: 'zhimai/agent/' + role + '/' + agentId, role: 'service', space: s }
  const amounts = { cap: 50000, prior: 0, frozen: 0, proposed: 499, approval: 'AP-1' }
  const source = await db.begin(async (tx) => {
    await tx`insert into spaces(id,title) values(${s},'规则执行验证')`
    await saveModel(tx, s, owner, { definition, seq: 0, note }, true)
    const o = await addObject(tx, s, owner, {
      kind: 'Approval',
      namespace: 'pilot',
      code: 'A1',
      title: '核准单',
    })
    const src = await submit(tx, s, owner, {
      objectId: o.id,
      title: '退款凭据',
      ref: 'S1',
      locator: '第1行',
      excerpt: '合成金额 499 分',
      values: amounts,
      audience: 'business',
    })
    await decide(tx, s, reviewer, src.id, { decision: 'publish', reason: note })
    await tx`insert into scenarios(space,code,label,object_ids) values(${s},'pilot','单案',${tx.json({ Approval: o.id })})`
    return src
  })
  const altered = structuredClone(program)
  const rule = altered.find((t) => t.step === 'O08')!
  rule.expression += ' && Approval.proposed >= 500'
  const release = await editRules(db, s, owner, 'simulate', { ...body, program: altered })
  assert.ok('rev' in release && release.state === 'simulated')
  const rev = release.rev
  await editRules(db, s, owner, 'submit', { rev, note })
  await editRules(db, s, reviewer, 'review', { rev, note, accept: true })
  await editRules(db, s, owner, 'publish', { rev, note })
  const setup = async () => {
    const caseId = randomUUID()
    const [{ id }] =
      await db`insert into runs(space,scenario,actor,company,version,request_key,state,case_id,entry,rule_rev,current_step)
      values(${s},'pilot','author',${randomUUID()},'1',${randomUUID()},'running',${caseId},'agent',${rev},'O08') returning id`
    const context = { consumerRef: caseId, purpose }
    const { bindingId, snapshotId } = await db.begin((tx) =>
      resolve(tx, s, actor, {
        ...context,
        object: { type: 'Approval', key: 'A1', namespace: 'pilot' },
        paths: Object.keys(amounts),
        modelRelease: 'v1',
      }),
    )
    return {
      space: s,
      runId: id,
      caseId,
      step: 'O08',
      role,
      agentId,
      heartbeat,
      bindingId,
      proofs: [{ actor, role, proof: { ...context, bindingId, snapshotId } }],
      model: definition,
      modelRev: 1,
      ruleRev: rev,
      verifyRoles: async () => {},
      agent: async ({ token, origin, ...claim }: import('../src/rule-gateway.ts').Grant) =>
        (await consume('Rule ' + token, claim)).id,
    }
  }
  const first = await setup()
  await assert.rejects(applyRules(db, { ...first, agentId: randomUUID() }), /岗位/)
  await assert.rejects(applyRules(db, { ...first, ruleRev: rev + 1 }), /版本/)
  await assert.rejects(
    applyRules(db, {
      ...first,
      verifyRoles: async () => {
        throw Error('岗位已停用')
      },
    }),
    /停用/,
  )
  const slot = returns.find((t) => t.step === 'O08')!
  const vals = Object.fromEntries(Object.entries(amounts).map(([k, v]) => ['Approval.' + k, v]))
  assert.equal(
    evaluate(
      definition,
      program.find((t) => t.step === 'O08')!,
      slot,
      vals,
    ).outcome,
    'pass',
  )
  assert.equal((await applyRules(db, first)).outcome, 'block')
  await db`update runs set state='blocked' where space=${s} and id=${first.runId}`
  assert.equal((await listRuns(db, s))[0].calls[0].outcome, 'block')
  const second = await setup()
  await assert.rejects(applyRules(db, { ...second, proofs: [...first.proofs, ...second.proofs] }), /凭据/)
  await db.begin((tx) => decide(tx, s, reviewer, source.id, { decision: 'revoke', reason: note }))
  await assert.rejects(applyRules(db, second), /缺少有效依据/)
  const old = (await listRuns(db, s)).find((r) => r.invalid)
  assert.ok(old?.invalid && !old.calls.length)
  assert.equal((await db`select * from rule_calls where space=${s}`).length, 1)
})
const liveFlow = {
  version: 'haohu-test',
  steps: [
    { code: 'O09', role: 'care' },
    { code: 'O08', role: 'care' },
    { code: 'R12', role: 'finance' },
  ],
}
const route: Route = {
  node: 'O09',
  role: 'care',
  flow: liveFlow.version,
  entries: ['native', 'agent'],
  pass: 'resume',
  fail: 'need',
  map: {
    'Receipt.approved': 'Approval.proposed',
    'Receipt.paidBack': 'Receipt.paidBack',
  },
}
const rule: Spec = {
  step: 'Custom1',
  label: '差异补证',
  expression: 'Receipt.approved == Receipt.paidBack',
  binding: route,
  samples: [
    { label: '正', expected: true, values: { 'Receipt.approved': 100, 'Receipt.paidBack': 100 } },
    { label: '反', expected: false, values: { 'Receipt.approved': 100, 'Receipt.paidBack': 99 } },
  ],
}
const trial = (b: Partial<Route> = {}) =>
  simulate('haohu', definition, [...program, { ...rule, binding: { ...route, ...b } }], liveFlow)
test('绑定模拟检查真实映射，自动补证不能以错误字段或仅验证正例的判断放行', () => {
  const ok = trial()
  assert.equal(ok.total, 39)
  assert.equal(ok.passed, 39)
  assert.deepEqual(
    ok.rows.slice(-2).map((r) => r.outcome),
    ['resume', 'need'],
  )
  const wrong = trial({ map: { ...route.map, 'Receipt.paidBack': 'Receipt.approved' } })
  assert.equal(wrong.passed, 38)
  assert.equal(wrong.rows.at(-1)?.pass, false)
  assert.throws(() => trial({ map: { ...route.map, 'Receipt.paidBack': 'Approval.proposed' } }), /多个比较参数/)
  assert.throws(() => simulate('other', definition, [...program, rule], liveFlow))
  assert.throws(
    () => simulate('haohu', definition, [...program, rule, { ...rule, step: 'Custom2' }], liveFlow),
    /一条补证/,
  )
})
test('节点、岗位、版本、动作及类型白名单，拒绝财务越权映射、额外输入和不可执行动作', () => {
  for (const b of [
    { role: 'finance' },
    { flow: 'old' },
    { node: 'R10' },
    { node: 'O08' },
    { entries: ['agent', 'agent'] },
    { pass: 'continue' },
    { fail: 'record' },
    { map: {} },
    { map: { ...route.map, 'OrderLine.qty': 'Receipt.payment' } },
    { map: { ...route.map, 'Receipt.approved': 'Period.cost' } },
    { map: { ...route.map, 'Receipt.approved': 'Receipt.payment' } },
  ] as Partial<Route>[])
    assert.throws(() => trial(b))
  assert.throws(() =>
    simulate(
      'haohu',
      definition,
      program.map((r, i) => (i ? r : { ...r, binding: route })),
      liveFlow,
    ),
  )
  assert.throws(() => mappedValues(route, { 'Receipt.paidBack': 20 }))
  assert.ok(!allowedSources('O09').includes('Period.paid'))
  assert.ok(allowedSources('R12').includes('Result.gross'))
})
test('自定义判断可以按入口和节点独立触发，记录与阻断分开执行', () => {
  const b: Route = {
    ...route,
    entries: ['agent'],
    node: 'O08',
    map: { 'Receipt.approved': 'Approval.cap', 'Receipt.paidBack': 'Approval.proposed' },
    pass: 'continue',
    fail: 'record',
  }
  validateRoute(definition, { ...rule, binding: b })
  assert.equal(matches(b, 'native', 'O08'), false)
  assert.equal(matches(b, 'agent', 'O02'), false)
  assert.equal(matches(b, 'agent', 'O08'), true)
  assert.equal(matches(b, 'board', 'O08'), false)
  const facts = mappedValues(b, { 'Approval.proposed': 99, 'Approval.cap': 100 })
  assert.equal(evaluate(definition, rule, undefined, facts).value, false)
  assert.equal(routedEffect(b, false, 0), 'record')
  assert.equal(routedEffect({ ...b, fail: 'block' }, false, 0), 'block')
  assert.equal(routedEffect(route, true, 0), 'continue')
  assert.equal(routedEffect(route, true, 1), 'resume')
})
test('原案补证可重新签发过期上游凭据，不能更换取证人、用途、案件或原始证据', async () => {
  const s = 'fresh-' + randomUUID().slice(0, 12)
  const context = { purpose, consumerRef: randomUUID() }
  const { source, b } = await db.begin(async (tx) => {
    await tx`insert into spaces(id,title) values(${s},'续办验证')`
    await saveModel(tx, s, owner, { definition, seq: 0, note }, true)
    const o = await addObject(tx, s, owner, {
      kind: 'Approval',
      namespace: 'pilot',
      code: 'A2',
      title: '核准单',
    })
    const source = await submit(tx, s, owner, {
      objectId: o.id,
      title: '核准凭据',
      ref: 'S2',
      locator: '第1行',
      excerpt: note,
      values: { proposed: 199 },
      audience: 'business',
    })
    await decide(tx, s, reviewer, source.id, { decision: 'publish', reason: note })
    const b = await resolve(tx, s, owner, {
      ...context,
      object: { type: 'Approval', key: 'A2', namespace: 'pilot' },
      paths: ['proposed'],
      modelRelease: 'v1',
    })
    await tx`update bindings set valid_until=now()-interval '5 minutes' where space=${s} and id=${b.bindingId}`
    return { source, b }
  })
  const fresh = (actor = owner, consumer = context.consumerRef, use = purpose) =>
    db.begin((tx) => renew(tx, s, actor, b.bindingId, consumer, use))
  assert.notEqual((await fresh()).bindingId, b.bindingId)
  await assert.rejects(fresh(reviewer))
  await assert.rejects(fresh(owner, randomUUID()))
  await assert.rejects(fresh(owner, context.consumerRef, 'other'))
  await db.begin((tx) => decide(tx, s, reviewer, source.id, { decision: 'revoke', reason: note }))
  await assert.rejects(fresh())
})

import { capabilities, ready, type Plan } from '../examples/recovery.ts'
import { checkMaterials } from '../src/supplements.ts'
import { execute } from '../integrations/zhimai/flow.ts'
import type { Connection, View } from '../integrations/zhimai/client.ts'

const configurable = (p: Partial<Plan> = {}): Spec => ({
  step: 'Custom3',
  label: '成本分摊差异',
  expression: 'Allocation.unallocated <= 1200',
  samples: [
    { label: '已核实', values: { 'Allocation.unallocated': 700 }, expected: true },
    { label: '未核实', values: { 'Allocation.unallocated': 2700 }, expected: false },
  ],
  binding: {
    ...route,
    node: 'R12',
    role: 'finance',
    map: { 'Allocation.unallocated': 'Allocation.unallocated' },
    recovery: { ...capabilities.R12.preset, ...p },
  },
})
test('同一入口多节点分别审核，续办条件与真实映射共同决定模拟结果', () => {
  const check = (p: Partial<Plan> = {}) =>
    simulate('haohu', definition, [...program, rule, configurable(p)], liveFlow)
  const v = check()
  assert.equal(v.total, 43)
  assert.equal(v.passed, v.total)
  const wrong = check({ conditions: [{ field: 'Allocation.estimate', op: 'eq', value: '是' }] })
  assert.equal(wrong.passed, wrong.total - 1)
  const p = capabilities.R12.preset
  assert.equal(ready(p, { ...capabilities.R12.example, 'Allocation.estimate': '是' }), false)
  assert.equal(ready(p, capabilities.R12.example), true)
})
test('拒绝把财务更正交给物流、向上游重放、遗漏配对字段或比较错误类型', () => {
  for (const delta of [
    { reviewer: 'logistics' },
    { targets: ['R02'] },
    { targets: ['R10', 'R12'] },
    { targets: ['R12', 'R12'] },
    { fields: ['Allocation.estimate', 'Allocation.variable'] },
    { fields: ['Allocation.estimate', 'Approval.cap'] },
    { documents: ['凭证', '凭证'] },
    { conditions: [{ field: 'Allocation.estimate', op: 'gte', value: 5 }] },
    { conditions: [{ field: 'Period.paid', op: 'eq', value: 1 }] },
  ] as Partial<Plan>[])
    assert.throws(() => validateRoute(definition, configurable(delta)))
})
test('必备凭证、分摊版本、金额总额、类型及允许更正字段都由服务端复核', () => {
  const cap = capabilities.R12
  const prior = { variable: 7500, unallocated: 2700, version: 'alloc-demo-v1' }
  const check = (extra: Record<string, number | string | boolean>, documents = ['A', 'B']) =>
    checkMaterials('R12', cap.preset, prior, { documents, values: { ...cap.example, ...extra } })
  check({})
  assert.throws(() => check({}, ['A']))
  assert.throws(() => check({}, ['A', 'A']))
  assert.throws(() => check({ 'Allocation.version': 'alloc-demo-v1' }))
  assert.throws(() => check({ 'Allocation.unallocated': 800 }))
  assert.throws(() => check({ 'Allocation.variable': '9500' }))
  assert.throws(() => check({ 'Receipt.paidBack': 100 }))
  assert.throws(() =>
    checkMaterials(
      'O04',
      capabilities.O04.preset,
      {},
      { documents: ['x'], values: { 'ReturnParcel.matched': 'true' } },
    ),
  )
})
test('智脉人工核验节点可以在原修订等待补证，无确认或退款副作用', async () => {
  const step = { code: 'O04', role: 'care' }
  const view = {
    case: { id: randomUUID(), rev: 12, state: 'review' },
    currentStep: step,
    steps: [],
  } as unknown as View
  const actions: string[] = []
  const out = await execute({ steps: [step] } as Connection, randomUUID(), {
    native: view,
    begin: async () => {},
    pause: async () => {
      throw Error('不得代为批准')
    },
    recheck: async () => {},
    record: async (_, t) => {
      if (t) actions.push(t.action)
    },
    read: async () => ({ bindingId: randomUUID(), values: { matched: false } }),
    rules: () => ({
      keys: ['Custom2'],
      resumable: true,
      recovery: { node: 'O04', key: 'Custom2', label: '匹配运单', plan: capabilities.O04.preset },
    }),
    evaluate: async () => ({ paths: ['ReturnParcel.matched'], value: false, outcome: 'need' }),
    dispatch: async (_, method) => {
      actions.push(method)
      return view
    },
    amounts: async () => {
      throw Error('提前核算')
    },
  })
  assert.equal(out.status, 'need')
  assert.deepEqual(actions, ['rule_need', 'detail'])
})

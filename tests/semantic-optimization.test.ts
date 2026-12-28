import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Access } from '../src/access.ts'
import { topic, type Experiment } from '../examples/semantic-trial.ts'
import {
  who,
  db,
  owner,
  label,
  other,
  space,
  blank,
  factory,
  ask,
  scan,
  file,
  fresh,
  prepare,
  reviewer,
  approve,
  op,
  state,
  call,
  tuning,
  learn,
  decision,
  trial,
} from './semantic-fixture.ts'

async function proposal(a: Access, target: string, names: string[], articles: string[] = []) {
  const id = randomUUID()
  for (const [i, name] of names.entries()) {
    const d = await ask(i === 0 ? 'Define ' + name : '解释' + name, a, i === 0 ? 'en' : 'zh')
    assert.notDeepEqual(d.terms!.match!.ids, [target])
    await label(a, target, articles)
  }
  const { ideas } = await tuning(a)
  const keys = names.map((n) => {
    const idea = ideas.find((i) => i.phrase === n)
    assert.equal(idea?.target, target, JSON.stringify(ideas))
    return idea!.key
  })
  const payload = { keys, target, percent: 50, minimum: 5 }
  await assert.rejects(call(a, { action: 'previewOptimization', ...payload, minimum: 1 }))
  const preview = (await call(a, { action: 'previewOptimization', ...payload })).terms!.learning!.tuning!
    .preview!
  assert.ok(preview.replay.changed >= names.length)
  assert.ok(preview.replay.after.correct > preview.replay.before.correct)
  const cmd = { action: 'submitOptimization', id, ...payload, impact: preview.replay.digest }
  await assert.rejects(call(a, { ...cmd, percent: 25 }))
  await call(a, cmd)
  await call(a, cmd)
  return await trial(a, id)
}
async function exercise(a: Access, target: string, names: string[], articles: string[] = [], leave = false) {
  const s = a.spaces[0].id,
    check = who('reviewer', 'auditor', s)
  const pending = await proposal(a, target, names, articles)
  assert.equal(pending.state, 'pending')
  const start = decision(pending, 'start')
  await assert.rejects(call(who('reviewer', a.actor.id, s), start), { status: 403 })
  await assert.rejects(call(who('reviewer', 'outsider', s === space ? other : space), start), { status: 404 })
  await call(check, start)
  await call(check, start)
  await assert.rejects(call(check, { ...start, note: 'A different note' }))
  const active = await trial(check, pending.id)
  assert.equal(active.state, 'running')
  await assert.rejects(call(check, decision(active, 'promote')))
  const arms = []
  for (let i = 0; i < 10; i++) {
    const u = who(i % 2 ? 'reviewer' : 'owner', 'labeler-' + i, s)
    const one = await ask('Define ' + names[0], u)
    const variant = !!one.terms?.optimized
    arms.push(variant)
    await label(u, target, articles)
    const two = await ask('解释' + names[1], u, 'zh')
    assert.equal(!!two.terms!.optimized, variant)
    for (const answer of [one, two]) {
      assert.equal(answer.terms!.match!.ids.includes(target), variant)
      if (articles.length) assert.equal(answer.memory!.matched.includes(articles[0]), variant || answer === two)
    }
    await label(u, target, articles)
  }
  assert.equal(arms.filter(Boolean).length, 5)
  await assert.rejects(call(check, decision(active, 'promote')))
  const scored = await trial(check, pending.id)
  assert.deepEqual(
    [
      scored.results.control.correct,
      scored.results.variant.correct,
      scored.results.wins,
      scored.results.losses,
    ],
    [0, 10, 20, 0],
  )
  assert.equal(scored.results.recommendation, 'promote')
  assert.equal(scored.results.control.retrieved, articles.length * 5)
  assert.equal(scored.results.variant.retrieved, articles.length * 10)
  await call(check, decision(scored, 'promote'))
  const approved = await trial(check, pending.id)
  assert.equal(approved.state, 'promoted')
  const reader = who('owner', 'new', s)
  for (const q of ['Define ' + names[0], '解释' + names[1]])
    assert.deepEqual((await ask(q, reader)).terms!.match!.ids, [target])
  await label(reader, target, articles)
  const after = await trial(check, pending.id)
  assert.equal(after.monitor?.wins, 1)
  assert.equal(after.results.scored, 20)
  if (!leave) await undo(check, reader, approved, names[0], target)
  return approved
}
async function undo(check: Access, reader: Access, approved: Experiment, name: string, target: string) {
  const current = await trial(check, approved.id)
  assert.ok(current.monitor!.variant.total >= 2)
  assert.deepEqual(current.results, approved.results)
  await call(check, decision(current, 'rollback'))
  assert.equal((await trial(check, approved.id)).state, 'rolled_back')
  const d = await ask('Define ' + name, reader)
  assert.equal(d.terms!.optimized, undefined)
  assert.ok(!d.terms!.match!.ids.includes(target))
}
const shared = ['ledger release', '清账核对']
test('Lookups trigger private suggestions and company counts without exporting questions', async () => {
  const u = who('owner', 'private')
  assert.ok((await ask('Define carrier trace', u)).terms!.prompt?.includes('unknown'))
  assert.ok((await ask('Define carrier trace', u)).terms!.prompt?.includes('repeat'))
  await ask('解释退回包裹', u)
  const personal = await tuning(u)
  assert.equal(personal.ideas.find((i) => i.phrase === 'carrier trace')?.target, 'type:ReturnParcel')
  assert.equal((await tuning()).counts.repeat, 1)
  assert.doesNotMatch(JSON.stringify(await tuning()), /carrier trace/)
  assert.equal((await tuning(factory)).counts.unknown, 0)
  await assert.rejects(tuning(op), { status: 403 })
  await assert.rejects(tuning(who('owner', 'limited', space, { scope: 'orders', orders: [] })), { status: 403 })
  await call(u, { action: 'forget' })
  assert.equal((await tuning()).counts.repeat, 0)
})
test('Haohu • returns and cost allocation, independent review and rollback', async () => {
  await exercise(owner, 'type:ReturnParcel', ['inbound freight', '逆向运抵'])
  await exercise(owner, 'type:Allocation', ['expense apportionment', '销项摊派'])
})
test('Haohu • missed article, same expression resolves differently at Changqing and in a new workspace', async () => {
  const article = randomUUID()
  const signal = (await state()).memory!.candidates.find((c) => c.source === 'manual')!
  await call(owner, {
    action: 'submitKnowledge',
    id: article,
    key: signal.key,
    category: signal.category,
    title: '到账核验',
    guidance: '确认支付渠道的退款回执后方可结案。',
    evidence: '退款规范第四条',
    audience: ['owner', 'reviewer', 'operator'],
    days: 30,
  })
  await call(reviewer, {
    action: 'reviewKnowledge',
    step: 'approve',
    revision: 1,
    id: article,
    note: '依据完整',
  })
  await ask('Find shared knowledge for ledger release')
  await label(owner, 'type:Receipt', [article])
  assert.ok((await tuning()).counts.miss)
  const sale = await exercise(owner, 'type:Receipt', shared, [article], true)
  assert.equal((await tuning(factory)).trials.length, 0)
  assert.equal((await tuning(fresh)).trials.length, 0)
  assert.deepEqual((await ask('Define ledger release', fresh)).terms?.assets, [])
  const batch = await scan(fresh, [
    file(
      'policy.csv',
      '中文名称,英文名称,别名,中文定义,英文定义\n停线复核,Restart check,Restart clearance,复产前核对故障是否排除。,Verification before restarting the line.',
    ),
  ])
  const c = await prepare(fresh, batch.items[0])
  await approve(fresh, c)
  const plant = await exercise(factory, 'type:Device', shared, [], true)
  const empty = await exercise(fresh, c.target, shared, [], true)
  for (const [u, hit] of [
    [owner, 'type:Receipt'],
    [factory, 'type:Device'],
    [fresh, c.target],
  ] as const) {
    for (const q of ['解释清账核对', 'Define ledger release'])
      assert.deepEqual((await ask(q, u)).terms?.match?.ids, [hit])
    if (u !== owner) assert.ok(!JSON.stringify(await tuning(u)).includes(article))
  }
  assert.equal((await db`select model_rev from spaces where id=${blank}`)[0].model_rev, 0)
  for (const [u, t] of [
    [owner, sale],
    [factory, plant],
    [fresh, empty],
  ] as const)
    await undo(who('reviewer', 'auditor', u.spaces[0].id), u, t, shared[0], t.plan.target)
})

test('A wrong match requires a correction. Harm blocks promotion and the reviewer can stop a running trial', async () => {
  const a = who('owner', 'planner', other),
    check = who('reviewer', 'auditor', other)
  assert.deepEqual((await ask('Define machine bay', a)).terms!.match!.ids, ['type:Device'])
  await label(a, 'type:Room')
  const view = await tuning(a)
  assert.equal(view.counts.wrong, 1)
  assert.equal(view.ideas[0].target, 'type:Room')
  await assert.rejects(
    call(a, {
      action: 'previewOptimization',
      keys: [view.ideas[0].key],
      minimum: 5,
      percent: 50,
      target: 'type:Device',
    }),
  )
  const pending = await proposal(a, 'type:Room', ['machine bay', '设备区'])
  await call(check, decision(pending, 'start'))
  const u = who('owner', 'qa', other)
  await ask('Define machine bay', u)
  await label(u, 'type:Device')
  const trialNow = await trial(check, pending.id)
  assert.equal(trialNow.results.losses, 1)
  assert.equal(trialNow.results.recommendation, 'rollback')
  await assert.rejects(call(check, decision(trialNow, 'promote')))
  await call(check, decision(trialNow, 'rollback'))
  assert.deepEqual((await ask('Define machine bay', u)).terms!.match!.ids, ['type:Device'])
})
test('Offline model ranks visible names only, with explicit abstention when unavailable', async () => {
  const planner = who('owner', 'advisor', other)
  await ask('Define industrial machinery', planner)
  const view = await learn(planner)
  assert.equal(view.tuning!.ideas[0].target, undefined)
  const suggestion = (await call(planner, { action: 'suggestOptimization' })).terms!.learning!.tuning!
  if (!view.modelAvailable) assert.equal(suggestion.model, 'unavailable')
  else {
    assert.equal(suggestion.model, 'used')
    assert.equal(suggestion.ideas[0].target, 'type:Device')
    assert.equal(suggestion.ideas[0].why, 'model')
  }
  await assert.rejects(call(who('reviewer', 'reviewer', other), { action: 'suggestOptimization' }), {
    status: 403,
  })
  assert.deepEqual((await ask('Define industrial machinery', planner)).terms!.match!.ids, [])
})

test('Operator labels stay private until a short phrase is offered. Forgetting it invalidates replay', async () => {
  const contributor = who('operator', 'field', other)
  const q = 'Define lathe bank'
  const row = (await ask(q, contributor)).terms!.feedback!
  assert.equal(row.shareable, 'lathe bank')
  const cmd = {
    action: 'rateLookup',
    id: row.sample.id,
    expected: ['type:Device'],
    relevant: [],
    contribute: false,
  }
  await call(contributor, cmd)
  assert.ok(!(await tuning(factory)).ideas.some((i) => i.phrase === 'lathe bank'))
  await assert.rejects(call(op, { ...cmd, contribute: true }), { status: 404 })
  await assert.rejects(call(contributor, { ...cmd, expected: ['type:ReturnParcel'] }), { status: 403 })
  await call(contributor, { ...cmd, contribute: true })
  const fromTeam = (await tuning(factory)).ideas.find((i) => i.phrase === 'lathe bank')!
  assert.ok(fromTeam.shared)
  assert.equal(fromTeam.target, 'type:Device')
  assert.doesNotMatch(JSON.stringify(await tuning(owner)), /lathe bank/)
  assert.doesNotMatch(JSON.stringify(await tuning(factory)), /Define lathe bank/)
  const input = { keys: [fromTeam.key], target: fromTeam.target, percent: 25, minimum: 3 }
  const report = (await call(factory, { ...input, action: 'previewOptimization' })).terms!.learning!.tuning!
    .preview!.replay
  assert.equal(report.contributed, 1)
  await call(contributor, { action: 'forget' })
  await assert.rejects(
    call(factory, { ...input, action: 'submitOptimization', impact: report.digest, id: randomUUID() }),
  )
  const reader = who('operator', 'reader-only', other, { tools: ['records'] })
  const personal = (await ask(q, reader)).terms!.feedback!
  assert.equal(personal.shareable, undefined)
  await assert.rejects(call(reader, { ...cmd, id: personal.sample.id, contribute: true }), { status: 403 })
})
test('A running experiment stops routing after glossary changes and remains reversible', async () => {
  const admin = who('owner', 'new-plan', other),
    checker = who('reviewer', 'new-auditor', other)
  const pending = await proposal(admin, 'type:Device', ['assembly apparatus', '装配机具'])
  await call(checker, decision(pending, 'start'))
  const employee = who('operator', 'line', other)
  const first = await ask('Define assembly apparatus', employee)
  const answer = await call(employee, {
    action: 'rateLookup',
    id: first.terms!.feedback!.sample.id,
    expected: ['type:Device'],
    relevant: [],
    contribute: false,
  })
  assert.equal(answer.terms!.feedback!.sample.expected?.[0], 'type:Device')
  assert.equal((await trial(checker, pending.id)).results.scored, 1)
  const draft = await scan(admin, [file('terms.txt', '设备又称数控机具。')])
  await approve(admin, await prepare(admin, draft.items[0], 'type:Device'))
  const stopped = await trial(checker, pending.id)
  assert.equal(stopped.stale, true)
  for (const u of [employee, admin, checker])
    assert.deepEqual((await ask('Define assembly apparatus', u)).terms!.match!.ids, [])
  await call(checker, decision(stopped, 'rollback'))
})

test('Missing evidence blocks promotion, and a pending proposal can be withdrawn or returned only once', async () => {
  const a = who('owner', 'experiment-owner', space),
    r = who('reviewer', 'experiment-reviewer', space)
  const target = 'type:ReturnParcel'
  for (const step of ['withdraw', 'return'] as const) {
    const pending = await proposal(a, target, ['inbound consignment', '售后逆运'])
    const request = decision(pending, step)
    const reviewer = step === 'withdraw' ? a : r
    await call(reviewer, request)
    await call(reviewer, request)
    await assert.rejects(call(r, decision(pending, 'start')))
    const ended = await trial(r, pending.id)
    assert.equal(ended.state, step === 'withdraw' ? 'withdrawn' : 'returned')
    assert.equal(ended.decisions.length, 1)
  }
  const gate = await proposal(a, target, ['reverse carrier', '逆向配送'])
  await call(r, decision(gate, 'start'))
  for (const member of [a, r]) {
    await ask('Define reverse carrier', member)
    await label(member, target)
  }
  const partial = await trial(r, gate.id)
  assert.equal(partial.results.covered, 1)
  assert.equal(partial.results.wins, 2)
  assert.equal(partial.results.recommendation, 'observe')
  await assert.rejects(call(r, decision(partial, 'promote')))
  await call(r, decision(partial, 'rollback'))
})

test('Glossary, record and knowledge lookups extract the same subject and keep identifier lookups untouched', () => {
  for (const prefix of [
    'Define industrial machinery',
    'Show industrial machinery records',
    'Show records for industrial machinery',
    'Find shared knowledge for industrial machinery',
  ])
    assert.equal(topic(prefix), 'industrial machinery')
  for (const q of [
    '查询工业机具记录',
    '查询工业机具的记录',
    '查记录 工业机具',
    '解释工业机具',
    '工业机具的定义',
    '查询共享知识工业机具',
  ])
    assert.equal(topic(q), '工业机具')
  for (const q of [
    'Show record A100',
    'Define type:Device',
    '修改工业机具',
    'Company knowledge',
    '企业知识',
    'Show all records',
  ])
    assert.equal(topic(q), undefined)
})

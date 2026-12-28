import { businessRisk, compareOutcome, type Effect } from '../examples/semantic-operations.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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
  decision,
  trial,
} from './semantic-fixture.ts'
import { inspectSemantics } from '../src/semantic-worker.ts'
import { confidence } from '../src/semantic-experiment.ts'
import { pinKnowledge } from '../src/knowledge-runs.ts'
import type { Access } from '../src/access.ts'
import { scenarios } from '../solutions/haohu/index.ts'

const local = (u: Access): Access => ({ ...u, view: { ...u.view, mode: 'demo' } })
const retail = local(owner),
  plant = local(factory),
  empty = local(fresh)
const run = (u: Access) => inspectSemantics(db, async () => u, u.spaces[0].id)
async function control(u: Access, step = 'enable', personal = true) {
  const revision = (await tuning(u)).operations!.patrol.revision
  const cmd = { action: 'semanticPatrol', step, personal, request: randomUUID(), revision, hours: 6 }
  await call(u, cmd)
  await call(u, cmd)
}
async function observe(u: Access, phrases: string[], target: string) {
  for (const [i, n] of phrases.entries()) {
    const q = i ? '解释' + n : 'Define ' + n
    await ask(q, u)
    await label(u, target)
  }
}
const cases = [
  ['ReturnParcel', 'D1011-L1', 'inbound freight', '逆向运抵'],
  ['Receipt', 'D1010-L1', 'ledger release', '清账核对'],
  ['Allocation', 'D1012-L1', 'expense apportionment', '销项摊派'],
] as const
async function object(s: string, kind: string, code: string) {
  const [o] =
    await db`insert into objects(space,kind,namespace,code,title,rev)values(${s},${kind},'ops',${code},${code},1) returning id`
  return o.id as string
}
async function receipt(u: Access, scenario: string, entry: string, signed = true) {
  return db.begin(async (tx) => {
    const id = randomUUID()
    await tx`insert into runs(space,id,scenario,actor,company,version,request_key,entry,state)values(
    ${space},${id},${scenario},${u.actor.id},${randomUUID()},'fixture',${randomUUID()},${entry},'running')`
    await pinKnowledge(tx, space, u, { id, scenario, entry })
    await tx`update runs set state='accepted',case_id=${randomUUID()},summary=${tx.json({ contribution: 12500 })},
    handoff=${tx.json({ decision: signed ? 'accept' : 'return', lastState: 'done' })},changed_at=created_at+interval '9 minutes' where space=${space} and id=${id}`
    return id
  })
}
test('An opted-in worker queues three separate bilingual trials, with independent decisions, signed results and single-use attribution', async () => {
  const ids: Record<string, string> = {}
  for (const [kind, code, en, zh] of cases) {
    ids[kind] = await object(space, kind, code)
    const item = scenarios().find((s) => s.line === code)!
    await db`insert into scenarios(space,code,label,object_ids) values(${space},${code},${item.label},${db.json({ [kind]: ids[kind] })})`
    await observe(retail, [en, zh], 'type:' + kind)
  }
  const overlap = 'D1013-L1'
  await db`insert into scenarios(space,code,label,object_ids) values(${space},${overlap},'Combined',${db.json(ids)})`
  assert.equal(
    (await ask('Semantic operations', retail)).terms!.learning!.tuning!.operations!.quality.zh.total,
    3,
  )
  await assert.rejects(control(owner), { status: 403 })
  await assert.rejects(control(local(reviewer)), { status: 403 })
  await assert.rejects(tuning(op), { status: 403 })
  await control(retail)
  const claims = await Promise.all([run(retail), run(retail)])
  assert.equal(claims.filter(Boolean).length, 1)
  const view = await tuning(retail)
  assert.equal(view.operations!.checks[0]?.proposed, 3, JSON.stringify(view.operations))
  assert.equal(view.operations!.quality.en.total, 3)
  assert.equal(view.trials.length, 3)
  assert.ok(
    view.trials.every((t) => t.state === 'pending' && t.origin === 'signals' && t.plan.phrases.length === 2),
  )
  assert.equal((await tuning(plant)).trials.length, 0)
  assert.equal((await tuning(empty)).operations!.checks.length, 0)
  await assert.rejects(call(who('reviewer', 'other', other), decision(view.trials[0], 'start')), {
    status: 404,
  })
  for (const [kind, scenario, en, zh] of cases) {
    const target = 'type:' + kind
    const id = view.trials.find((t) => t.plan.target === target)!.id
    const pending = await trial(reviewer, id)
    assert.deepEqual(pending.footprint, [scenario, overlap])
    await assert.rejects(call(who('reviewer', 'owner'), decision(pending, 'start')), { status: 403 })
    await call(reviewer, decision(pending, 'start'))
    const sibling = (await tuning(reviewer)).trials.find((t) => t.state === 'pending')
    if (sibling) {
      assert.ok(sibling.waiting)
      await assert.rejects(call(reviewer, decision(sibling, 'start')))
    }
    for (let i = 0; i < 10; i++) {
      const u = who('operator', 'staff' + i)
      const enResult = await ask('Define ' + en, u)
      const zhResult = await ask('解释' + zh, u, 'zh')
      assert.deepEqual(zhResult.terms!.match, enResult.terms!.match)
      await call(u, {
        action: 'rateLookup',
        id: zhResult.terms!.feedback!.sample.id,
        expected: [target],
        relevant: [],
        contribute: false,
      })
      const again = await ask('Define ' + en, u)
      await call(u, {
        action: 'rateLookup',
        id: again.terms!.feedback!.sample.id,
        expected: [target],
        relevant: [],
        contribute: false,
      })
      const track = again.terms!.tracking!
      assert.deepEqual(track.cases, [scenario, overlap])
      const cmd = { action: 'trackSemantic', id: track.id, kind: 'run', scenario }
      if (i === 0) {
        await assert.rejects(call(u, { ...cmd, scenario: 'foreign' }), { status: 403 })
        await assert.rejects(call(who('operator', 'another'), cmd))
      }
      await call(u, cmd)
      await receipt(u, scenario, i % 2 ? 'agent' : 'native')
      if (i === 0) await receipt(u, scenario, 'agent')
    }
    const active = await trial(reviewer, id)
    const ci = active.results.confidence!
    assert.deepEqual([ci.control, ci.variant, ci.verdict], [5, 5, 'better'])
    assert.ok(ci.interval![0] > 0)
    assert.equal(active.results.scored, 20)
    assert.equal(
      active.effects.reduce((n, e) => n + e.total, 0),
      10,
    )
    assert.equal(
      active.effects.reduce((n, e) => n + e.closed, 0),
      10,
    )
    assert.equal(
      active.effects.reduce((n, e) => n + e.contribution, 0),
      125000,
    )
    assert.equal(
      active.effects.reduce((n, e) => n + e.elapsedMs, 0),
      5400000,
    )
    assert.ok(active.effects.every((e) => e.synthetic))
    assert.deepEqual(new Set(active.effects.map((x) => x.entry)), new Set(['native', 'agent']))
    await call(reviewer, decision(active, 'promote'))
    const beforeLink = await trial(reviewer, id)
    const after = await ask('Define ' + en, op)
    await call(op, { action: 'trackSemantic', id: after.terms!.tracking!.id, kind: 'run', scenario: overlap })
    await receipt(op, overlap, 'agent', false)
    await assert.rejects(call(reviewer, decision(beforeLink, 'rollback')))
    const rollout = await trial(reviewer, id)
    const later = rollout.effects.find((e) => e.group === 'rollout')!
    assert.deepEqual([later.total, later.closed, later.amountCount, later.failed], [1, 0, 0, 1])
    assert.ok(!('business' in rollout.results))
    assert.ok(businessRisk(rollout.effects))
    assert.equal(compareOutcome(later, rollout.effects), undefined)
    await call(reviewer, decision(rollout, 'rollback'))
    assert.ok(!(await ask('解释' + zh, op)).terms!.optimized)
    console.log(
      kind,
      '95% interval',
      ci.interval!.map((n) => n.toFixed(2)),
      'signed samples',
      10,
    )
  }
  await control(retail, 'inspect')
  await run(retail)
  const audit = (await tuning(retail)).operations!.checks[0]
  assert.equal(audit.closed, 30)
  assert.equal(audit.linked, 33)
  assert.equal(audit.records, 0)
  await control(retail, 'pause')
  assert.equal(await run(retail), false)
})
test('Observed deltas keep entry, scenario and data source separate and skip missing denominators', () => {
  const base: Effect = {
    kind: 'run',
    scenario: 'A',
    entry: 'agent',
    synthetic: true,
    group: 'control',
    total: 4,
    closed: 4,
    rework: 1,
    failed: 0,
    elapsedMs: 240000,
    contribution: 12000,
    amountCount: 3,
  }
  const candidate: Effect = {
    ...base,
    group: 'variant',
    total: 5,
    elapsedMs: 180000,
    rework: 0,
    contribution: 22000,
    amountCount: 4,
  }
  const other: Effect[] = [
    { ...base, scenario: 'B' },
    { ...base, entry: 'native' },
    { ...base, synthetic: false },
  ]
  assert.equal(compareOutcome(candidate, other), undefined)
  const diff = compareOutcome(candidate, [...other, base])!
  assert.equal(Math.round(diff.closed), -20)
  assert.deepEqual([diff.rework, diff.seconds, diff.amount], [-25, -15, 15])
  assert.equal(compareOutcome({ ...candidate, amountCount: 0 }, [base])!.amount, undefined)
  assert.equal(businessRisk([base, candidate]), true)
  assert.equal(businessRisk([base, { ...candidate, total: 4 }]), false)
})
test('Confidence counts independent members, includes misses and flags uncertain or negative effects', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    member: 'p' + i,
    arm: i < 10 ? ('control' as const) : ('variant' as const),
    expected: ['x'],
    predicted: ['x'],
    ambiguous: false,
  }))
  assert.equal(confidence([...rows, ...rows]).variant, 10)
  assert.equal(confidence(rows).verdict, 'uncertain')
  assert.equal(confidence(rows.slice(0, 10)).verdict, 'insufficient')
  assert.equal(confidence(rows.map((r, i) => ({ ...r, predicted: i >= 10 ? [] : ['x'] }))).verdict, 'worse')
})

test('Changqing uses the same words for a different asset. A tracked relationship is counted only after independent publication', async () => {
  const employee = who('operator', 'foreman', other)
  const admin = who('owner', 'manager', other)
  const auditor = who('reviewer', 'reviewer', other)
  const fromId = await object(other, 'Device', 'D1'),
    toId = await object(other, 'Room', 'W1')
  for (const q of ['Define ledger release', '解释清账核对']) {
    const result = await ask(q, employee)
    await call(employee, {
      action: 'rateLookup',
      id: result.terms!.feedback!.sample.id,
      expected: ['type:Device'],
      relevant: [],
      contribute: true,
    })
  }
  await control(plant, 'enable', false)
  await run(plant)
  const initial = (await tuning(plant)).trials[0]
  assert.equal(initial.plan.target, 'type:Device')
  assert.equal(initial.replay.contributed, 2)
  await call(auditor, decision(initial, 'start'))
  const first = await ask('Define ledger release', employee)
  const next = await ask('解释清账核对', employee, 'zh')
  assert.deepEqual(next.terms!.match, first.terms!.match)
  assert.equal(next.terms!.tracking!.link, true)
  assert.deepEqual(next.terms!.tracking!.cases, [])
  await call(employee, { action: 'trackSemantic', id: next.terms!.tracking!.id, kind: 'link' })
  const draft = { fromId, toId, relation: 'in_room', basis: 'Maintenance registry line 12' }
  const preview = await call(employee, { action: 'preview', draft })
  const id = randomUUID()
  await call(employee, { action: 'propose', draft, stamp: preview.preview!.stamp, id })
  const pending = await trial(auditor, initial.id)
  assert.equal(pending.effects[0].closed, 0)
  for (const [step, actor] of [
    ['prepare', admin],
    ['approve', auditor],
    ['publish', admin],
  ] as const) {
    const r = (await state(actor)).requests.find((item) => item.id === id)!
    await call(actor, {
      action: 'move',
      id,
      check: r.check,
      revision: r.revision,
      step,
      note: 'Verified against original records',
    })
  }
  const done = await trial(auditor, initial.id)
  assert.equal(done.effects.length, 1)
  assert.deepEqual(
    [done.effects[0].scenario, done.effects[0].closed, done.effects[0].amountCount],
    ['in_room', 1, 0],
  )
  assert.equal(
    (
      await db`select count(*)::int as n from links where space=${other} and from_id=${fromId} and to_id=${toId}`
    )[0].n,
    1,
  )
  await assert.rejects(call(auditor, decision(pending, 'rollback')))
  await call(auditor, decision(done, 'rollback'))
  await control(plant, 'inspect', false)
  await run(plant)
  assert.equal((await tuning(plant)).trials.length, 1)
  assert.equal((await tuning(plant)).operations!.checks[0].closed, 1)
  assert.doesNotMatch(JSON.stringify(await tuning(plant)), /D1011-L1|D1012-L1|D1010-L1|D1013-L1/)
  await control(plant, 'pause')
})
test('The background model rechecks its lease and authorization before queuing any change', async () => {
  const u = local(who('owner', 'machine-admin', other))
  await ask('Define industrial machinery', u)
  await ask('Define industrial machinery', u)
  await control(u)
  await inspectSemantics(
    db,
    async () => u,
    other,
    async () => {
      await control(u, 'pause')
      return new Map()
    },
  )
  assert.equal((await tuning(u)).operations!.patrol.stage, 'paused')
  assert.equal((await tuning(u)).trials.filter((t) => t.state === 'pending').length, 0)
  await control(u)
  await run(u)
  const view = await tuning(u)
  if ((await call(u, { action: 'learning' })).terms!.learning!.modelAvailable) {
    assert.equal(view.operations!.checks[0].model, 'used')
    const suggested = view.trials.find((t) => t.origin === 'model')!
    assert.equal(suggested.state, 'pending')
    assert.equal(suggested.plan.target, 'type:Device')
  }
  await control(u, 'inspect')
  await inspectSemantics(db, async () => ({ ...u, view: { ...u.view, version: 2 } }), other)
  assert.equal((await tuning(u)).operations!.patrol.stage, 'blocked')
})
test('Blank workspace starts at zero, can patrol a reviewed standalone term and never imports another company’s decisions', async () => {
  const r = who('reviewer', 'blank-checker', blank)
  await control(empty)
  await run(empty)
  const base = await tuning(empty)
  assert.equal(base.operations!.quality.total.total, 0)
  assert.deepEqual(base.trials, [])
  const batch = await scan(empty, [
    file(
      'terms.csv',
      '中文名称,英文名称,别名,中文定义,英文定义\n停线复核,Restart check,Restart clearance,复产前核对故障是否排除。,Verification before restarting the line.',
    ),
  ])
  const c = await prepare(empty, batch.items[0])
  await approve(empty, c)
  await observe(empty, ['ledger release', '清账核对'], c.target)
  await control(empty, 'inspect')
  await run(empty)
  const view = await tuning(empty)
  assert.equal(view.trials[0].plan.target, c.target)
  assert.deepEqual(view.trials[0].footprint, [])
  assert.deepEqual(view.trials[0].effects, [])
  await call(r, decision(view.trials[0], 'start'))
  const hits = []
  for (const name of ['alpha', 'beta']) {
    const u = who('operator', name, blank)
    const en = await ask('Define ledger release', u)
    const zh = await ask('解释清账核对', u, 'zh')
    assert.deepEqual(en.terms!.match, zh.terms!.match)
    hits.push(en.terms!.match!.ids.includes(c.target))
    assert.equal(en.terms!.tracking, undefined)
  }
  assert.deepEqual(hits.sort(), [false, true])
  assert.equal((await db`select model_rev from spaces where id=${blank}`)[0].model_rev, 0)
  assert.doesNotMatch(JSON.stringify(await tuning(empty)), /D101[0-3]|in_room|type:Device/)
  await call(r, decision(await trial(r, view.trials[0].id), 'rollback'))
  await control(empty, 'pause')
})

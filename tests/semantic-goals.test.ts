import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  ask,
  who,
  db,
  call,
  owner,
  reviewer,
  space,
  other,
  blank,
  tuning,
  decision,
  trial,
  scan,
  file,
  prepare,
  approve,
} from './semantic-fixture.ts'
import { local, retail, plant, empty, run, control, observe, cases, object, receipt } from './semantic-cases.ts'
import { empty as counts } from '../src/term-impact.ts'
import type { Effect } from '../examples/semantic-operations.ts'
import type { Spec } from '../examples/semantic-goals.ts'
import { parseTargets, readings } from '../src/semantic-targets.ts'
import { goalQuestion } from '../examples/objectives.ts'
import type { SemanticGoal, GoalStep } from '../examples/semantic-goals.ts'
import type { Access } from '../src/access.ts'
import { scenarios } from '../solutions/haohu/index.ts'
import { inspectSemantics } from '../src/semantic-worker.ts'

const zh = '语义目标：30 天内识别准确率达到 95%，识别覆盖率至少 90%，每案经营贡献至少 120 元，每周复盘。'
const en =
  'Semantic goals: within 30 days raise recognition accuracy to 95%, coverage to 90%, contribution per case to CNY 120, weekly reports'
const describe = async (u: Access, description: string) =>
  (await ask(description, u, /语义/.test(description) ? 'zh' : 'en')).terms!.learning!.tuning!.operations!
    .goals!
const board = async (u: Access) => (await tuning(u)).operations!.goals!
const current = async (u: Access) => (await board(u)).current!
const act = async (u: Access, command: object) =>
  (await call(u, { action: 'semanticGoal', command })).terms!.learning!.tuning!.operations!.goals!
async function submit(u: Access, description: string) {
  const { draft, clarify } = await describe(u, description)
  assert.ok(draft, clarify)
  const cmd = { step: 'submit', description, check: draft.check, id: randomUUID(), request: randomUUID() }
  const pending = (await act(u, cmd)).current!
  assert.equal(pending.stage, 'pending')
  assert.equal((await act(u, cmd)).current!.id, pending.id)
  await assert.rejects(act(u, { ...cmd, id: randomUUID() }))
  return pending
}
function step(g: SemanticGoal, step: GoalStep) {
  return {
    step,
    request: randomUUID(),
    id: g.id,
    revision: g.revision,
    check: g.check,
    ...(step === 'report' ? {} : { note: 'Independent review of scope and measurement' }),
  }
}
async function share(u: Access, text: string, target: string) {
  const result = await ask(text, u)
  await call(u, {
    action: 'rateLookup',
    id: result.terms!.feedback!.sample.id,
    expected: [target],
    relevant: [],
    contribute: true,
  })
}
test('English and Chinese thresholds, directional units, recaps and clarifications', () => {
  assert.deepEqual(parseTargets(zh), parseTargets(en))
  assert.equal(goalQuestion(zh), false)
  assert.deepEqual(
    parseTargets('识别准确率保持在 95%，每 1 小时巡检，每周复盘'),
    parseTargets('Recognition accuracy to 95%, check every 1 hour. Report weekly.'),
  )
  assert.equal(parseTargets('每天巡检，知识召回率 92%，每周复盘').requested, 24)
  assert.throws(() => parseTargets('每 2 小时巡检，识别准确率达到90%'))
  assert.equal(goalQuestion('每案经营贡献达到 80 元'), true)
  assert.deepEqual(
    parseTargets('语义目标：平均处理时长缩短至 2 小时，返工率不超过 10%，每 3 天复盘').changes.map(
      (c) => c.value,
    ),
    [120, 10],
  )
  assert.deepEqual(
    parseTargets('语义目标：识别准确率提升 5 个百分点，知识召回率提高 20%').changes.map((c) => c.offset),
    ['points', 'relative'],
  )
  for (const s of [
    '识别准确率提升至 101%',
    '知识召回率 80',
    '准确率降至 20%',
    '准确率 95% 和 96%',
    '返工率提高至 50%',
    '识别准确率达到 90%，识别准确率达到 80%',
    'semantic goal: accuracy to 90% within 500 days',
  ])
    assert.throws(() => parseTargets(s))
})

test('Rates use their own denominators, times use minutes and missing amounts never dilute contribution', () => {
  const q = {
    total: { ...counts(), total: 10, resolved: 6, labeled: 4, correct: 3, relevant: 8, retrieved: 4 },
    zh: counts(),
    en: counts(),
    other: counts(),
    signals: { unknown: 0, wrong: 0, repeat: 0, miss: 0 },
  }
  const spec: Spec = {
    days: 10,
    reportDays: 1,
    hours: 1,
    personal: false,
    simulation: false,
    targets: [
      { metric: 'completion', value: 90 },
      { metric: 'time', value: 10 },
      { metric: 'contribution', value: 105 },
      { metric: 'rework', value: 20 },
      { metric: 'publication', value: 75 },
    ],
  }
  const actual: Effect = {
    kind: 'run',
    scenario: 'one',
    entry: 'agent',
    group: 'control',
    synthetic: false,
    total: 4,
    closed: 2,
    rework: 1,
    failed: 1,
    elapsedMs: 1440000,
    amountCount: 1,
    contribution: 9900,
  }
  const demo = { ...actual, synthetic: true, contribution: 50000 }
  const link: Effect = { ...actual, kind: 'link', entry: 'graph', closed: 3 }
  const values = (s: Spec) => readings(s, q, [actual, demo, link]).map((x) => [x.samples, x.value, x.gap])
  assert.deepEqual(values(spec), [
    [4, 50, 40],
    [2, 12, 2],
    [1, 99, 6],
    [2, 50, 30],
    [4, 75, 0],
  ])
  assert.deepEqual(values({ ...spec, simulation: true, targets: [{ metric: 'contribution', value: 105 }] }), [
    [1, 500, 0],
  ])
  assert.deepEqual(
    values({
      ...spec,
      targets: [
        { metric: 'coverage', value: 85 },
        { metric: 'accuracy', value: 90 },
        { metric: 'recall', value: 60 },
      ],
    }),
    [
      [10, 60, 25],
      [4, 75, 15],
      [8, 50, 10],
    ],
  )
})

test('Haohu approval gates a three-trial plan and tracks signed outcomes separately across both entries', async () => {
  for (const [kind, code, a, b] of cases) {
    const obj = await object(space, kind, code)
    const title = scenarios().find((s) => s.line === code)!.label
    await db`insert into scenarios(space,code,label,object_ids)values(${space},${code},${title},${db.json({ [kind]: obj })})`
    const employee = who('operator', 'staff-' + kind)
    await share(employee, 'Define ' + a, 'type:' + kind)
    await share(employee, '解释' + b, 'type:' + kind)
  }
  const first = await describe(retail, zh),
    second = await describe(retail, en)
  assert.ok(first.draft, first.clarify)
  assert.deepEqual(first.draft, second.draft)
  assert.deepEqual(
    first.draft.baseline.map((r) => r.samples),
    [6, 6, 0],
  )
  assert.equal((await describe(retail, '语义目标：识别准确率提升 5 个百分点')).draft!.spec.targets[0].value, 5)
  const description = zh + ' 使用演练数据'
  await assert.rejects(submitCloud(owner, description), { status: 403 })
  const pending = await submit(retail, description)
  const approveCmd = step(pending, 'approve')
  await assert.rejects(act(who('reviewer', 'owner'), approveCmd), { status: 403 })
  await assert.rejects(act(who('operator', 'staff'), approveCmd), { status: 403 })
  await assert.rejects(act(who('reviewer', 'r', other), approveCmd), { status: 404 })
  assert.equal((await board(plant)).current, undefined)
  assert.equal((await tuning(retail)).operations!.patrol.stage, 'off')
  await act(reviewer, approveCmd)
  await act(reviewer, approveCmd)
  assert.equal((await current(retail)).stage, 'active')
  assert.equal((await Promise.all([run(retail), run(retail)])).filter(Boolean).length, 1)
  const g = await current(retail)
  assert.equal(g.latest?.report, 'opening', JSON.stringify((await tuning(retail)).operations!.patrol))
  assert.equal(g.latest.plans.length, 3)
  console.log('Goal planner', g.latest.planner)
  if ((await call(retail, { action: 'learning' })).terms!.learning!.modelAvailable)
    assert.equal(g.latest.planner, 'model')
  assert.deepEqual(g.latest.focus, ['accuracy', 'coverage'])
  assert.ok(g.latest.readings.every((r) => r.value === null))
  const trials = (await tuning(reviewer)).trials
  assert.equal(trials.length, 3)
  for (const [kind, code, a, b] of cases) {
    const t = trials.find((t) => t.plan.target === 'type:' + kind)!
    assert.equal(t.goalId, g.id)
    assert.equal(t.state, 'pending')
    assert.deepEqual(t.goalMetrics, ['accuracy', 'coverage'])
    await call(reviewer, decision(t, 'start'))
    for (let i = 0; i < 2; i++) {
      const worker = who('operator', kind + i)
      const left = await ask('Define ' + a, worker)
      const right = await ask('解释' + b, worker, 'zh')
      assert.deepEqual(left.terms!.match, right.terms!.match)
      await call(worker, {
        action: 'rateLookup',
        id: right.terms!.feedback!.sample.id,
        expected: ['type:' + kind],
        relevant: [],
        contribute: false,
      })
      await call(worker, {
        action: 'trackSemantic',
        kind: 'run',
        id: right.terms!.tracking!.id,
        scenario: code,
      })
      await receipt(worker, code, i ? 'agent' : 'native')
    }
    const running = await trial(reviewer, t.id)
    await assert.rejects(call(reviewer, decision(running, 'promote')))
    await call(reviewer, decision(running, 'rollback'))
  }
  await act(retail, step(g, 'report'))
  await run(retail)
  const report = await current(reviewer)
  assert.equal(report.latest!.report, 'requested')
  assert.equal(report.due, g.due)
  assert.deepEqual(
    report.latest!.readings.map((r) => [r.samples, r.value, r.gap]),
    [
      [6, 50, 45],
      [12, 50, 40],
      [6, 125, 0],
    ],
  )
  assert.equal(report.reports.length, 2)
  assert.equal(report.latest!.plans.length, 0)
  assert.equal((await tuning(reviewer)).trials.length, 3)
  await assert.rejects(act(reviewer, step(g, 'stop')))
  await db`update semantic_goals set next_report=now()-interval '1 hour' where space=${space}`
  await control(retail, 'inspect', false)
  await run(retail)
  assert.equal((await current(retail)).latest!.report, 'scheduled')
  await control(retail, 'inspect', false)
  await run(retail)
  assert.equal((await current(retail)).reports.length, 3)
  await db`update semantic_goals set deadline=now()-interval '1 millisecond' where space=${space}`
  await control(retail, 'inspect', false)
  await run(retail)
  const history = await board(retail)
  assert.equal(history.current, undefined)
  assert.equal(history.archive[0].stage, 'finished')
  assert.equal(history.archive[0].reports[0].report, 'final')
  assert.equal((await tuning(retail)).operations!.patrol.stage, 'paused')
  const live = await describe(retail, zh)
  assert.equal(live.draft!.baseline[2].samples, 0)
  console.log('Haohu · three approved trials, six synthetic signed cases, contribution 125 CNY per case')
})
async function submitCloud(u: Access, text: string) {
  const { draft } = await describe(u, text)
  return act(u, {
    step: 'submit',
    description: text,
    check: draft!.check,
    id: randomUUID(),
    request: randomUUID(),
  })
}

test('Changqing reuses its existing schedule and stops only the goal. Old goal proposals cannot start.', async () => {
  const r = who('reviewer', 'audit', other)
  await observe(plant, ['ledger release', '清账核对'], 'type:Device')
  await control(plant)
  assert.ok((await describe(plant, en + ', check daily')).clarify)
  const draft = await submit(plant, en)
  assert.equal(draft.spec.personal, true)
  await act(r, step(draft, 'approve'))
  await run(plant)
  const proposed = (await tuning(r)).trials[0]
  assert.equal(proposed.plan.target, 'type:Device')
  assert.deepEqual(proposed.plan.phrases.sort(), ['ledger release', '清账核对'])
  assert.equal(proposed.state, 'pending')
  const g = await current(r)
  assert.equal(g.latest?.readings[2].value, null)
  assert.ok(!JSON.stringify(g).includes('D1010'))
  await act(r, step(g, 'stop'))
  await assert.rejects(call(r, decision(proposed, 'start')))
  assert.equal((await tuning(plant)).operations!.patrol.stage, 'active')
  await call(r, decision(proposed, 'return'))
  await control(plant, 'pause')
})

test('Blank company clarifies missing baselines, gains its own definition and keeps policy boundaries', async () => {
  const r = who('reviewer', 'audit', blank)
  assert.deepEqual((await board(empty)).archive, [])
  assert.ok((await describe(empty, '语义目标：识别准确率提高 5%')).clarify)
  const previous = (await describe(empty, zh)).draft!
  const batch = await scan(empty, [
    file(
      'terms.csv',
      '中文名称,英文名称,别名,中文定义,英文定义\n停线复核,Restart check,Restart clearance,复产前核对故障是否排除。,Verification before restarting the line.',
    ),
  ])
  const c = await prepare(empty, batch.items[0])
  await approve(empty, c)
  const worker = who('operator', 'operator', blank)
  await share(worker, 'Define ledger release', c.target)
  await share(worker, '解释清账核对', c.target)
  await assert.rejects(
    act(empty, {
      step: 'submit',
      description: zh,
      id: randomUUID(),
      request: randomUUID(),
      check: previous.check,
    }),
  )
  const a = await submit(empty, zh)
  await act(r, step(a, 'return'))
  const b = await submit(empty, zh)
  await act(empty, step(b, 'withdraw'))
  const pending = await submit(empty, zh + ' 每6小时巡检')
  await act(r, step(pending, 'approve'))
  await run(empty)
  const proposal = (await tuning(r)).trials[0]
  assert.equal(proposal.plan.target, c.target)
  await call(r, decision(proposal, 'start'))
  const arms = []
  for (const name of ['a', 'b']) {
    const employee = who('operator', name, blank)
    const left = await ask('Define ledger release', employee)
    const right = await ask('解释清账核对', employee, 'zh')
    assert.deepEqual(left.terms!.match, right.terms!.match)
    arms.push(left.terms!.match!.ids.includes(c.target))
  }
  assert.deepEqual(arms.sort(), [false, true])
  await call(r, decision(await trial(r, proposal.id), 'rollback'))
  await control(empty, 'pause', false)
  await assert.rejects(control(local(who('owner', 'other', blank)), 'enable', false))
  await assert.rejects(control(empty, 'enable', true))
  await control(empty, 'enable', false)
  await inspectSemantics(db, async () => ({ ...empty, view: { ...empty.view, version: 2 } }), blank)
  assert.equal((await tuning(empty)).operations!.patrol.stage, 'blocked')
  assert.equal((await current(empty)).reports.length, 1)
  assert.equal((await db`select model_rev from spaces where id=${blank}`)[0].model_rev, 0)
  await act(r, step(await current(r), 'stop'))
})

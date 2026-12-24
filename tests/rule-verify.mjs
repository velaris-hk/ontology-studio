// Read-only cross-check of rule receipts against the native plugin and Agent process journal.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { compile } from '../src/expression.ts'
const url = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT || 39850)
const root = await fetch(url + '/api/state?space=haohu')
const cookie = root.headers.get('set-cookie').split(';')[0]
const { integration: c, runs, space } = await root.json()
assert.ok(c.online)
const paired = JSON.parse(await readFile('.local/dual.json'))
const ids = new Set(),
  jobs = new Set(),
  byScenario = new Map()
const ruleState = async (rev = '') =>
  (
    await fetch(url + '/api/rules/state?space=haohu' + (rev ? '&rev=' + rev : ''), { headers: { cookie } })
  ).json()
const { active, slots } = await ruleState()
const { version } = await ruleState(active)
assert.ok(version && version.state === 'published' && version.model_rev === space.model_rev)
assert.ok(
  version.report.total === version.report.passed &&
    version.author !== version.reviewer &&
    version.reviewer !== version.publisher,
)
const expected = {
  'D1007-L2': 'O02 O08 O10 O09 R02 R10 R12',
  'D1008-L1': 'O02 O06 O08 O10 O09 R02 R10 R12',
  'D1009-L1': 'O02',
  'D1010-L1': 'O02 O08 O10 O09',
}
const checks = []
for (const ref of paired.cases) {
  const run = runs.find((r) => r.case_id === ref.caseId)
  assert.ok(run && !run.invalid && run.entry === ref.entry && run.scenario === ref.scenario)
  assert.equal(run.rule_rev, active)
  const planned = expected[ref.scenario].split(' ')
  if (run.attempt) {
    assert.equal(ref.scenario, 'D1010-L1')
    planned.push(...Array(run.attempt).fill('O09'))
    if (run.state === 'accepted') planned.push('R02', 'R10', 'R12')
  }
  const triggers = planned.flatMap((node) => [
    node,
    ...version.program
      .filter((t) => t.binding?.node === node && t.binding.entries.includes(run.entry))
      .map((t) => t.step),
  ])
  assert.deepEqual(
    run.calls.map((t) => t.rule_key),
    triggers,
  )
  for (const t of run.calls) {
    assert.equal(t.run_id, run.id)
    assert.equal(t.rule_rev, active)
    assert.equal(t.model_rev, version.model_rev)
    assert.ok(!ids.has(t.id))
    ids.add(t.id)
    const step = run.steps.find((v) => v.step === t.step && v.binding_id === t.binding_id)
    assert.ok(step && step.role === t.role && step.rev === version.model_rev)
    assert.ok(Date.parse(t.created_at) <= Date.parse(step.recorded_at))
    const rule = version.program.find((v) => v.step === t.rule_key),
      slot = slots.find((v) => v.step === t.step)
    assert.deepEqual(
      t.paths,
      compile(rule.expression, Object.keys(rule.binding?.map ?? slot.samples[0].values)).paths,
    )
    if (rule.binding) assert.deepEqual(t.field_map, rule.binding.map)
    if (run.entry === 'agent') {
      assert.equal(t.actor_ref, c.team[t.role].id)
      assert.ok(t.heartbeat_id)
      const hb = await (
        await fetch(c.origin + '/api/heartbeat-runs/' + t.heartbeat_id, { redirect: 'error' })
      ).json()
      assert.ok(
        hb.id === t.heartbeat_id &&
          hb.agentId === t.actor_ref &&
          hb.status === 'succeeded' &&
          hb.companyId === c.companyId,
      )
      jobs.add(hb.id)
    } else {
      assert.equal(t.actor_ref, 'local-board')
      assert.equal(t.heartbeat_id, null)
    }
    assert.equal(step.attempt, t.attempt)
    if (rule.binding) {
      assert.equal(t.step, rule.binding.node)
      assert.ok(rule.binding.entries.includes(run.entry))
      if (rule.binding.pass === 'resume') {
        const pass = step.action !== 'rule_need'
        assert.equal(t.result, pass)
        assert.equal(t.effect, pass ? (t.attempt ? 'resume' : 'continue') : 'need')
      }
    } else if (t.step === 'R10' || t.step === 'R12') {
      assert.equal(t.outcome, 'amount')
      assert.equal(t.result, t.step === 'R10' ? 34000 : 25000)
      assert.equal(t.result, t.step === 'R10' ? run.summary.gross : run.summary.contribution)
    } else if (run.state === 'manual' && t.step === 'O02') {
      assert.equal(t.outcome, 'manual')
      assert.equal(t.result, false)
    } else if (step.action === 'rule_need' && t.step === 'O09') {
      assert.equal(t.outcome, 'need')
      assert.equal(t.result, false)
      assert.equal(step.action, 'rule_need')
    } else {
      assert.equal(t.outcome, 'pass')
      assert.equal(t.result, true)
    }
  }
  const records = run.calls.filter((t) => t.rule_key === t.step).map((t) => [t.step, t.outcome, t.result])
  if (byScenario.has(ref.scenario)) assert.deepEqual(records, byScenario.get(ref.scenario))
  byScenario.set(ref.scenario, records)
  checks.push({
    scenario: run.scenario,
    caseId: run.case_id,
    entry: run.entry,
    state: run.state,
    ruleVersion: active,
    calls: run.calls,
  })
}
assert.equal(checks.length, 8)
assert.equal(checks.flatMap((x) => x.calls.filter((t) => t.rule_key === t.step && t.attempt === 0)).length, 40)
const report = {
  checkedAt: new Date().toISOString(),
  environment: 'Local synthetic test only',
  hostCommit: c.commit,
  workflow: c.version,
  modelRev: space.model_rev,
  rules: version.rev,
  simulation: version.report,
  review: version.review_note,
  publish: version.publish_note,
  program: version.program,
  uniqueRuleCalls: ids.size,
  agentRuleProcesses: jobs.size,
  checks,
}
await writeFile('.local/rule-acceptance.json', JSON.stringify(report, null, 2) + '\n')
console.log(
  'Verified',
  checks.length,
  'cases,',
  ids.size,
  'calls,',
  jobs.size,
  'Agent processes on rule calls, R' + active,
  'model v' + space.model_rev,
)

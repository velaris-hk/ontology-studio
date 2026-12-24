// Read only. Compare original and final snapshots to each other and the plugin's own step ledger.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
const url = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT || 39850)
const load = async (path) => JSON.parse(await readFile('.local/' + path + '.json', 'utf8'))
const before = await load('recheck-before'),
  start = await load('recheck-calls-before'),
  after = await load('dual'),
  end = await load('rule-acceptance')
const {
  runs,
  integration: c,
  space,
  objects,
  facts,
} = await (await fetch(url + '/api/state?space=haohu', { redirect: 'error' })).json()
assert.ok(c.online && c.name === '皓湖电商 · 本体隔离联调' && space.id === 'haohu')
assert.equal(start.rules, end.rules)
assert.equal(start.modelRev, end.modelRev)
assert.equal(start.workflow, c.version)
assert.deepEqual(start.program, end.program)
assert.deepEqual(
  before.cases.map((t) => t.caseId),
  after.cases.map((t) => t.caseId),
)
const receipt = objects.find((t) => t.kind === 'Receipt' && t.code === 'DEMO-R1010')
assert.equal(
  facts.find((t) => t.object_id === receipt.id && t.property === 'paidBack' && !t.superseded_by).val,
  17999,
)
const ids = new Set(start.checks.flatMap((r) => r.calls.map((t) => t.id)))
const jobs = new Set(),
  checks = []
for (const ref of before.cases) {
  const r = runs.find((t) => t.case_id === ref.caseId)
  const initial = start.checks.find((t) => t.caseId === r.case_id)
  const final = end.checks.find((t) => t.caseId === r.case_id)
  assert.ok(r && r.source_mode === 'synthetic' && !r.invalid && initial && final)
  assert.deepEqual(r.calls, final.calls)
  assert.deepEqual(
    r.calls.filter((t) => t.attempt === 0),
    initial.calls,
  )
  assert.equal(r.id, initial.calls[0].run_id)
  if (ref.scenario !== 'D1010-L1') {
    assert.deepEqual(r.calls, initial.calls)
    continue
  }
  assert.equal(r.rule_rev, end.rules)
  assert.equal(r.entry, ref.entry)
  assert.equal(ref.remoteState, 'need')
  assert.equal(ref.step, 'O09')
  assert.equal(ref.amountsInFenAndReceipts, null)
  assert.ok(r.state === 'accepted' && r.attempt === 2 && !r.resumable)
  assert.deepEqual(
    r.supplements.map((t) => [t.state, t.paid_back]),
    [
      ['rejected', 12345],
      ['approved', 17998],
      ['approved', 18000],
    ],
  )
  assert.ok(
    r.supplements.every(
      (t) =>
        t.author !== t.reviewer &&
        t.case_rev === ref.remoteRev &&
        t.payment === r.original.payment &&
        t.refund === r.original.refund,
    ),
  )
  const response = await fetch(c.origin + '/api/plugins/zhimai.plugin-org/data/flow-detail', {
    method: 'POST',
    redirect: 'error',
    headers: { origin: c.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ companyId: c.companyId, params: { caseId: r.case_id } }),
  })
  const { data: v } = await response.json()
  assert.equal(v.case.id, ref.caseId)
  assert.equal(v.case.companyId, c.companyId)
  assert.equal(v.case.definitionVersion, c.version)
  assert.equal(v.case.rev, r.external_rev)
  assert.ok(v.case.state === 'done' && v.case.delivery.decision === 'accept' && !v.case.manualTransfer)
  const remoteSteps = v.steps.map((t) => t.stepCode)
  assert.deepEqual(remoteSteps, ['N10', 'O01', 'O02', 'O08', 'O10', 'O09', 'R02', 'R10', 'R12', 'E03'])
  for (const [code, kind] of [
    ['O10', 'confirmed'],
    ['O09', 'checked'],
    ['R02', 'draft'],
    ['R10', 'checked'],
    ['R12', 'checked'],
  ]) {
    assert.equal(v.steps.filter((t) => t.stepCode === code && t.kind === kind).length, 1)
  }
  assert.equal(r.steps.filter((t) => t.action === 'deliver').length, 1)
  assert.equal(r.steps.filter((t) => t.step === 'O10').length, 1)
  assert.equal(r.steps.filter((t) => t.step === 'R02').length, 1)
  assert.deepEqual(
    r.steps.filter((t) => t.step === 'O09').map((t) => [t.attempt, t.action]),
    [
      [0, 'rule_need'],
      [1, 'rule_need'],
      [2, 'supply'],
    ],
  )
  assert.ok(r.steps.filter((t) => t.action === 'rule_need').every((t) => t.remote_rev === ref.remoteRev))
  assert.ok(r.calls.filter((t) => t.attempt === 1).every((t) => t.step === 'O09' && t.outcome === 'need'))
  const configured = r.calls.filter((t) => t.field_map && t.step === 'O09')
  assert.deepEqual(
    configured.map((t) => [t.attempt, t.result, t.effect]),
    [
      [0, false, 'need'],
      [1, false, 'need'],
      [2, true, 'resume'],
    ],
  )
  assert.equal(new Set(configured.map((t) => t.binding_id)).size, 3)
  assert.deepEqual(
    r.calls.filter((t) => t.attempt === 2).map((t) => t.step),
    ['O09', 'O09', 'R02', 'R10', 'R12'],
  )
  for (const t of r.calls.filter((t) => t.attempt)) {
    assert.ok(!ids.has(t.id))
    ids.add(t.id)
    if (r.entry === 'agent') {
      const hb = await (
        await fetch(c.origin + '/api/heartbeat-runs/' + t.heartbeat_id, { redirect: 'error' })
      ).json()
      assert.ok(
        hb.id === t.heartbeat_id &&
          hb.status === 'succeeded' &&
          hb.agentId === c.team[t.role].id &&
          hb.agentId === t.actor_ref &&
          hb.companyId === c.companyId,
      )
      jobs.add(hb.id)
    } else assert.equal(t.heartbeat_id, null)
  }
  const { paid, refund, subsidy, cost, gross, variable, contribution, unallocated } = r.summary
  assert.equal(refund, 18000)
  assert.equal(gross, paid - refund + subsidy - cost)
  assert.equal(contribution, gross - variable)
  assert.equal(contribution, 25000)
  assert.equal(unallocated, 1200)
  for (const k of ['R10', 'R12']) assert.equal(v.steps.find((t) => t.stepCode === k).handoffHash, r.summary[k])
  checks.push({
    entry: r.entry,
    caseId: r.case_id,
    runId: r.id,
    original: r.original,
    initialRev: ref.remoteRev,
    finalRev: v.case.rev,
    delivery: v.case.delivery.decision,
    supplements: r.supplements,
    remoteSteps: v.steps.map(({ stepCode, kind, handoffHash }) => ({ stepCode, kind, handoffHash })),
    localSteps: r.steps.map(({ step, action, attempt, role, remote_rev, heartbeat_id }) => ({
      step,
      action,
      attempt,
      role,
      remote_rev,
      heartbeat_id,
    })),
    routeDecisions: configured,
    summary: r.summary,
  })
}
assert.equal(checks.length, 2)
assert.deepEqual(checks[0].summary, checks[1].summary)
assert.equal(ids.size, end.uniqueRuleCalls)
const result = {
  checkedAt: new Date().toISOString(),
  scope: 'Local synthetic pilot. Automated operator and independent reviewer roles. No real payment.',
  model: space.model_rev,
  rules: end.rules,
  workflow: c.version,
  initialCalls: start.uniqueRuleCalls,
  totalCalls: ids.size,
  resumeCalls: ids.size - start.uniqueRuleCalls,
  agentResumeProcesses: [...jobs],
  unchangedSourcePaidBack: 17999,
  checks,
}
await writeFile('.local/recheck.json', JSON.stringify(result, null, 2) + '\n')
console.log(
  'PASS original cases',
  checks.map((r) => r.caseId),
  result.initialCalls,
  'initial +',
  result.resumeCalls,
  'new =',
  ids.size,
  'calls,',
  jobs.size,
  'Agent processes on retry, O10/O09/R02/R10/R12 once per case',
)

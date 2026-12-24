// Read-only comparison of pinned browser cases (or the latest pair per scenario) with the plugin and process history.
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const local = new URL('../.local/', import.meta.url)
const dual = process.argv.includes('--dual')
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const { runs, integration: c, space } = await (await fetch(origin + '/api/state', { redirect: 'error' })).json()
assert.ok(c.online && /^http:\/\/127\.0\.0\.1:\d+$/.test(c.origin))
const expected = { 'D1007-L2': '已签收', 'D1008-L1': '已签收', 'D1009-L1': '已转人工', 'D1010-L1': '待补证' }
const reference = dual
  ? Object.entries(expected).flatMap(([scenario, status]) =>
      ['native', 'agent'].map((entry) => {
        const r = runs.find((r) => r.scenario === scenario && r.entry === entry)
        assert.ok(r?.case_id, entry + ' / ' + scenario + ' 缺少运行记录')
        return {
          scenario,
          status: scenario === 'D1010-L1' && r.attempt && r.state === 'accepted' ? '已签收' : status,
          caseId: r.case_id,
          entry,
        }
      }),
    )
  : JSON.parse(await readFile(new URL('screens/browser.json', local), 'utf8'))
assert.equal(new Set(reference.map((r) => r.caseId)).size, dual ? 8 : 4)
const verified = new Map()
const paired = new Map()
const report = {
  checkedAt: new Date().toISOString(),
  environment: 'loopback only; synthetic orders; isolated local-board confirmations and process Agents',
  hostCommit: c.commit,
  version: c.version,
  release: space.model_rev,
  steps: c.steps.length,
  cases: [],
}
for (const { scenario, caseId, status, entry } of reference) {
  const run = runs.find((r) => r.case_id === caseId)
  assert.ok(run && !run.invalid)
  assert.equal(run.scenario, scenario)
  assert.equal(run.entry, entry)
  assert.equal(
    status,
    scenario === 'D1010-L1' && run.attempt && run.state === 'accepted' ? '已签收' : expected[scenario],
  )
  assert.equal(run.source_mode, 'synthetic')
  assert.equal(run.pending, null)
  const signature = run.steps.map((t) => [t.step, t.role, t.action, t.decision, t.next_step])
  if (dual && paired.has(scenario)) assert.deepEqual(signature, paired.get(scenario))
  paired.set(scenario, signature)
  const gates = run.steps.filter((t) => t.action === 'confirm').map((t) => t.step)
  assert.equal(gates.length, { 'D1007-L2': 3, 'D1008-L1': 7, 'D1009-L1': 1, 'D1010-L1': 3 }[scenario])
  const jobs = {}
  for (const t of run.steps) {
    assert.ok(t.grant_checked_at)
    if (t.action === 'confirm' || entry === 'native') {
      assert.equal(t.actor_ref, 'local-board')
      assert.equal(t.heartbeat_id, null)
      continue
    }
    assert.equal(t.actor_ref, c.team[t.role].id)
    assert.ok(t.heartbeat_id)
    if (!verified.has(t.heartbeat_id)) {
      const response = await fetch(c.origin + '/api/heartbeat-runs/' + t.heartbeat_id, { redirect: 'error' })
      assert.equal(response.status, 200)
      const hb = await response.json()
      assert.equal(hb.companyId, c.companyId)
      assert.equal(hb.id, t.heartbeat_id)
      assert.equal(hb.status, 'succeeded')
      verified.set(t.heartbeat_id, hb.agentId)
    }
    assert.equal(verified.get(t.heartbeat_id), t.actor_ref)
    jobs[t.heartbeat_id] = t.role
  }
  const remote = await fetch(c.origin + '/api/plugins/zhimai.plugin-org/data/flow-detail', {
    method: 'POST',
    redirect: 'error',
    headers: { origin: c.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ companyId: c.companyId, params: { caseId } }),
  })
  const { data: v } = await remote.json()
  assert.equal(v.case.id, caseId)
  assert.equal(v.case.rev, run.external_rev)
  assert.equal(v.case.state, run.handoff.lastState)
  assert.equal(v.case.definitionVersion, c.version)
  assert.equal(v.case.companyId, c.companyId)
  assert.ok(run.steps.filter((s) => s.step !== 'deliver').every((s) => s.binding_id && s.paths?.length))
  const steps = [...new Set(run.steps.map((s) => s.step))]
  if (status === '已签收') {
    assert.equal(v.case.delivery.decision, 'accept')
    assert.equal(run.state, 'accepted')
    for (const k of ['R10', 'R12'])
      assert.ok(v.steps.some((s) => s.stepCode === k && s.handoffHash === run.summary[k]))
    assert.equal(run.summary.refund, 18000)
    assert.equal(run.summary.gross, 34000)
    assert.equal(run.summary.contribution, 25000)
    assert.equal(run.summary.unallocated, 1200)
    assert.equal(steps.includes('O03'), scenario === 'D1008-L1')
  } else {
    assert.equal(run.summary, null)
    assert.ok(!v.case.delivery)
    assert.ok(!steps.includes('R02'))
    if (status === '已转人工')
      assert.ok(v.case.manualTransfer && run.state === 'manual' && !steps.includes('O08'))
    else assert.ok(run.state === 'need' && v.currentStep.code === 'O09')
  }
  report.cases.push({
    scenario,
    caseId,
    status,
    entry,
    boardConfirmations: gates,
    verifiedProcesses: jobs,
    remoteRev: v.case.rev,
    remoteState: v.case.state,
    manual: !!v.case.manualTransfer,
    step: v.currentStep?.code ?? null,
    delivery: v.case.delivery?.decision ?? null,
    steps,
    bindingCount: run.steps.filter((s) => s.binding_id).length,
    amountsInFenAndReceipts: run.summary,
  })
}
await writeFile(
  new URL(dual ? 'dual.json' : 'verification.json', local),
  JSON.stringify(report, null, 2) + '\n',
)
console.log('Matched', report.cases.length, 'cases and', verified.size, 'Agent processes', report.version)

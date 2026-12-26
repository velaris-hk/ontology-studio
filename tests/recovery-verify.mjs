// Read-only verification against the native flow journal, individual Agent runs and the ontology ledger.
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { assignment } from './org-fixture.mjs'
const guided = process.argv.includes('--guided')
const insights = process.argv.includes('--insights')
import {optimize,allocated,stage,firstPass,impact,impactPrefix,afterImpact,edition,returnNote,revisedText} from './impact-fixture.mjs'
import {round,lines} from './trial-fixture.mjs'
const revised = impact || process.argv.includes('--revised')
const governance = revised || process.argv.includes('--governance')
const knowledge = governance || process.argv.includes('--knowledge')
const founder = knowledge || process.argv.includes('--founder')
const foundry = founder || process.argv.includes('--foundry')
const notices = foundry || process.argv.includes('--notifications')
const orchestration = notices || process.argv.includes('--orchestration')
const background = process.argv.includes('--jobs')
const center = background || insights || guided || process.argv.includes('--center')
const studio = process.argv.includes('--studio')
const implementation = orchestration || studio || process.argv.includes('--implementation')
const access = implementation || center || process.argv.includes('--access')
const org = access || process.argv.includes('--org')
const dispatch = process.argv.includes('--dispatch')
const ops = org || dispatch || process.argv.includes('--ops')
const feed = ops || process.argv.includes('--feeds')
const policy = feed || process.argv.includes('--policy')
const proof = policy || process.argv.includes('--vouchers'),
  attempt = proof ? 1 : 2,
  prefix = impact ? '.local/' + impactPrefix : revised ? '.local/edition27-' : governance ? '.local/governance27-' : knowledge ? '.local/knowledge26-' : founder ? '.local/founder24-' : foundry ? '.local/foundry23-' : notices ? '.local/jobs22-' : background ? '.local/jobs21-' : orchestration ? '.local/orchestration20-' : insights
    ? '.local/insights18-'
    : studio
      ? '.local/studio17-'
      : guided
        ? '.local/guided-'
        : implementation
          ? '.local/implementation-'
          : center
            ? '.local/center-'
            : access
              ? '.local/iam-'
              : org
                ? '.local/org-'
                : dispatch
                  ? '.local/dispatch-'
                  : ops
                    ? '.local/ops-'
                    : feed
                      ? '.local/feeds-'
                      : policy
                        ? '.local/policy-'
                        : proof
                          ? '.local/voucher-'
                          : '.local/'
const registry = proof ? JSON.parse(await readFile('examples/vouchers/issued.json')) : []
if (policy)
  for (const x of registry.filter((t) => t.scenario === 'D1012-L1'))
    x.sha256 = createHash('sha256')
      .update(await readFile('examples/verification/' + x.name))
      .digest('hex')
if (center)
  for (const scenario of ['D1010-L1', 'D1011-L1'])
    for (const entry of ['native', 'agent']) {
      const name = scenario + '-' + entry + '-R12.xlsx'
      registry.push({
        scenario,
        entry,
        node: 'R12',
        fields: {},
        issuer: '皓湖模拟财务部',
        name,
        sha256: createHash('sha256')
          .update(await readFile('examples/verification/' + name))
          .digest('hex'),
      })
    }
const attachments = new Set()
const verifyFiles = (r) => {
  if (!proof) return
  for (const sub of r.supplements) {
    const file = sub.proof
    assert.ok(file.id && file.verified && !attachments.has(file.id))
    attachments.add(file.id)
    assert.equal(sub.plan.verification, 'required')
    const original = registry.find(
      (x) => x.entry === r.entry && x.node === sub.node && x.scenario === r.scenario,
    )
    assert.equal(file.digest, original.sha256)
    if (policy) {
      assert.equal(file.template, sub.plan.policy.name)
      assert.ok(file.comparisons.length > 0 && file.comparisons.every((t) => t.ok))
      if (feed) {
        assert.ok(file.batch?.demo && file.batch.id && file.batch.digest.length === 64)
        assert.equal(file.batch.kind, { O04: 'api', O09: 'postgres', R12: 'feishu' }[sub.node])
        assert.equal(
          file.sourceName,
          {
            O04: '皓湖 · 承运商揽收接口演练',
            O09: '皓湖 · 退款到账视图演练',
            R12: '皓湖 · 费用分摊多维表演练',
          }[sub.node],
        )
      } else
        assert.equal(
          file.sourceName,
          { O04: '皓湖 · 承运商模拟揽收台账', O09: '内置合成签发台账', R12: '皓湖 · 财务模拟分摊台账' }[
            sub.node
          ],
        )
    }
    assert.equal(file.name, original.name)
    assert.equal(file.issuer, original.issuer)
    assert.ok(file.checks.length === 4 && file.checks.every((t) => t.ok))
    assert.ok(file.rows.every((t) => t.locator && !['conflict', 'missing'].includes(t.state)))
    assert.deepEqual(file.materials, sub.materials)
    assert.deepEqual(
      file.rows.filter((t) => t.state === 'change').map((t) => [t.key, t.original, t.value]),
      {
        O04: [['运单匹配', '否', '是']],
        O09: [
          ['支付回执号', 'DEMO-V' + r.scenario.slice(1, 5), original.fields.支付回执号],
          ['到账金额', '¥179.99', '¥180.00'],
        ],
        R12:
          center && ['D1010-L1', 'D1011-L1'].includes(r.scenario)
            ? [
                ['变动费用', '¥90.00', '¥95.00'],
                ['未分摊金额', '¥12.00', '¥7.00'],
                ['分摊版本', 'alloc-demo-v1', 'alloc-demo-v2'],
              ]
            : [
                ['变动费用', '¥75.00', '¥95.00'],
                ['未分摊金额', '¥27.00', '¥7.00'],
                ['分摊版本', 'alloc-demo-v1', 'alloc-demo-v2'],
                ['是否暂估', '是', '否'],
              ],
      }[sub.node],
    )
  }
}
const url = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const { rules, items } = JSON.parse(await readFile(prefix + 'recovery-lab.json'))
const plans = JSON.parse(
  await readFile(ops && !implementation && !center ? '.local/feeds-plans.json' : founder ? '.local/foundry23-plans.json' : prefix + 'plans.json'),
)
const req = await fetch(url + '/api/state?space=haohu', { redirect: 'error' })
assert.equal(req.status, 200, 'Studio failed to verify the local host or session')
const { integration: c, runs, facts, scenarios, space, access: login } = await req.json()
// The workbench includes open cases and the most recent 60. Resolve older receipts via the same scoped case link.
async function findRun(id, caseId) {
  const matches = (t) => t.id === id && t.case_id === caseId
  const recent = runs.find(matches)
  if (recent) return recent
  const pinned = await fetch(url + '/api/state?space=haohu&case=' + encodeURIComponent(caseId), {
    redirect: 'error',
    headers: { cookie: req.headers.get('set-cookie').split(';')[0] },
  })
  assert.equal(pinned.status, 200)
  return (await pinned.json()).runs.find(matches)
}
if (access) assert.equal(login.mode, 'local_implicit')
assert.ok(
  c.online &&
    c.name === '皓湖电商 · 本体隔离联调' &&
    c.version === plans.workflow &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(c.origin),
)
const { version } = await (
  await fetch(url + '/api/rules/state?space=haohu&rev=' + rules, {
    headers: { cookie: req.headers.get('set-cookie').split(';')[0] },
  })
).json()
assert.ok(
  version.state === 'published' &&
    version.reviewer !== version.author &&
    version.reviewer !== version.publisher &&
    version.report.total === 47 &&
    version.report.passed === 47,
)
assert.deepEqual(version.report, plans.report)
assert.equal(space.model_rev, plans.model)
assert.equal(items.length, 6)
const calls = new Set(),
  jobs = new Map(),
  out = [],
  targets = { O04: ['R10', 'R12'], O09: ['R02', 'R10', 'R12'], R12: ['R12'] }
const getJob = async (t, entry) => {
  if (entry === 'native' || t.action === 'confirm') {
    assert.equal(t.heartbeat_id, null)
    assert.equal(t.actor_ref, 'local-board')
    return
  }
  const id = t.heartbeat_id
  assert.ok(id && t.actor_ref === c.team[t.role].id)
  if (!jobs.has(id)) {
    const j = await (await fetch(c.origin + '/api/heartbeat-runs/' + id, { redirect: 'error' })).json()
    assert.ok(
      j.id === id && j.agentId === t.actor_ref && j.status === 'succeeded' && j.companyId === c.companyId,
    )
    jobs.set(id, j.agentId)
  }
  assert.equal(jobs.get(id), t.actor_ref)
}
if (foundry) assert.ok(plans.foundryRelease && plans.baseline)
for (const item of items) {
  const { entry, node, id, caseId, before, events, scenario } = item
  const straight=firstPass(node,item.knowledge.arm)
  const downstream = center && node !== 'R12'
  const finalAttempt = attempt + (downstream ? 1 : 0)
  const r = await findRun(id, caseId)
  assert.ok(
    r &&
      r.entry === entry &&
      r.state === 'accepted' &&
      !r.invalid &&
      r.source_mode === 'synthetic' &&
      r.rule_rev === rules &&
      r.attempt === finalAttempt &&
      !r.resumable,
  )
  if (knowledge) {
    const hint = r.guidance?.find(t => t.id === item.knowledge.id)
    assert.ok(hint && hint.evidence.includes(scenario) && hint.revision === item.knowledge.revision)
    assert.equal(items.find(t => t.scenario === scenario && t.entry !== entry).knowledge.id, hint.id)
    if(governance) {
      assert.equal(hint.adopted,revised||!(entry==='agent'&&node==='R12'))
      assert.equal(hint.edition,impact ? edition(node,hint.arm) : revised&&node==='R12'?2:1)
      if(impact){
        assert.equal(hint.guidance.includes(revisedText(node)), afterImpact)
        if(optimize && allocated(node)) {
          assert.equal(hint.arm,item.knowledge.arm)
          assert.ok(['control','variant'].includes(hint.arm)&&hint.phase===stage(node))
        }
        if(round) {
          assert.equal(hint.arm,item.knowledge.arm)
          assert.ok(['control','variant'].includes(hint.arm)&&hint.phase===1)
          assert.equal(hint.guidance.includes(lines[node]),hint.arm==='variant')
        }
        assert.equal(r.supplements.find(t=>t.state==='rejected')?.review_note,straight?undefined:returnNote(node))
      }
      if(revised&&node==='R12')assert.match(hint.guidance,/跨期分摊先核对/)
      else assert.doesNotMatch(hint.guidance,/跨期分摊先核对/)
    }
    console.log('PASS reviewed guidance', entry, node, 'revision', hint.revision)
  }
  if (foundry) {
    assert.equal(r.foundry_release, plans.foundryRelease)
    const pinned = plans.baseline.rows.find(row => row.scenario === scenario && row.entry === entry)
    assert.ok(pinned)
    for (const measure of ['refund', 'gross', 'variable', 'unallocated', 'contribution'])
      assert.equal(r.summary[measure], pinned[measure + '_fen'])
    assert.equal(r.supplements.filter(t => t.state === 'approved').map(t => t.node).join('_'), pinned.approved_steps)
    assert.equal(r.supplements.filter(t => t.state === 'rejected').length, straight?0:pinned.returned)
  }
  verifyFiles(r)
  if (policy) {
    assert.equal(r.proofIssues.length, straight || node === 'R12' ? 0 : 1)
    for (const issue of r.proofIssues) {
      assert.equal(issue.action, node === 'O04' ? 'hold' : 'track')
      assert.ok(issue.resolved_at && issue.category === 'source' && issue.node === node)
      if (node === 'O04') assert.notEqual(issue.resolver, issue.author)
    }
  }
  if (access) assert.equal(r.actor, '业务经办')
  assert.equal(r.scenario, scenario)
  const plan = plans.policies.find((x) => x.binding.node === node)
  if (org) assert.ok(r.org_version)
  assert.deepEqual(
    downstream ? r.supplements[1].plan : r.recovery.plan,
    org ? { ...plan.binding.recovery, reviewer: assignment(node, entry).reviewer } : plan.binding.recovery,
  )
  assert.equal(r.recovery.node, downstream ? 'R12' : node)
  const post = org ? assignment(node, entry).reviewer : { O04: 'logistics', O09: 'care', R12: 'finance' }[node]
  assert.equal(r.recovery.plan.reviewer, downstream ? 'ops' : post)
  if (downstream) {
    const sub = r.supplements[2],
      last = plans.policies.find((t) => t.binding.node === 'R12')
    assert.deepEqual(sub.plan, last.binding.recovery)
    assert.deepEqual(r.recovery.plan, sub.plan)
    assert.ok(
      sub.author !== sub.reviewer &&
        sub.node === 'R12' &&
        sub.review_post === 'ops' &&
        sub.case_rev === r.steps.find((t) => t.step === 'R12' && t.action === 'rule_need').remote_rev,
    )
    assert.deepEqual(
      r.calls.filter((t) => t.rule_key === last.step).map((t) => [t.attempt, t.result, t.effect]),
      [
        [1, false, 'need'],
        [2, true, 'resume'],
      ],
    )
    assert.equal(events[2].state, 'accepted')
    assert.equal(r.recovery.original.unallocated, 1200)
    assert.equal(r.summary.unallocated, 700)
    assert.equal(r.recalculations.find((t) => t.step === 'R12').previous, 25000)
  }
  assert.deepEqual(
    r.supplements.map((t) => t.state),
    straight ? ['approved'] : proof && !downstream ? ['rejected', 'approved'] : ['rejected', 'approved', 'approved'],
  )
  assert.ok(
    r.supplements
      .slice(0, downstream ? 2 : undefined)
      .every(
        (t) =>
          t.author !== t.reviewer &&
          t.plan.reviewer === post &&
          t.review_post === post &&
          t.case_rev === before.rev &&
          t.materials.documents.length === 2 &&
          t.node === node,
      ),
  )
  assert.equal(events.length, finalAttempt + (straight ? 0 : 1))
  if(!straight)assert.deepEqual(
    events.slice(0, attempt).map((t) => [t.state, t.rev, t.attempt, t.calls, t.summary]),
    [
      ['need', before.rev, 0, before.calls.length, null],
      ...(proof ? [] : [['need', before.rev, 1, before.calls.length + (node === 'O04' ? 1 : 2), null]]),
    ],
  )
  assert.equal(events[straight?0:attempt].state, node === 'O04' ? 'waiting' : downstream ? 'need' : 'accepted')
  assert.deepEqual(
    r.calls.filter((t) => !t.attempt).map((t) => t.id),
    before.calls,
  )
  if (!proof) assert.ok(r.calls.filter((t) => t.attempt === 1).every((t) => t.step === node))
  const decisions = r.calls.filter((t) => t.rule_key === plan.step)
  assert.deepEqual(
    decisions.map((t) => [t.attempt, t.result, t.effect]),
    [[0, false, 'need'], ...(proof ? [] : [[1, false, 'need']]), [attempt, true, 'resume']],
  )
  assert.equal(new Set(decisions.map((t) => t.binding_id)).size, attempt + 1)
  assert.deepEqual(
    r.steps.filter((t) => t.action === 'rule_need').map((t) => [t.step, t.attempt, t.remote_rev]),
    [
      [node, 0, before.rev],
      ...(downstream ? [['R12', 1, r.supplements[2].case_rev]] : []),
      ...(proof ? [] : [[node, 1, before.rev]]),
    ],
  )
  const response = await fetch(c.origin + '/api/plugins/zhimai.plugin-org/data/flow-detail', {
    method: 'POST',
    redirect: 'error',
    headers: { origin: c.origin, 'content-type': 'application/json' },
    body: JSON.stringify({ companyId: c.companyId, params: { caseId } }),
  })
  const { data: v } = await response.json()
  assert.ok(
    v.case.id === caseId &&
      v.case.rev === r.external_rev &&
      v.case.companyId === c.companyId &&
      v.case.definitionVersion === c.version,
  )
  assert.ok(v.case.state === 'done' && v.case.delivery.decision === 'accept' && !v.case.manualTransfer)
  const expected = c.steps
    .map((t) => t.code)
    .filter((k) => node === 'O04' || !['O03', 'O04', 'O05', 'O06'].includes(k))
  assert.deepEqual(
    v.steps.map((t) => t.stepCode),
    expected,
  )
  assert.deepEqual(
    r.steps.filter((t) => t.action === 'confirm').map((t) => t.step),
    c.steps.filter((t) => t.mode === 'gate' && expected.includes(t.code)).map((t) => t.code),
  )
  for (const [code, kind] of [
    ['O10', 'confirmed'],
    ['O09', 'checked'],
    ['R02', 'draft'],
    ['R10', 'checked'],
    ['R12', 'checked'],
  ])
    assert.equal(v.steps.filter((t) => t.stepCode === code && t.kind === kind).length, 1)
  assert.equal(r.steps.filter((t) => t.action === 'deliver').length, 1)
  const actual = r.summary
  assert.equal(actual.refund, 18000)
  assert.equal(actual.gross, 34000)
  assert.equal(actual.gross, actual.paid - actual.refund + actual.subsidy - actual.cost)
  assert.equal(actual.contribution, actual.gross - actual.variable)
  assert.equal(actual.contribution, center || node === 'R12' ? 24500 : 25000)
  assert.equal(actual.variable + actual.unallocated, 10200)
  for (const k of ['R10', 'R12']) assert.equal(v.steps.find((t) => t.stepCode === k).handoffHash, actual[k])
  const originals = downstream ? (node === 'O09' ? r.original : { matched: false }) : r.recovery.original
  for (const field of plan.binding.recovery.fields) {
    const [type, k] = field.split('.')
    const object = scenarios.find((t) => t.code === scenario).object_ids[type]
    assert.equal(
      originals[k],
      facts.find((t) => t.object_id === object && t.property === k && !t.superseded_by).val,
    )
  }
  if (node === 'R12') {
    assert.equal(originals.variable, 7500)
    assert.equal(originals.unallocated, 2700)
    assert.equal(actual.variable, 9500)
    assert.equal(actual.unallocated, 700)
    assert.equal(actual.estimate, '否')
    assert.deepEqual(
      r.calls.filter((t) => t.rule_key === 'R10').map((t) => t.attempt),
      [0],
    )
    assert.equal(r.recalculations[0].previous, 26500)
  } else if (node === 'O09') assert.equal(originals.paidBack, 17999)
  else assert.equal(originals.matched, false)
  assert.deepEqual(
    r.recalculations.map((t) => t.step),
    targets[node],
  )
  for (const t of r.recalculations) {
    if (!downstream) assert.deepEqual(t.triggers, [r.supplements[straight?0:attempt].id])
    else
      assert.deepEqual(
        t.triggers.slice().sort(),
        r.supplements
          .filter((sub) => sub.state === 'approved' && sub.plan.targets.includes(t.step))
          .map((sub) => sub.id)
          .sort(),
      )
    assert.equal(t.rule_rev, rules)
    assert.equal(t.attempt, finalAttempt)
    const source = r.calls.find((a) => a.id === t.source_call)
    assert.equal(source.rule_key, t.step)
    assert.equal(t.result, source.result)
    assert.equal(t.result, { R02: true, R10: actual.gross, R12: actual.contribution }[t.step])
  }
  for (const t of r.steps) await getJob(t, entry)
  for (const t of r.calls) {
    assert.ok(!calls.has(t.id) && t.rule_rev === rules && t.model_rev === space.model_rev)
    calls.add(t.id)
    await getJob(t, entry)
    const ev = r.steps.find(
      (x) => x.step === t.step && x.attempt === t.attempt && x.binding_id === t.binding_id,
    )
    assert.ok(ev && ev.role === t.role)
    if (t.field_map)
      assert.deepEqual(t.field_map, version.program.find((x) => x.step === t.rule_key).binding.map)
  }
  out.push({
    entry,
    node,
    scenario,
    id,
    caseId,
    before,
    events,
    ...(knowledge ? { knowledge: item.knowledge } : {}),
    ...(governance ? { adopted:item.adopted } : {}),
    ...(foundry ? { foundryRelease: r.foundry_release } : {}),
    finalRev: v.case.rev,
    delivery: v.case.delivery.decision,
    remote: v.steps.map(({ stepCode, kind, handoffHash }) => ({ stepCode, kind, handoffHash })),
    policy: r.recovery,
    ...(policy ? { issues: r.proofIssues } : {}),
    supplements: r.supplements,
    recalculations: r.recalculations,
    calls: r.calls,
    steps: r.steps.map(({ step, action, role, remote_rev, attempt, heartbeat_id }) => ({
      step,
      action,
      role,
      remote_rev,
      attempt,
      heartbeat_id,
    })),
    summary: r.summary,
  })
  console.log(
    entry,
    node,
    caseId,
    before.rev,
    '->',
    v.case.rev,
    r.calls.length,
    'calls',
    targets[node],
    r.summary.contribution,
  )
}
for (const node of Object.keys(targets)) {
  const [n, a] = out.filter((x) => x.node === node)
  assert.ok(n.entry === 'native' && a.entry === 'agent')
  assert.deepEqual(n.summary, a.summary)
  assert.deepEqual(
    n.calls.map((t) => [t.rule_key, t.attempt, t.result, t.effect]),
    a.calls.map((t) => [t.rule_key, t.attempt, t.result, t.effect]),
  )
}
const result = {
  checkedAt: new Date().toISOString(),
  scope: 'Synthetic only. Local board and simulated reviewers. No payments.',
  hostCommit: c.commit,
  workflow: c.version,
  rules,
  model: space.model_rev,
  cases: out.length,
  calls: calls.size,
  processes: jobs.size,
  scopedRecalculations: out.reduce((n, r) => n + r.recalculations.length, 0),
  checks: out,
}
await writeFile(prefix + 'recovery-verified.json', JSON.stringify(result, null, 2) + '\n')
console.log(
  'PASS',
  result.cases,
  'cases',
  result.calls,
  'calls',
  result.processes,
  'Agent jobs',
  result.scopedRecalculations,
  'recalculations',
)
if (process.argv.includes('--with-chain')) {
  const ledger = JSON.parse(await readFile(prefix + 'chain-lab.json'))
  assert.equal(ledger.rules, rules)
  assert.equal(ledger.items.length, 2)
  const chain = []
  for (const { id, caseId, entry, events } of ledger.items) {
    const r = await findRun(id, caseId)
    assert.ok(
      r &&
        r.state === 'accepted' &&
        !r.invalid &&
        r.entry === entry &&
        r.rule_rev === rules &&
        r.attempt === 3 &&
        r.scenario === 'D1013-L1',
    )
    verifyFiles(r)
    if (access) assert.equal(r.actor, '业务经办')
    assert.equal(r.source_mode, 'synthetic')
    assert.equal(r.summary.contribution, 24500)
    assert.equal(r.summary.refund, 18000)
    assert.equal(r.summary.gross, 34000)
    assert.equal(r.summary.variable, 9500)
    assert.equal(r.summary.unallocated, 700)
    assert.deepEqual(
      r.supplements.map((t) => [t.node, t.review_post, t.state, t.attempt]),
      [
        ['O04', org ? assignment('O04', entry).reviewer : 'logistics', 'approved', 1],
        ['O09', org ? assignment('O09', entry).reviewer : 'care', 'approved', 2],
        ['R12', org ? assignment('R12', entry).reviewer : 'finance', 'approved', 3],
      ],
    )
    assert.deepEqual(
      r.steps.filter((t) => t.action === 'rule_need').map((t) => [t.step, t.attempt]),
      [
        ['O04', 0],
        ['O09', 1],
        ['R12', 2],
      ],
    )
    for (const [n, sub] of r.supplements.entries()) {
      const rule = plans.policies.find((t) => t.binding.node === sub.node)
      if (org) assert.ok(r.org_version)
      assert.deepEqual(
        sub.plan,
        org
          ? { ...rule.binding.recovery, reviewer: assignment(sub.node, entry).reviewer }
          : rule.binding.recovery,
      )
      assert.notEqual(sub.author, sub.reviewer)
      assert.deepEqual(
        r.calls.filter((t) => t.rule_key === rule.step).map((t) => [t.attempt, t.effect]),
        [
          [n, 'need'],
          [n + 1, 'resume'],
        ],
      )
    }
    const response = await fetch(c.origin + '/api/plugins/zhimai.plugin-org/data/flow-detail', {
      method: 'POST',
      redirect: 'error',
      headers: { origin: c.origin, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: c.companyId, params: { caseId } }),
    })
    const { data: v } = await response.json()
    assert.ok(
      v.case.id === caseId &&
        v.case.companyId === c.companyId &&
        v.case.definitionVersion === c.version &&
        v.case.state === 'done' &&
        v.case.delivery.decision === 'accept' &&
        v.case.rev === r.external_rev,
    )
    assert.deepEqual(
      v.steps.map((t) => t.stepCode),
      c.steps.map((t) => t.code),
    )
    for (const k of ['R10', 'R12'])
      assert.equal(v.steps.find((t) => t.stepCode === k).handoffHash, r.summary[k])
    assert.equal(r.steps.filter((t) => t.action === 'deliver').length, 1)
    assert.deepEqual(
      r.steps.filter((t) => t.action === 'confirm').map((t) => t.step),
      c.steps.filter((t) => t.mode === 'gate').map((t) => t.code),
    )
    assert.deepEqual(
      r.recalculations.map((t) => [t.step, t.triggers.length]),
      [
        ['R02', 1],
        ['R10', 2],
        ['R12', 3],
      ],
    )
    for (const t of r.recalculations) {
      assert.deepEqual(
        t.triggers.sort(),
        r.supplements
          .filter((p) => p.plan.targets.includes(t.step))
          .map((p) => p.id)
          .sort(),
      )
      assert.equal(t.result, r.calls.find((a) => a.id === t.source_call).result)
    }
    for (const t of r.steps) await getJob(t, entry)
    for (const t of r.calls) {
      assert.ok(!calls.has(t.id) && t.rule_rev === rules)
      calls.add(t.id)
      await getJob(t, entry)
    }
    chain.push({
      node: 'chain',
      entry,
      id,
      caseId,
      scenario: r.scenario,
      events,
      finalRev: v.case.rev,
      delivery: v.case.delivery.decision,
      remote: v.steps.map(({ stepCode, kind, handoffHash }) => ({ stepCode, kind, handoffHash })),
      calls: r.calls,
      ...(policy ? { issues: r.proofIssues } : {}),
      supplements: r.supplements,
      recalculations: r.recalculations,
      summary: r.summary,
    })
    console.log('chain', entry, caseId, 'rev', v.case.rev, r.calls.length, 'calls', r.summary.contribution)
  }
  assert.equal(chain[0].entry, 'native')
  assert.equal(chain[1].entry, 'agent')
  assert.deepEqual(chain[0].summary, chain[1].summary)
  assert.deepEqual(
    chain[0].calls.map((t) => [t.rule_key, t.attempt, t.result, t.effect]),
    chain[1].calls.map((t) => [t.rule_key, t.attempt, t.result, t.effect]),
  )
  const combined = {
    ...result,
    cases: out.length + chain.length,
    calls: calls.size,
    processes: jobs.size,
    ...(proof ? { attachments: attachments.size } : {}),
    scopedRecalculations: result.scopedRecalculations + 6,
    checks: [...out, ...chain],
  }
  if (proof) assert.equal(attachments.size, center ? 22 : 18)
  await writeFile(prefix + 'recovery-all.json', JSON.stringify(combined, null, 2) + '\n')
  console.log(
    'Combined',
    combined.cases,
    'cases',
    combined.calls,
    'calls',
    combined.processes,
    'Agent jobs',
    combined.scopedRecalculations,
    'recalculations',
  )
}

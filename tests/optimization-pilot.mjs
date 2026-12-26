// Explicit, synthetic two-enterprise exercise. Never target a production workspace.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import {
  origin,
  browser,
  p,
  errors,
  state,
  api,
  desk,
  ws,
  action,
  doAction,
  role,
  ask,
  shot,
  open,
  changeSpace,
  specific,
} from './knowledge-browser.mjs'
import { ids } from './trial-fixture.mjs'
const main = 'haohu',
  plant = 'plant25'
const item = (d, node) => d.memory.governance.reports.find((r) => r.scenario === ids[node])
const ops = (d) => d.memory.governance.operations
const month = (d) => ops(d).windows.find((x) => x.days === 30)
const panel = ws.getByLabel('业务优化运营中心', { exact: true })
const click = (c, name) => specific(c, name).click()
const command = (d, x, status, s = main) => api(s, 'workspace', { ...x, cursor: d.cursor }, status)
const sizes = async (tag) => {
  for (const width of [1400, 768, 390, 360]) await shot(tag, width)
  await p.setViewportSize({ width: 1400, height: 1060 })
}
async function launch(d) {
  const nodes = ['O09', 'R12']
  assert.ok(d.memory.ai)
  if (ops(d).briefs.some((x) => !x.draft)) {
    const res = await action('planExperiments')
    d = await res.json()
    assert.ok(res.ok(), d.error)
  }
  await panel.waitFor()
  const summaries = ops(d).briefs
  assert.equal(month(d).total.cases, 48)
  assert.equal(month(d).total.contribution, 1192000)
  assert.equal(month(d).total.delta, 0)
  assert.equal(month(d).total.paired, 6)
  assert.equal(ops(d).source, 'synthetic')
  console.log(
    'PASS 48 signed cases and 6 paired exposures, AI drafts',
    summaries.map((x) => x.draft?.source),
  )
  await sizes('center')
  for (const node of nodes) {
    const r = item(d, node)
    if (r.trial || r.change) continue
    const b = summaries.find((x) => x.id === r.id)
    assert.equal(b.draft.source, 'model')
    assert.equal(b.scope.percent, 20)
    assert.equal(b.rework, 2)
    assert.equal(b.cases, 2)
    const again = await command(d, { action: 'planExperiments', keys: [b.key] }, 200)
    assert.deepEqual(
      ops(again).briefs.find((x) => x.id === r.id),
      b,
    )
    const c = await open(r)
    await click(c, '核对实验方案')
    assert.equal(await c.getByLabel('修订内容').inputValue(), b.draft.wording)
    assert.ok(await c.getByLabel('发布方式').isDisabled())
    assert.equal(await c.getByLabel('办理身份').inputValue(), 'operator')
    assert.equal(await c.getByLabel('智脉岗位').inputValue(), r.pastTrials[0].plan.post)
    await c.locator('.ki-draft summary').first().click()
    await c.getByLabel('审核单价（元/次）').fill('6')
    // Only this lab uses balanced, two-case arms.
    await c.getByLabel('新版案件比例').fill('50')
    await c.getByText('样本量与风险上限', { exact: true }).click()
    await c.getByLabel('每组最低样本数').fill('2')
    if (node === 'O09') await sizes('draft')
    d = await doAction('proposeRevision', () => click(c, '提交试用审核'))
    const change = item(d, node).change
    assert.equal(change.initiated, 'model')
    assert.equal(change.rollout.percent, 50)
    assert.equal(change.impact.before.cases, 2)
    assert.ok(!item(d, node).trial)
    await command(
      d,
      {
        action: 'reviewRevision',
        step: 'approve',
        id: r.id,
        token: r.token,
        request: change.id,
        impactStamp: change.impact.stamp,
        rolloutStamp: change.rolloutStamp,
        note: '禁止自行通过试用',
      },
      403,
    )
    console.log('PASS reviewed scope, no self approval', node)
  }
  await role('reviewer')
  d = await ask('集中审核优化实验')
  assert.equal(ops(d).briefs.length, 0)
  await click(panel, '只看待审')
  for (const node of nodes) {
    const r = item(d, node)
    if (r.trial) continue
    const c = await open(r)
    assert.ok(r.change.canReview && !r.change.stale)
    assert.equal(r.change.initiated, 'model')
    await command(
      d,
      {
        action: 'reviewRevision',
        id: r.id,
        token: r.token,
        step: 'approve',
        request: r.change.id,
        impactStamp: r.change.impact.stamp,
        note: '不能漏掉试用范围',
      },
      409,
    )
    await c.getByLabel('修订审核意见').fill('隔离演练，确认来源、范围、对照比例和风险上限。')
    d = await doAction('reviewRevision', () => click(c, '确认开始试用'))
    assert.equal(item(d, node).trial.result.advice, 'wait')
    console.log('PASS independent launch', node)
  }
  assert.ok(d.memory.governance.reports.every((r) => r.trial))
  await role('operator')
  const user = await ask('业务优化')
  assert.equal(user.memory.governance, undefined)
  assert.equal(await panel.count(), 0)
  for (const node of nodes)
    assert.equal(
      user.memory.items.find((x) => x.id === item(d, node).id).guidance,
      item(d, node).trial.original,
    )
  console.log('PASS no operator access and default wording intact')
}

try {
  const lab = await state(main),
    factory = await state(plant)
  assert.equal(lab.integration.name, '皓湖电商 · 本体隔离联调')
  assert.equal(lab.access.mode, 'local_implicit')
  assert.ok(lab.integration.online && !lab.runs.some((x) => ['need', 'waiting', 'running'].includes(x.state)))
  assert.equal(factory.access.mode, 'local_implicit')
  assert.equal(factory.space.title, '长青制造 · 关联维护演练')
  const { checks } = JSON.parse(await readFile('.local/opt30-baseline-recovery-verified.json'))
  assert.ok(
    checks.length === 6 &&
      checks.every(
        (c) => c.delivery === 'accept' && lab.runs.some((r) => r.id === c.id && r.source_mode === 'synthetic'),
      ),
  )
  await mkdir('.local/screens', { recursive: true })
  const ready = action('status')
  await p.goto(origin + '/#center')
  await ready
  const d = await ask('查看业务优化运营中心', true)
  assert.equal(d.memory.governance.reports.length, 3)
  if (process.argv.includes('--launch')) await launch(d)
  else if (process.argv.includes('--verify')) await verify(d)
  else throw Error('Choose --launch or --verify')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

async function verify(d) {
  const s = month(d)
  assert.equal(s.total.cases, 60)
  assert.equal(s.total.native, 30)
  assert.equal(s.total.agent, 30)
  assert.equal(s.total.contribution, 1490000)
  assert.equal(s.total.delta, 0)
  assert.equal(
    s.trend.reduce((total, x) => total + x.contribution, 0),
    s.total.contribution,
  )
  assert.equal(ops(d).excluded, 0)
  assert.deepEqual(
    s.shared.map((x) => [x.step, x.scenarios.length, x.cases]),
    [
      ['R12', 3, 60],
      ['R10', 2, 40],
    ],
  )
  assert.equal(s.byScenario.length, 3)
  assert.ok(s.byScenario.every((x) => x.totals.cases === 20))
  assert.ok(s.total.paired >= 10)
  assert.equal(s.total.reviewSaving, (s.total.paired - 8) * 600)
  console.log('PASS outcome ledger', s.total)
  await panel.getByLabel('收益统计期间').selectOption('7')
  await panel.getByText(/跨场景影响 · 2/).click()
  await panel.getByText('每日签收与收益口径', { exact: true }).click()
  await panel.getByText(/商品毛利 · 40 案/).waitFor()
  await panel.getByText(/经营贡献 · 60 案/).waitFor()
  await sizes('results')
  await panel.getByLabel('收益统计期间').selectOption('0')
  const refreshed = await doAction('status', () => click(panel, '刷新收益'))
  assert.deepEqual(month(refreshed), s)
  for (const node of Object.keys(ids)) {
    const r = item(d, node),
      trial = r.trial ?? r.pastTrials[0]
    const stage = ops(d).evidence.filter((x) => x.id === trial.id && x.phase === trial.phase)
    assert.equal(stage.length, 2)
    if (node === 'O04') {
      assert.equal(trial.phase, 2)
      assert.ok(stage.every((x) => x.variant + x.control === 3))
    } else {
      assert.ok(stage.every((x) => x.control === 1 && x.variant === 1))
      assert.ok(stage.every((x) => x.interval[0] < 0 && x.interval[1] > 0 && x.caveats.includes('演练数据')))
      assert.ok(stage.every((x) => x.change === (node === 'O09' ? -100 : 0)))
    }
    console.log(
      'PASS phase and interval',
      node,
      stage.map((x) => [x.label, x.control, x.variant, x.change, x.interval?.map((a) => a.toFixed(2))]),
    )
  }
  const refund = item(d, 'O09')
  const card = await open(refund)
  await card
    .getByLabel('统计可信度')
    .first()
    .getByText(/区间包含零/)
    .first()
    .waitFor()
  await card
    .getByText(/继续观察|已暂停分组/)
    .first()
    .waitFor()
  await sizes('interval')
  const allocation = item(d, 'R12')
  if (allocation.trial && !allocation.trial.pending) {
    const c = await open(allocation)
    await click(c, '调整试用')
    await c.getByLabel('下一步').selectOption('revise')
    await c.getByLabel('调整原因').fill('演练，两组返工率均未改善，先恢复原版后修订。')
    d = await doAction('requestTrial', () => click(c, '提交试用决定'))
    assert.equal(item(d, 'R12').trial.pending.action, 'revise')
  }
  const t = item(d, 'R12').trial ?? item(d, 'R12').pastTrials[0]
  const approval = {
    action: 'decideTrial',
    id: allocation.id,
    trial: t.id,
    stamp: t.stamp,
    request: t.pending?.id ?? crypto.randomUUID(),
    step: 'approve',
    note: '演练，确认不扩大试用，退回修订。',
  }
  if (t.pending) await command(d, approval, 403)
  await role('reviewer')
  d = await ask('集中审核业务优化实验')
  if (t.pending) {
    await click(panel, '只看待审')
    const c = await open(item(d, 'R12'))
    await c.getByLabel('试用审核意见').fill(approval.note)
    d = await doAction('decideTrial', () => click(c, '确认执行试用决定'))
  }
  assert.equal(item(d, 'R12').pastTrials[0].state, 'revise')
  assert.equal(item(d, 'R12').revisionDraft, t.wording)
  assert.deepEqual(month(d), s)
  console.log('PASS central independent decision and preserved outcomes')
  await role('operator')
  const ordinary = await ask('企业收益看板')
  assert.equal(ordinary.memory.governance, undefined)
  assert.equal(await panel.count(), 0)
  const foreign = { action: 'planExperiments', keys: [refund.token] }
  await command(ordinary, foreign, 403)
  await role('owner')
  const a = await desk(main)
  await changeSpace(plant)
  const other = await ask('企业收益看板', true)
  assert.equal(other.memory.governance.reports.length, 1)
  assert.equal(ops(other).source, 'empty')
  assert.ok(
    ops(other).windows.every(
      (x) => !x.byScenario.length && !x.shared.length && !x.trend.length && x.total.contribution === null,
    ),
  )
  assert.ok(!ops(other).evidence.length && !ops(other).briefs.length)
  assert.doesNotMatch(JSON.stringify(other), /D101[012]-L1|承运商退件|分摊批次号|支付流水号|1490000/)
  assert.doesNotMatch(JSON.stringify(a), /包装机归属|A100|一号车间/)
  await panel.getByText(/暂无可核对的签收案件/).waitFor()
  await sizes('factory')
  await command(a, foreign, 409, plant)
  await command(other, foreign, 403, plant)
  await command(other, { action: 'dismissExperiment', key: refund.token }, 403, plant)
  await role('reviewer')
  const second = await ask('集中审核优化实验')
  await command(second, approval, 403, plant)
  assert.equal(month(second).total.cases, 0)
  await role('operator')
  const user = await ask('业务优化')
  assert.equal(user.memory.governance, undefined)
  await command(user, foreign, 403, plant)
  console.log('PASS separate factory, empty data, wrong cursor, unauthorized planning and review blocked')
}

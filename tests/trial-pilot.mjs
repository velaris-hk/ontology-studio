// Opt-in local integration. Writes only to the dedicated synthetic pair.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import {
  origin,
  browser,
  p,
  errors,
  state,
  api,
  desk,
  by,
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
import { lines, ids, baseline } from './trial-fixture.mjs'
const main = 'haohu',
  plant = 'plant25'
const posts = { O04: '仓配履约', O09: '客服售后', R12: '结算与成本复核' }
const reports = (d) => d.memory.governance.reports
const item = (d, node) => reports(d).find((x) => x.scenario === ids[node])
const click = (c, name) => specific(c, name).click()
const get = (c, label) => c.getByLabel(label)
const send = (s, x, code = 200) => api(s, 'workspace', x, code)
const sizes = async (tag) => {
  for (const width of [1400, 768, 390, 360]) await shot(tag, width)
  await p.setViewportSize({ width: 1400, height: 1060 })
}
async function launch(d, nodes, space) {
  for (const node of nodes) {
    const r = item(d, node)
    if (r.trial || r.pastTrials?.length) continue
    const line = lines[node] ?? '提交前核对所属车间与设备编号。'
    assert.equal(r.versions[0].number, node === 'factory' ? 2 : baseline(node))
    if (r.change) {
      assert.equal(r.change.wording, r.guidance + ' ' + line)
      assert.equal(r.change.rollout.percent, 50)
      continue
    }
    const c = await open(r)
    await click(c, r.findings.length ? '查看修订建议' : '起草修订')
    await get(c, '修订内容').fill(r.guidance + ' ' + line)
    await get(c, '修订原因').fill('本机演练，验证同一场景的两组差异')
    await get(c, '发布方式').selectOption('trial')
    if (node !== 'factory') {
      await get(c, '所属组织').selectOption({ label: '售后履约' })
      await get(c, '智脉岗位').selectOption({ label: posts[node] })
      await c.locator('.ki-draft summary').first().click()
      await get(c, '审核单价（元/次）').fill('6')
    }
    await get(c, '办理身份').selectOption('operator')
    await get(c, '新版案件比例').fill('50')
    await c.getByText('样本量与风险上限', { exact: true }).click()
    await get(c, '每组最低样本数').fill('2')
    if (node === 'O04') await sizes('scope')
    d = await doAction('proposeRevision', () => click(c, '提交试用审核'))
    const saved = item(d, node)
    assert.equal(saved.change.rollout.percent, 50)
    assert.equal(saved.change.rollout.profile, 'operator')
    assert.equal(saved.change.rollout.minimum, 2)
    if (node !== 'factory') assert.equal(saved.change.rollout.postName, posts[node])
    assert.ok(!saved.trial)
    console.log('PASS trial proposal', node)
  }
  await role('reviewer')
  d = await ask('审核知识实验与灰度发布')
  for (const node of nodes) {
    const r = item(d, node)
    if (r.trial || r.pastTrials?.length) continue
    const c = await open(r)
    const change = r.change
    assert.ok(change.canReview && !change.stale)
    await send(
      space,
      {
        action: 'reviewRevision',
        step: 'approve',
        id: r.id,
        token: r.token,
        impactStamp: change.impact.stamp,
        request: change.id,
        note: '未确认试用范围',
        cursor: d.cursor,
      },
      409,
    )
    await get(c, '修订审核意见').fill('演练，确认两组样本量、风险限制与分配范围。')
    d = await doAction('reviewRevision', () => click(c, '确认开始试用'))
    const trial = item(d, node).trial
    assert.equal(trial.result.advice, 'wait')
    assert.equal(trial.result.all.control.assigned, 0)
    assert.equal(trial.result.all.variant.assigned, 0)
    console.log('PASS approval and empty cohorts', node)
  }
  await role('operator')
  const ordinary = await ask('企业知识')
  assert.ok(!ordinary.memory.governance)
  for (const node of nodes) {
    const r = item(d, node)
    if (r.trial) {
      const note = ordinary.memory.items.find((x) => x.id === r.id)
      assert.equal(note.guidance, r.trial.original)
      assert.equal(note.revision, r.revision - 1)
    }
  }
  await role('owner')
  return desk(space)
}

try {
  const lab = await state(main),
    factory = await state(plant)
  assert.equal(lab.integration.name, '皓湖电商 · 本体隔离联调')
  assert.equal(lab.access.mode, 'local_implicit')
  assert.ok(lab.integration.online && !lab.runs.some((x) => ['need', 'waiting', 'running'].includes(x.state)))
  assert.equal(factory.access.mode, 'local_implicit')
  assert.equal(factory.space.title, '长青制造 · 关联维护演练')
  const { checks } = JSON.parse(await readFile('.local/impact28-after-recovery-verified.json'))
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
  const d = await ask('查看知识实验与灰度发布', true)
  assert.equal(reports(d).length, 3)
  if (process.argv.includes('--launch')) await launch(d, Object.keys(ids), main)
  else await verify(d)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

function summary(t, node) {
  const { control: a, variant: b } = t.result.all
  assert.equal(t.plan.profile, 'operator')
  assert.equal(t.plan.percent, 50)
  assert.equal(t.plan.unitName, '售后履约')
  assert.equal(t.plan.postName, posts[node])
  for (const arm of ['control', 'variant']) {
    assert.equal(t.result.native[arm].cases, 1)
    assert.equal(t.result.agent[arm].cases, 1)
    assert.equal(t.result.all[arm].assigned, 2)
    assert.equal(t.result.all[arm].contributionFen, node === 'R12' ? 24500 : 25000)
  }
  assert.equal(a.reworkPct, node === 'R12' ? 0 : 100)
  assert.equal(b.reworkPct, node === 'O04' ? 0 : 100)
  assert.equal(a.costFen, node === 'R12' ? 600 : 1200)
  assert.equal(b.costFen, node === 'O04' ? 600 : 1200)
  if (node === 'R12') {
    assert.equal(t.result.advice, 'rollback')
    assert.ok(t.result.paused && !t.result.safeToGrow)
  }
  console.log(
    'PASS paired outcomes',
    node,
    t.result.advice,
    'seconds',
    a.seconds,
    b.seconds,
    'rework',
    a.reworkPct,
    b.reworkPct,
    'review fee',
    a.costFen,
    b.costFen,
  )
}
function planStep(node, t) {
  return node === 'O04' && t.result.safeToGrow ? 'expand' : node === 'O09' ? 'revise' : 'rollback'
}
async function request(d, node, space) {
  const r = item(d, node),
    t = r.trial
  if (!t || t.pending || t.phase > 1) return d
  const step = planStep(node, t)
  const data = {
    action: 'requestTrial',
    id: r.id,
    trial: t.id,
    request: crypto.randomUUID(),
    step: 'expand',
    percent: 75,
    stamp: t.stamp,
    reason: '演练，核对本次调整',
    cursor: d.cursor,
  }
  if (!t.result.safeToGrow) await send(space, data, 409)
  else await send(space, { ...data, stamp: '0'.repeat(64) }, 409)
  const c = await open(r)
  await click(c, '调整试用')
  await get(c, '下一步').selectOption(step)
  if (step === 'expand') await get(c, '扩大至').fill('75')
  await get(c, '调整原因').fill(
    {
      expand: '演练，核实两组差异后增加试用比例。',
      revise: '演练，核对仍需退回的节点并修订。',
      rollback: '演练，恢复已核对的原版并保留历史。',
    }[step],
  )
  const next = await doAction('requestTrial', () => click(c, '提交试用决定'))
  const current = item(next, node).trial
  assert.equal(current.pending.action, step)
  assert.equal(current.phase, 1)
  assert.equal(current.percent, 50)
  assert.equal(current.pending.canReview, false)
  await send(
    space,
    {
      action: 'decideTrial',
      id: r.id,
      trial: t.id,
      request: current.pending.id,
      step: 'approve',
      note: '拒绝自审',
      stamp: current.stamp,
      cursor: next.cursor,
    },
    403,
  )
  return next
}
async function approve(d, node, space) {
  const r = item(d, node),
    t = r.trial
  if (!t?.pending) return d
  assert.equal(t.pending.action, planStep(node, t))
  assert.ok(t.pending.canReview && !t.pending.stale)
  const c = await open(r)
  await send(
    space,
    {
      action: 'decideTrial',
      id: r.id,
      trial: t.id,
      request: t.pending.id,
      step: 'approve',
      note: '拒绝过时结果',
      stamp: '0'.repeat(64),
      cursor: d.cursor,
    },
    409,
  )
  await get(c, '试用审核意见').fill('独立审核演练，已复核试用范围和样本结果。')
  const updated = await doAction('decideTrial', () => click(c, '确认执行试用决定'))
  const x = item(updated, node)
  const saved = x.trial ?? x.pastTrials[0]
  assert.equal(saved.history[0].action, t.pending.action)
  assert.equal(saved.history[0].state, 'approved')
  assert.deepEqual(saved.history[0].comparison, t.result.all)
  if (t.pending.action === 'expand') {
    assert.equal(x.trial.result.safeToGrow, false)
    assert.equal(x.trial.percent, 75)
    assert.equal(x.trial.phase, 2)
  } else {
    assert.ok(!x.trial)
    assert.equal(x.versions[0].number, t.version + 1)
    assert.equal(x.guidance, t.original)
  }
  console.log('PASS independent decision', node, t.pending.action)
  return updated
}

async function verify(d) {
  assert.ok(process.argv.includes('--verify'))
  for (const n of [1, 2]) {
    const { checks } = JSON.parse(await readFile('.local/trial29-' + n + '-recovery-verified.json'))
    assert.ok(checks.length === 6 && checks.every((x) => x.adopted && x.delivery === 'accept'))
  }
  const rows = Object.keys(ids)
  const fresh = rows.every((node) => item(d, node).trial?.canRequest && item(d, node).trial.phase === 1)
  if (fresh) {
    const answer = ws.locator('.kg-ai')
    await answer.filter({ hasText: /AI 已为|暂不可用/ }).waitFor({ timeout: 99000 })
    if (!(await answer.innerText()).includes('AI 已为 3 条知识')) {
      const tokens = reports(d).map((r) => r.token)
      const extra = await send(main, { action: 'refineRevision', tokens, cursor: d.cursor })
      assert.equal(extra.memory.governance.advice.length, 3)
    }
    console.log('PASS AI evaluated three trial comparisons')
  }
  for (const node of rows) {
    const r = item(d, node),
      t = r.trial ?? r.pastTrials[0]
    summary(t, node)
    if (!r.trial) {
      assert.equal(t.history[0].state, 'approved')
      assert.equal(r.guidance, t.original)
      if (t.state === 'revise') {
        assert.equal(r.revisionDraft, t.wording)
        const c = await open(r)
        await click(c, '继续修订试用版')
        assert.equal(await get(c, '修订内容').inputValue(), t.wording)
        await click(c, '取消')
        await c.locator(':scope > summary').click()
        console.log('PASS original restored and rejected wording returned to editor')
      }
      continue
    }
    const c = await open(r)
    const table = c.getByLabel('知识试用对照', { exact: true })
    if (t.phase > 1) {
      assert.equal(t.percent, 75)
      assert.equal(t.result.stage.all.variant.cases, 0)
      assert.equal(t.result.advice, 'wait')
      assert.ok(!t.result.safeToGrow)
      await send(
        main,
        {
          action: 'requestTrial',
          step: 'expand',
          percent: 80,
          request: crypto.randomUUID(),
          id: r.id,
          trial: t.id,
          stamp: t.stamp,
          reason: '拒绝复用上阶段的样本',
          cursor: d.cursor,
        },
        409,
      )
      await table.getByText('查看各阶段累计', { exact: true }).click()
      await sizes('expanded')
      console.log('PASS new phase requires new evidence before any further expansion')
    }
    for (const k of ['native', 'agent', 'all']) {
      await get(table, '按入口查看试用').selectOption(k)
      assert.match(await table.innerText(), k === 'all' ? /已分组 4 案/ : /已分组 2 案/)
    }
    if (node === 'R12') await sizes('outcomes')
    await c.locator(':scope > summary').click()
  }
  for (const node of rows) d = await request(d, node, main)
  await role('reviewer')
  d = await ask('查看知识实验审核')
  for (const node of rows) d = await approve(d, node, main)
  await role('operator')
  const ordinary = await ask('知识实验')
  assert.equal(ordinary.memory.governance, undefined)
  for (const node of rows) {
    const x = item(d, node),
      t = x.trial ?? x.pastTrials[0]
    assert.equal(ordinary.memory.items.find((note) => note.id === x.id).guidance, t.original)
  }
  const r = item(d, 'O04'),
    foreign = r.trial ?? r.pastTrials[0]
  const command = {
    action: 'requestTrial',
    id: r.id,
    trial: foreign.id,
    request: crypto.randomUUID(),
    step: 'rollback',
    reason: '验证企业隔离',
    stamp: foreign.stamp,
  }
  await send(main, { ...command, cursor: ordinary.cursor }, 403)
  await role('owner')
  const a = await desk(main)
  await changeSpace(plant)
  let other = await ask('查看知识实验', true)
  assert.equal(reports(other).length, 1)
  assert.doesNotMatch(JSON.stringify(other), /D101[012]-L1|承运商退件|分摊批次号|支付流水号/)
  assert.doesNotMatch(JSON.stringify(a), /包装机归属|A100|一号车间/)
  await send(plant, { ...command, cursor: a.cursor }, 409)
  await send(plant, { ...command, cursor: other.cursor }, 403)
  other = await launch(other, ['factory'], plant)
  other = await ask('知识实验', true)
  const machine = item(other, 'factory')
  const trial = machine.trial ?? machine.pastTrials[0]
  assert.equal(trial.plan.scenario, null)
  assert.equal(trial.result.all.control.cases, 0)
  assert.equal(trial.result.all.variant.contributionFen, null)
  if (machine.trial) {
    await open(machine)
    await shot('factory', 390)
    await p.setViewportSize({ width: 1400, height: 1060 })
  }
  other = await request(other, 'factory', plant)
  await role('reviewer')
  other = await ask('查看知识实验')
  await send(
    plant,
    {
      ...command,
      action: 'decideTrial',
      step: 'approve',
      reason: undefined,
      note: '不可跨企业审核',
      cursor: other.cursor,
    },
    403,
  )
  other = await approve(other, 'factory', plant)
  assert.equal(item(other, 'factory').pastTrials[0].state, 'rollback')
  await role('operator')
  const x = await ask('企业知识')
  assert.ok(!x.memory.governance)
  assert.ok(x.memory.items.some((i) => i.guidance === trial.original))
  assert.doesNotMatch(JSON.stringify(x), /退货运单号|支付流水号|分摊批次号/)
  console.log('PASS factory independent trial and rollback, cross-company and operator denials')
}

// Opt-in. Uses only the isolated two-company synthetic fixture and simulated roles.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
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
  changeSpace,
  specific,
  by,
} from './knowledge-browser.mjs'
const s = 'haohu',
  plant = 'plant25'
const command = (d, x, status, target = s) => api(target, 'workspace', { ...x, cursor: d.cursor }, status)
const goal = (d, metric = 'rework') => d.goals.items.find((g) => g.spec.metric === metric)
const prompt = '未来30天把三个场景的返工率降至0%，保持每案经营贡献不下降，每天巡检，每周复盘'
const review = { step: 'approve', note: '演练核对范围与基线，仅授权巡检和建议。' }
const wait = async (space, metric, ready) => {
  for (let i = 0; i < 145; i++) {
    const d = await desk(space),
      g = goal(d, metric)
    assert.notEqual(g.stage, 'blocked', g.issue)
    if (ready(g)) return d
    await p.waitForTimeout(1000)
  }
  throw Error('巡检未按期完成')
}
async function launch(lab) {
  let d = await desk(s)
  assert.equal(d.memory.governance.operations.windows[1].total.cases, 60)
  if (!goal(d)) {
    d = await command(d, { action: 'ask', question: prompt })
    const draft = d.goals.preview
    assert.ok(draft, d.goals.hint)
    assert.equal(draft.baseline.n, 60)
    assert.equal(draft.baseline.source, 'synthetic')
    assert.equal(draft.spec.protect, true)
    assert.equal(draft.baseline.segments.length, 3)
    assert.ok(draft.baseline.segments.every((v) => v.steps.length === 3))
    d = await command(d, { action: 'submitGoal', id: randomUUID(), token: draft.token })
  }
  let g = goal(d)
  if (g.stage === 'pending') {
    const approve = { action: 'decideGoal', ...review, id: g.id, revision: g.revision }
    await command(d, approve, 403)
    const select = async (key) => {
      const { role, post } = lab.access.choices.find((a) => a.key === key)
      await api(s, 'identity', { profile: key, role, post })
    }
    await select('reviewer')
    await command(await desk(s), approve)
    await select('owner')
  }
  g = goal(await wait(s, 'rework', (r) => !!r.checks.length))
  assert.equal(g.checks[0].signal, 'waiting')
  console.log('PASS reviewed target, 60 baseline, three routed segments, waiting for new cases')
}
const panel = ws.getByLabel('目标管理', { exact: true })
const click = (c, name) => specific(c, name).click()
async function sizes(tag) {
  for (const width of [1400, 768, 390, 360]) await shot(tag, width)
  await p.setViewportSize({ width: 1400, height: 1060 })
}
async function show() {
  const ready = action('status')
  await p.goto(origin + '/#center')
  await ready
  await p.locator('.ws-drawer').waitFor()
}
const tab = async (name) => panel.locator('.goal-tabs button').filter({ hasText: name }).click()
const planRow = async (name) => {
  await tab('实验协作')
  const row = panel.locator('details.goal-plan').filter({ hasText: name }).first()
  if (!(await row.evaluate((el) => el.open))) await row.locator(':scope>summary').click()
  return row
}
async function approve(d, metric, name) {
  const g = goal(d, metric),
    item = g.plans.find((t) => t.proposal.name === name)
  if (item.stage !== 'pending') return d
  assert.ok(item.canReview)
  const c = await planRow(name)
  await c.getByLabel('处理意见', { exact: true }).fill('模拟审批，只允许核对及交接')
  return doAction('goalPlan', () => click(c, '批准协作'))
}
async function complete(name) {
  const c = await planRow(name)
  await c.getByLabel('执行反馈', { exact: true }).fill('已核对原始依据，等待系统重新读取结果')
  return doAction('goalPlan', () => click(c, '提交反馈并回读'))
}
async function verify(lab) {
  const { checks } = JSON.parse(await readFile('.local/goals31-recovery-verified.json'))
  assert.equal(checks.length, 6)
  assert.ok(
    checks.every(
      (c) => c.delivery === 'accept' && lab.runs.some((x) => x.id === c.id && x.source_mode === 'synthetic'),
    ),
  )
  await show()
  let d = await ask('目标与巡检', true)
  if (!goal(d).checks.some((c) => c.recap) && !goal(d).busy)
    d = await doAction('scanGoal', () => click(panel, '生成复盘'))
  d = await wait(s, 'rework', (g) => !g.busy && g.checks.some((c) => c.recap))
  const first = goal(d),
    signed = first.checks.find((c) => c.recap)
  assert.equal(signed.reading.n, 6)
  assert.deepEqual([signed.reading.native, signed.reading.agent], [3, 3])
  assert.ok(signed.reading.segments.every((x) => x.n === 2 && x.native === 1 && x.agent === 1))
  assert.equal(signed.signal, 'behind')
  assert.equal(Math.round(signed.reading.average * 600), 149000)
  assert.equal(d.memory.governance.operations.windows[1].total.cases, 66)
  const items = first.plans.filter((p) => p.stage !== 'superseded')
  assert.equal(items.length, 3)
  assert.equal(new Set(items.map((p) => p.segment)).size, 3)
  console.log(
    'PASS post-approval cohort, reports, plans',
    signed.reading.value,
    items.map((x) => x.proposal.source),
  )
  d = await ask('目标与巡检', true)
  await tab('目标进度')
  await sizes('center')
  await tab('复盘报告')
  await panel
    .getByText(/不作因果归因/)
    .first()
    .waitFor()
  await p.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await panel.locator('.goal-arc').evaluate((x) => getComputedStyle(x).animationName), 'none')
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  const foreign = {
    action: 'goalPlan',
    goal: first.id,
    id: items[0].id,
    revision: items[0].revision,
    step: 'approve',
    note: '越权操作应拒绝',
  }
  if (items[0].stage === 'pending') await command(d, foreign, 403)
  await role('reviewer')
  d = await ask('目标与巡检')
  for (const item of items) d = await approve(d, 'rework', item.proposal.name)
  console.log('PASS independent approval of handoffs, original trials untouched')
  await role('operator')
  const op = await ask('查看经营目标')
  assert.equal(op.goals, undefined)
  assert.equal(op.memory.governance, undefined)
  await command(op, foreign, 403)
  await api(s, 'objective-tasks', { action: 'list' }, 403)
  let post = 'operator'
  const select = async (key) => {
    if (key === post) return
    const switched = p.waitForResponse((r) => r.url().includes('/api/identity?'))
    await by('切换演练身份').selectOption(key)
    assert.equal((await switched).status(), 200)
    await p.waitForFunction((k) => document.querySelector('[aria-label=切换演练身份]')?.value === k, key)
    post = key
  }
  for (const key of ['logistics', 'care', 'finance']) {
    await select(key)
    for (let i = 0; i < 6; i++) {
      const list = await api(s, 'objective-tasks', { action: 'list' })
      assert.doesNotMatch(JSON.stringify(list), /baseline|contribution|average|复盘|248\.33|返工率/)
      const task = list[0]
      if (!task) break
      const c = p
        .locator('.goal-work details')
        .filter({ hasText: task.work })
        .filter({ hasText: task.title })
        .first()
      await c.locator('summary').click()
      await c.getByLabel('岗位核对意见').fill('演练核对本入口样本，保留原分组')
      const receipt = p.waitForResponse(
        (r) => r.url().includes('/api/objective-tasks?') && r.request().postDataJSON().action === 'complete',
      )
      await click(c, '确认交接')
      assert.equal((await receipt).status(), 200)
      await api(
        s,
        'objective-tasks',
        { action: 'complete', id: task.id, goal: task.goal, revision: task.revision, note: '重复交接必须拒绝' },
        task.work.startsWith('退货物流') || task.entry === 'agent' ? 403 : 409,
      )
      console.log('PASS scoped post', key, task.entry)
    }
  }
  await select('owner')
  await p.goto(origin + '/#center')
  await p.locator('.ws-drawer').waitFor()
  d = await ask('目标与巡检', true)
  for (const plan of goal(d).plans.filter((x) => x.stage === 'working')) {
    assert.equal(plan.completed.length, 2)
    assert.equal(plan.canAct, true)
    d = await complete(plan.proposal.name)
  }
  d = await wait(s, 'rework', (g) => !g.busy)
  assert.equal(goal(d).plans.filter((t) => t.stage === 'measuring' && t.completed.length === 3).length, 3)
  console.log('PASS six post receipts and three coordinator acknowledgements with fresh readback')
  const target = d.memory.governance.reports.find((r) => r.scenario === 'D1012-L1')
  const cost = items.find((x) => x.segment === target.id)
  if (!target.trial) {
    if (!target.change) {
      const c = await planRow(cost.proposal.name)
      await c.locator('details.kg-record>summary').click()
      await click(c, '核对实验方案')
      assert.equal(await c.getByLabel('新版案件比例').inputValue(), '20')
      d = await doAction('proposeRevision', () => click(c, '提交试用审核'))
      assert.ok(d.memory.governance.reports.find((r) => r.id === cost.segment).change)
    }
    await role('reviewer')
    await ask('目标与巡检')
    const c = await planRow(cost.proposal.name)
    await c.locator('details.kg-record>summary').click()
    await c.getByLabel('修订审核意见').fill('确认隔离演练的分组与样本门槛')
    d = await doAction('reviewRevision', () => click(c, '确认开始试用'))
    assert.equal(d.memory.governance.reports.find((r) => r.id === cost.segment).trial.percent, 20)
    console.log('PASS separate review of the new 20% knowledge trial')
    await role('owner')
  }
  const main = await desk(s)
  await changeSpace(plant)
  const none = await ask('30天内把返工率降至5%', true)
  assert.equal(none.goals.preview, undefined)
  assert.match(none.goals.hint, /签收/)
  assert.equal(none.memory.governance.operations.source, 'empty')
  assert.doesNotMatch(JSON.stringify(none.goals), /D101[012]|分摊|退款|物流|248\.33/)
  await command(main, foreign, 409, plant)
  await command(none, foreign, 403, plant)
  await manufacturing(main, foreign)
}

async function manufacturing(main, foreign) {
  const find = (d) => goal(d, 'evidence')
  let d = await desk(plant)
  if (!find(d)) {
    d = await ask('30天内将资料覆盖率提升至100%，每天巡检，每周复盘', true)
    assert.equal(d.goals.preview.baseline.value, 50)
    await sizes('factory-preview')
    d = await doAction('submitGoal', () => click(panel, '提交目标审核'))
  }
  if (find(d).stage === 'pending') {
    await role('reviewer')
    await ask('本体目标')
    await command(await desk(plant), foreign, 403, plant)
    await panel.getByLabel('处理意见', { exact: true }).first().fill('核对设备与车间两类记录')
    d = await doAction('decideGoal', () => click(panel, '审核通过并启动'))
    await role('owner')
  }
  d = await wait(plant, 'evidence', (g) => !g.busy && !!g.plans.length)
  const original = find(d),
    plan = original.plans[0]
  assert.equal(original.baseline.n, 2)
  assert.equal(original.baseline.value, 50)
  assert.match(plan.proposal.name, /车间/)
  assert.equal(plan.proposal.steps.length, 1)
  console.log('PASS graph-only plan', plan.proposal.source)
  await role('reviewer')
  d = await ask('本体目标')
  d = await approve(d, 'evidence', plan.proposal.name)
  await role('owner')
  let a = await state(plant)
  if (!a.sources.some((x) => x.ref === 'WORKSHOP-31')) {
    await ask('为一号车间 W21 补充资料', true)
    await click(ws, '填写资料')
    const dialog = p.locator('dialog[open]')
    for (const [k, value] of Object.entries({
      'prop.city': '杭州',
      title: '演练车间登记表',
      ref: 'WORKSHOP-31',
      locator: '第 3 行',
      excerpt: '一号车间 W21 所在城市为杭州，隔离演练。',
    })) {
      await dialog.locator('[name="' + k + '"]').fill(value)
    }
    await click(dialog, '提交资料')
    await ws.getByText('已提交，等待资料审核。').waitFor()
  }
  a = await state(plant)
  if (a.sources.find((t) => t.ref === 'WORKSHOP-31').state !== 'published') {
    d = await ask('目标与巡检', true)
    assert.equal(find(d).checks[0].reading.value, 50)
    await role('reviewer')
    await ask('审核资料')
    await ws.locator('tbody tr').filter({ hasText: 'WORKSHOP-31' }).getByRole('button').click()
    const dialog = p.locator('dialog[open]')
    await dialog.locator('[name=reason]').fill('演练审核车间登记资料')
    await click(dialog, '审核发布')
    await ws.getByText('资料状态已更新。').waitFor()
    await role('owner')
  }
  d = await ask('目标与巡检', true)
  if (find(d).plans[0].canAct) await complete(plan.proposal.name)
  d = await wait(plant, 'evidence', (g) => !g.busy && g.checks[0].reading.value === 100)
  assert.equal(find(d).checks[0].signal, 'met')
  if (!find(d).checks[0].recap) {
    await ask('目标与巡检', true)
    await tab('目标进度')
    await doAction('scanGoal', () => click(panel, '生成复盘'))
  }
  d = await wait(plant, 'evidence', (g) => !g.busy && !!g.checks[0].recap)
  assert.match(find(d).checks[0].recap.headline, /达到目标/)
  await command(d, foreign, 403, plant)
  const deny = { action: 'scanGoal', id: original.id, revision: find(d).revision, report: true }
  await command(main, deny, 403)
  assert.doesNotMatch(JSON.stringify(d.goals), /分摊|D101[012]|退款|物流|248\.33/)
  assert.doesNotMatch(JSON.stringify((await desk(s)).goals), /设备|车间|WORKSHOP-31/)
  await role('manager')
  const manager = await ask('查看复盘报告')
  assert.equal(find(manager).checks[0].reading.value, 100)
  await command(manager, deny, 403, plant)
  await tab('目标进度')
  await sizes('factory')
  await role('operator')
  const user = await ask('查看复盘报告')
  assert.equal(user.goals, undefined)
  assert.equal(user.memory.governance, undefined)
  await command(user, deny, 403, plant)
  console.log(
    'PASS factory evidence 50 → 100 after publication, manager read only, restricted role and foreign goals denied',
  )
}

try {
  const lab = await state(s),
    factory = await state(plant)
  assert.equal(lab.integration.name, '皓湖电商 · 本体隔离联调')
  assert.equal(lab.access.mode, 'local_implicit')
  assert.ok(lab.integration.online && !lab.runs.some((x) => ['running', 'waiting', 'need'].includes(x.state)))
  assert.equal(factory.space.title, '长青制造 · 关联维护演练')
  assert.equal(factory.access.mode, 'local_implicit')
  if (process.argv.includes('--launch')) await launch(lab)
  else if (process.argv.includes('--verify')) await verify(lab)
  else if (process.argv.includes('--track')) await track(lab)
  else throw Error('Choose --launch, --verify or --track')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

async function track(lab) {
  const { checks } = JSON.parse(await readFile('.local/goals31-followup-recovery-verified.json'))
  assert.equal(checks.length, 6)
  assert.ok(
    checks.every(
      (c) => c.delivery === 'accept' && lab.runs.some((x) => x.id === c.id && x.source_mode === 'synthetic'),
    ),
  )
  await show()
  const shortcut = p.locator('.goal-link')
  await shortcut.waitFor()
  assert.equal(
    await shortcut.locator('strong').evaluate((el) => getComputedStyle(el).color),
    'rgb(251, 246, 230)',
  )
  let d = await doAction('ask', () => shortcut.click())
  await tab('目标进度')
  const g = goal(d)
  assert.equal(g.baseline.n, 60)
  assert.equal(d.memory.governance.operations.windows[1].total.cases, 72)
  assert.equal(g.plans.filter((p) => p.stage === 'measuring').length, 3)
  if (!g.busy && !(g.checks[0].recap && g.checks[0].reading.n === 12))
    await doAction('scanGoal', () => click(panel, '生成复盘'))
  d = await wait(s, 'rework', (x) => !x.busy && x.checks[0].recap && x.checks[0].reading.n === 12)
  const current = goal(d).checks[0]
  const follow = current.reading.segments.map((x) => x.follow)
  assert.ok(follow.every((x) => x && x.native === 1 && x.agent === 1 && x.n === 2))
  assert.ok(current.reading.segments.every((x) => x.trial))
  assert.equal(Math.round(current.reading.average * 1200), 298000)
  assert.ok(goal(d).checks.some((c) => c.recap && c.reading.n === 6))
  console.log(
    'PASS 60 baseline, 12 after activation, 6 new receipts after handoff',
    current.reading.value,
    follow.map((x) => x.value),
  )
  await ask('查看经营复盘报告', true)
  await tab('复盘报告')
  await panel
    .getByText(/最近交接后 2 案/)
    .first()
    .waitFor()
  await sizes('report')
  await tab('实验协作')
  await panel
    .getByText(/交接后 · 原生 1 件/)
    .first()
    .waitFor()
  await sizes('plans')
  await tab('目标进度')
  await sizes('tracking')
  const separate = await desk(plant)
  assert.equal(goal(separate, 'evidence').checks[0].reading.value, 100)
  assert.equal(separate.memory.governance.operations.source, 'empty')
  assert.doesNotMatch(JSON.stringify(separate.goals), /D101[012]|成本分摊|退款到账|退货物流/)
}

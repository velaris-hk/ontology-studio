// A separate fixture DB. Only synthetic requirements for the opt-in model check.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39852)
assert.notEqual(origin, 'http://127.0.0.1:39850')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
const background = process.env.STUDIO_AUTONOMY === '1'
const useModel = process.env.STUDIO_MARKET_AI === '1'
p.setDefaultTimeout(useModel ? 100000 : 9000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('dialog', (d) => d.accept())
const marker = randomUUID().slice(0, 8)
const state = async (s) => (await p.request.get(origin + '/api/state?space=' + s)).json()
async function send(s, body, code = 200, path = 'modules') {
  const res = await p.request.post(origin + '/api/' + path + '?space=' + s, { data: body, headers: { origin } })
  const result = await res.json()
  assert.equal(res.status(), code, [path, body.action, result.error].join(' '))
  return result
}
const pick = (name, v) => p.getByLabel(name, { exact: true }).selectOption(v)
const ui = p.locator('.launch')
const click = (name) => ui.getByRole('button', { name, exact: true }).click()
const waitFor = async (text) => {
  await ui.getByText(text, { exact: false }).first().waitFor()
}
const fc = p.locator('dialog.fc')
const button = (name) => fc.getByRole('button', { name, exact: true })
const press = (name) => button(name).click()
const label = (name) => fc.getByLabel(name, { exact: true })
const see = async (name) => fc.getByText(name, { exact: false }).first().waitFor()
const status = (s) => send(s, { action: 'status' }, 200, 'compositions')
const screen = async (name) => {
  for (const width of [1440, 768, 390, 360]) {
    await p.setViewportSize({ width, height: 850 })
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    assert.ok(
      await fc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1),
      name + ' overflow ' + width,
    )
    if (width === 1440 || width === 390)
      await p.screenshot({
        path: '.local/screens/market-' + name + '-' + width + '.png',
        animations: 'disabled',
      })
  }
  await p.setViewportSize({ width: 1440, height: 900 })
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/#center')
  assert.equal((await state('studio')).access.mode, 'demo')
  const custom = 'market-' + marker
  await pick('切换工作区', '+')
  await p.locator('dialog [name=title]').fill('云帆研究院')
  await p.locator('dialog [name=id]').fill(custom)
  await p.locator('dialog [name=sandboxReview]').check()
  await p.locator('dialog').getByRole('button', { name: '新建工作区', exact: true }).click()
  await p.waitForFunction((id) => document.querySelector('[aria-label=切换工作区]')?.value === id, custom)
  await waitFor('生成预览')
  const switchTo = async (role) => {
    await pick('切换演练身份', role)
    await ui
      .getByRole('button', { name: '技术模块', exact: true })
      .waitFor({ state: role === 'owner' ? 'visible' : 'hidden' })
    await ui.getByRole('button', { name: role === 'owner' ? '智能编排' : '能力市场', exact: true }).waitFor()
  }
  const certify = async (upgrade) => {
    await click('智能编排')
    await press('能力市场')
    await press('开发者中心')
    if (!upgrade) {
      await press('在线沙箱')
      await press('行业包示例')
      await press('运行沙箱')
      await see('沙箱结果')
      await screen('sandbox')
      await press('版本认证')
    }
    await press('检查 资料完整度 ' + (upgrade ? '1.1.0' : '1.0.0'))
    await press('兼容性测试')
    await see('沙箱结果')
    if (upgrade) {
      await see('1 个已发布编排')
      await screen('upgrade')
    }
    await press('提交认证')
    await see('认证申请已提交')
    await press('关闭编排')
    await switchTo('reviewer')
    await click('能力市场')
    await press('开发者中心')
    await label('认证意见').fill('版本、样本和影响范围已确认')
    await press('通过认证')
    await see('版本已认证')
    await press('关闭编排')
    await switchTo('owner')
    console.log('PASS isolated sandbox and certificate', upgrade ? 'upgrade' : 'first version')
  }
  const install = async (upgrade) => {
    if (background) await certify(upgrade)
    if (upgrade) {
      await click('能力编排')
      await press('能力市场')
      await press('查看 资料完整度')
    } else {
      await click('智能编排')
      await label('编排需求').fill('使用资料完整度检查这两份表格')
      await press('查看「资料完整度」')
      await fc.locator('.mk-info h3').filter({ hasText: '资料完整度' }).waitFor()
    }
    if (!upgrade) {
      const old = await fc.locator('.mk-info option').filter({ hasText: '1.0.0' }).getAttribute('value')
      await pick('发行版本', old)
      await screen('catalog')
    }
    await press(upgrade ? '申请升级' : '申请安装')
    await see('等待另一位审核人')
    await press('关闭编排')
    await switchTo('reviewer')
    await click('能力市场')
    await label('安装审核意见').fill('核对版本、企业授权和影响范围')
    await press('通过并安装')
    await see('已安装，可在编排中使用')
    await press('关闭编排')
    await switchTo('owner')
  }
  await install(false)
  await click('智能编排')
  const request = '请从资料建立设备与车间的关联，检查资料完整度和关联覆盖，告警上限 3 条。'
  await label('编排需求').fill(background ? '检查资料完整度，告警上限 0 条，超过 3 条告警就停止' : request)
  await label('智能编排资料').setInputFiles([
    {
      name: '设备.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('编号,型号,车间编号\nY1,测试型,T1\nY2,测试型,T1'),
    },
    { name: '车间.csv', mimeType: 'text/csv', buffer: Buffer.from('编号,名称\nT1,试制车间') },
  ])
  await fc.getByLabel(/保留图谱候选/).check()
  if (background) {
    await fc.getByLabel(/后台自主实施/).check()
    await press('提交后台任务')
    await see('请确认业务要求')
    await screen('question')
    await press('人工接管')
    await see('已停止自动处理')
    await press('载入原要求')
    await p.waitForFunction(() =>
      document.querySelector('[aria-label=补充完整需求]')?.value.includes('告警上限 0'),
    )
    await label('补充完整需求').fill(request)
    await press('按新要求继续')
    await press('关闭编排')
    await p.goto('about:blank')
    let task
    for (let i = 0; i < (useModel ? 170 : 35); i++) {
      task = (await send(custom, { action: 'status' }, 200, 'flow-tasks')).tasks[0]
      if (!['queued', 'running'].includes(task.state)) break
      await new Promise((r) => setTimeout(r, 600))
    }
    assert.equal(task?.state, 'ready', task?.note)
    assert.equal(task.completed, task.total)
    assert.equal((await send('studio', { action: 'status' }, 200, 'flow-tasks')).tasks.length, 0)
    await p.goto(origin + '/#center')
    if ((await p.locator('[aria-label=切换工作区]').inputValue()) !== custom) await pick('切换工作区', custom)
    await waitFor('生成预览')
    await click('智能编排')
    await press('实施运营')
    await see('试跑完成')
    await screen('tasks')
    await press('查看调用链')
    await see('调用明细')
    await see(task.trace_id)
    await press('返回')
    await press('查看编排')
    await see('变更影响')
    console.log('PASS question, takeover, leave page, background completion, scoped reload and handoff')
  } else {
    await screen('planner')
    await press('生成并试跑')
    await see('已生成并试跑')
  }
  const draft = (await status(custom)).editions[0]
  assert.equal(draft.prepared, true)
  assert.equal(draft.trial.state, 'done')
  assert.equal(draft.planning.impact.records, 3)
  assert.equal(draft.planning.impact.links, 1)
  assert.equal(draft.planning.impact.types, 2)
  assert.ok(draft.graph.nodes.some((n) => n.use.startsWith('addon-')))
  if (useModel) assert.match(draft.planning.engine, /gemini/i)
  console.log('PASS blank workspace', draft.planning.engine, '3 records, 1 link type, trial and impact')
  if (!background) await press('关闭提示')
  await screen(background ? 'background-impact' : 'impact')
  await press('提交审核')
  await see('请由另一位审核人处理')
  await press('关闭编排')
  await switchTo('reviewer')
  await click('能力编排')
  await press('审核编排')
  await label('编排审核意见').fill('确认生成结果及独立安装审批范围')
  await press('通过并发布')
  await see('编排已发布')
  await press('关闭编排')
  await switchTo('owner')
  await install(true)
  assert.equal((await status(custom)).editions.find((e) => e.id === draft.id).stale, false)
  await click('能力编排')
  await press('使用已审候选')
  await fc.waitFor({ state: 'hidden' })
  await waitFor('提交审核')
  const preview = await send(custom, { action: 'status' })
  assert.equal(preview.record.body.composition.run, draft.trial.id)
  assert.equal((await state(custom)).objects.length, 0)
  await click('提交审核')
  await waitFor('请由另一位')
  await switchTo('reviewer')
  await waitFor('通过并发布')
  await p.getByLabel('审核意见', { exact: true }).first().fill('完整核对候选与来源')
  await click('通过并发布')
  await waitFor('本体和资料已发布')
  const current = await state(custom)
  assert.equal(current.objects.length, 3)
  assert.equal(current.links.length, 2)
  await switchTo('owner')
  const apps = await send(custom, { action: 'status' }, 200, 'market')
  assert.equal(apps.items.filter((i) => i.installed).length, 2)
  assert.equal(
    (await send('studio', { action: 'status' }, 200, 'market')).items.filter((i) => i.installed).length,
    0,
  )
  const versions = (await status(custom)).capabilities
    .filter((c) => c.key.startsWith('addon-'))
    .map((c) => c.version)
    .sort()
  assert.deepEqual(versions, ['1.0.0', '1.1.0'])
  if (background) {
    await click('智能编排')
    await label('编排需求').fill('巡检已发布本体，检查结构完整性')
    if (useModel) await fc.getByLabel('模型规划', { exact: true }).uncheck()
    await press('生成并试跑')
    await see('已生成并试跑')
    await press('提交审核')
    await see('请由另一位审核人处理')
    const approve = async () => {
      await press('关闭编排')
      await switchTo('reviewer')
      await click('能力编排')
      await press('审核编排')
      await label('编排审核意见').fill('核对模块影响和执行范围')
      await press('通过并发布')
      await see('编排已发布')
      await press('关闭编排')
      await switchTo('owner')
    }
    await approve()
    await click('能力编排')
    await press('运行编排')
    await see('运行完成')
    await press('查看优化建议')
    await see('增加关联覆盖检查')
    await press('试跑并提交审核')
    await see('优化方案已试跑并提交独立审核')
    const pending = (await status(custom)).editions.find((e) => e.state === 'pending')
    assert.equal(pending.version, 2)
    assert.equal((await send(custom, { action: 'status' }, 200, 'flow-tasks')).tasks[0].state, 'approval')
    await approve()
    await click('智能编排')
    await press('实施运营')
    await see('已按审核版本执行')
    await press('运行优化')
    await see('实际效果')
    await screen('results')
    const published = (await status(custom)).editions.find((e) => e.id === pending.id && e.active)
    assert.equal(published.health.count, 1)
    assert.equal(published.health.failed, 0)
    assert.equal(published.optimization.source, 1)
    assert.equal(published.version, 2)
    console.log(
      'PASS runtime indicators, proposal trial, review gate, automatic execution, baseline comparison',
    )
    await press('关闭编排')
    await click('智能编排')
    await label('编排需求').fill('检查已发布本体结构完整性，巡检当前对象')
    if (useModel) await label('模型规划').uncheck()
    await press('生成并试跑')
    await see('已生成并试跑')
    await press('提交审核')
    await see('请由另一位审核人处理')
    await approve()
    await click('能力编排')
    await press('运行编排')
    await see('运行完成')
    await press('查看优化建议')
    await see('增加关联覆盖检查')
    await fc.getByText('持续巡检与灰度实验').click()
    await label('新版试用比例').selectOption('25')
    await label('每组最少运行次数').fill('1')
    await press('试跑并申请灰度')
    await see('分配 25% 运行请求给新版')
    await press('关闭编排')
    await switchTo('reviewer')
    await click('能力编排')
    await press('实施运营')
    await label('审核意见').fill('确认灰度范围和异常保护')
    await press('批准启动')
    await see('灰度中')
    await press('关闭编排')
    await switchTo('owner')
    const governance = async (s) => (await send(s, { action: 'status' }, 200, 'governance')).items
    const live = await governance(custom)
    const base = (await status(custom)).editions.find((v) => v.id === live[0].flow && v.active)
    for (let i = 0; i < 30 && !(await governance(custom))[0]?.checked; i++)
      await new Promise((res) => setTimeout(res, 500))
    for (let i = 0; i < 4; i++)
      await send(
        custom,
        { action: 'run', id: base.id, version: base.version, seal: base.seal, request: randomUUID() },
        200,
        'compositions',
      )
    const experiment = (await governance(custom))[0]
    assert.deepEqual(
      experiment.current.map((m) => m.n),
      [3, 1],
    )
    assert.ok(!(await governance('studio')).some((x) => x.id === experiment.id))
    await click('智能编排')
    await press('实施运营')
    await press('持续运营')
    await see('效果对照')
    await screen('experiment')
    await press('企业运行')
    await see('在线执行器')
    const runtime = (s) => send(s, { action: 'status' }, 200, 'runtime')
    const initial = await runtime(custom)
    assert.ok(initial.workers > 0 && initial.metrics.modules > 0 && initial.metrics.total > 0)
    if (process.env.STUDIO_REQUIRE_CONTAINER === '1') {
      assert.equal(initial.sandbox, 'container')
      assert.ok(initial.metrics.containers > 0)
    }
    assert.notEqual(
      await fc.locator('.rt-load').evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgba(0, 0, 0, 0)',
    )
    await screen('runtime')
    await fc.locator('[aria-label="最近调用"] button').first().click()
    await see('调用明细')
    await screen('trace')
    await send('studio', { action: 'status', trace: initial.traces[0].trace_id }, 404, 'runtime')
    await press('服务等级')
    await label('并发任务上限').fill('1')
    await label('每百万 Token（元）').fill('3')
    await label('每万次模块调用（元）').fill('1.25')
    await press('提交服务等级审核')
    await see('服务等级待审')
    assert.equal((await runtime(custom)).rules.slots, 2)
    await press('返回')
    await press('申请回滚')
    await see('待审核 · 回滚原版')
    await press('关闭编排')
    await switchTo('reviewer')
    await click('能力编排')
    await press('实施运营')
    await label('审核意见').fill('验证只恢复原版')
    await press('批准回滚原版')
    await see('已回滚')
    await press('企业运行')
    await press('服务等级 · 待审')
    await label('服务等级审核意见').fill('按本企业试运行服务等级与内部核算单价执行')
    await screen('service')
    await press('批准服务等级')
    await see('生效版本 V1')
    const active = await runtime(custom)
    assert.equal(active.rules.slots, 1)
    assert.equal(active.rules.callMicros, 125)
    assert.equal((await runtime('studio')).rules.slots, 2)
    assert.equal((await runtime('studio')).rules.callMicros, 0)
    console.log(
      'PASS runtime traces, independent service approval and blank workspace isolation',
      active.sandbox,
    )
    await press('关闭编排')
    await switchTo('owner')
    const priced = { action: 'run', id: base.id, version: base.version, seal: base.seal, request: randomUUID() }
    await send(custom, priced, 200, 'compositions')
    const charged = (await runtime(custom)).metrics
    assert.ok(charged.modules > active.metrics.modules)
    assert.equal(Number(charged.micros), (charged.modules - active.metrics.modules) * 125)
    await send(custom, priced, 200, 'compositions')
    assert.equal((await runtime(custom)).metrics.micros, charged.micros)
    assert.equal((await runtime('studio')).metrics.micros, '0')
    console.log('PASS reviewed module metering, retry charged once', charged.micros, 'microyuan')
    await click('智能编排')
    await press('能力市场')
    await press('开发者中心')
    await press('运行治理')
    await label('并发上限').fill('1')
    await label('上传资料').uncheck()
    await press('提交策略审核')
    await see('策略待审')
    await press('关闭编排')
    await switchTo('reviewer')
    await click('能力市场')
    await press('开发者中心')
    await press('运行治理')
    await label('审核意见').fill('仅接收方案包和本体结构，限制并发')
    await screen('quota')
    await press('批准策略')
    await see('最近审核意见')
    const items = async (s) => (await send(s, { action: 'status' }, 200, 'limits')).items
    assert.ok((await items(custom)).some((v) => v.rules.concurrent === 1 && !v.rules.uploads))
    assert.ok((await items('studio')).every((v) => v.rules.uploads))
    console.log('PASS governed canary, probes, separate reviewer, rollback, partner scope and isolated quotas')
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS reviewed upgrade with old release pinned, cross-tenant isolation, one upload and reviewed installation',
  )
} catch (e) {
  console.log((await fc.innerText({ timeout: 1000 }).catch(() => '')).slice(-420))
  await p.screenshot({ path: '.local/screens/market-failure.png', animations: 'disabled' })
  throw e
} finally {
  await browser.close()
}

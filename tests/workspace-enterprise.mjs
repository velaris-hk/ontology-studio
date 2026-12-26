// Four simulated roles. The opt-in lab pilot creates a new local sample space only.
import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const pilot = process.argv.includes('--pilot')
const origin = pilot ? 'http://127.0.0.1:39850' : 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39852)
if (!pilot) assert.notEqual(origin, 'http://127.0.0.1:39850')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1400, height: 960 }, locale: 'zh-CN' })
p.setDefaultTimeout(pilot ? 95000 : 15000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('dialog', (d) => d.accept())
const s = pilot ? 'plant25' : 'plant-' + randomUUID().slice(0, 8)
const state = async (space) => (await p.request.get(origin + '/api/state?space=' + space)).json()
const post = async (path, body = {}, space = s, expected = 200) => {
  const r = await p.request.post(origin + '/api/' + path + '?space=' + space, {
    data: body,
    headers: { origin },
  })
  const data = await r.json()
  assert.equal(r.status(), expected, path + ' ' + (data.error || ''))
  return data
}
const label = (name) => p.getByLabel(name, { exact: true })
const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
const role = async (key, labelText) => {
  const ready = p.waitForResponse(
    (r) => r.url().includes('/api/workspace?space=' + s) && r.request().postDataJSON().action === 'status',
  )
  await label('切换演练身份').selectOption(key)
  await ready
  if (labelText) await p.locator('.ws-heading').filter({ hasText: labelText }).waitFor()
  else await p.locator('.ws-drawer').waitFor()
}
const panel = p.locator('.ws-panel')
const ask = async (text) => {
  await label('业务提问').fill(text)
  const done = p.waitForResponse(
    (r) => r.url().includes('/api/workspace?space=' + s) && r.request().postDataJSON().action === 'ask',
  )
  await click('发送')
  assert.equal((await done).status(), 200)
  await panel.locator('.ws-user').filter({ hasText: text }).waitFor()
}
const screen = async (name) => {
  for (const width of [1400, 768, 390, 360]) {
    await p.setViewportSize({ width, height: 960 })
    await p.evaluate(() => document.fonts.ready)
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      name + ' overflow at ' + width,
    )
    if (width === 1400 || width === 390)
      await p.screenshot({ path: '.local/screens/desk-' + name + '-' + width + '.png', animations: 'disabled' })
  }
  await p.setViewportSize({ width: 1400, height: 960 })
}
try {
  await mkdir('.local/screens', { recursive: true })
  const host = await state('haohu')
  assert.equal(host.access.mode, pilot ? 'local_implicit' : 'demo')
  if (pilot) {
    assert.equal(host.integration.name, '皓湖电商 · 本体隔离联调')
    assert.ok(!host.workspaces.some((x) => x.id === s), 'This one-time pilot already exists. Keep its data.')
  }
  assert.equal(host.access.current.key, 'owner')
  const title = pilot ? '长青制造 · 关联维护演练' : '长青制造 · 生产设备'
  await post('workspaces', { id: s, title }, 'haohu')
  const cfg = await post('access/overview')
  cfg.policy.mappings.find((m) => m.member === cfg.self).profiles = ['owner', 'operator', 'manager', 'reviewer']
  await post('access/publish', { previous: cfg.version, policy: cfg.policy, reason: '独立企业岗位联调' })
  await post('model/publish', {
    seq: 0,
    note: '设备及车间',
    definition: {
      types: [
        {
          key: 'Device',
          label: '设备',
          fields: [{ key: 'no', label: '设备编号', type: 'string', required: true }],
        },
        {
          key: 'Room',
          label: '车间',
          fields: [{ key: 'city', label: '所在城市', type: 'string', required: false }],
        },
      ],
      links: [{ key: 'in_room', label: '所在车间', from: 'Device', to: 'Room' }],
    },
  })
  const a = await post('objects', { kind: 'Device', code: 'A100', title: '包装机', namespace: '长青' })
  const b = await post('objects', { kind: 'Room', code: 'W21', title: '一号车间', namespace: '长青' })
  await p.goto(origin + '/#center')
  const ready = p.waitForResponse(
    (r) => r.url().includes('/api/workspace?space=' + s) && r.request().postDataJSON().action === 'status',
  )
  await label('切换工作区').selectOption(s)
  assert.equal((await ready).status(), 200)
  await p.locator('.ws-drawer').waitFor()
  await label('业务需求').fill('为包装机 A100 补充资料')
  await click('发送')
  await label('资料对应的记录').waitFor()
  assert.equal(await label('资料对应的记录').inputValue(), a.id)
  await click('填写资料')
  const dialog = p.locator('dialog[open]')
  for (const [k, value] of Object.entries({
    'prop.no': 'A100',
    title: '设备验收清单',
    ref: 'RECORD-24',
    locator: '第 2 行',
    excerpt: '包装机设备编号 A100',
  })) {
    await dialog.locator('[name="' + k + '"]').fill(value)
  }
  await dialog.getByRole('button', { name: '提交资料', exact: true }).click()
  await panel.getByText('已提交，等待资料审核。').waitFor()
  await role('operator', '业务经办')
  await ask('查 A100 的依据')
  await panel.getByText(/没有找到可引用/).waitFor()
  assert.doesNotMatch(await panel.innerText(), /设备验收清单/)
  const beforeReview = await state(s)
  assert.deepEqual(beforeReview.sources, [])
  assert.deepEqual(beforeReview.facts, [])
  await role('reviewer', '审核人')
  await ask('审核资料')
  await panel.locator('tbody tr').filter({ hasText: 'RECORD-24' }).getByRole('button').click()
  await dialog.locator('[name=reason]').fill('核对设备清单')
  await dialog.getByRole('button', { name: '审核发布', exact: true }).click()
  await panel.getByText('资料状态已更新。').waitFor()
  console.log(
    'PASS submit and review business knowledge from the same conversation, no pending excerpt exposed',
  )
  await role('operator', '业务经办')
  await ask('查记录 A100')
  await panel.getByText('设备编号', { exact: true }).waitFor()
  await ask('查这条记录的依据')
  await panel.getByText(/设备验收清单/).waitFor()
  await p.reload()
  await panel.getByText(/设备验收清单/).waitFor()
  await post('center/founder', { action: 'status' }, s, 403)
  await ask('把包装机 A100 关联到一号车间 W21，依据设备交接单第 3 行')
  assert.equal(await label('要维护的记录').inputValue(), a.id)
  assert.equal(await label('关联方式').inputValue(), 'in_room')
  assert.equal(await label('关联到的记录').inputValue(), b.id)
  assert.equal(await label('业务依据').inputValue(), '设备交接单第 3 行')
  await click('预览影响')
  await panel.getByText(/新增 1 条关联/).waitFor()
  await screen('preview')
  await click('确认提交建议')
  await panel.getByText('待核对', { exact: true }).waitFor()
  assert.equal((await state(s)).links.length, 0)
  assert.equal(await label('本次处理意见').count(), 0)
  console.log('PASS business record, evidence, reload, impact preview and submission without graph mutation')
  await role('manager', '业务管理者')
  assert.doesNotMatch(await panel.innerText(), /设备验收清单/)
  await click('查缺失关联')
  await panel.getByText(/2 条尚未关联/).waitFor()
  await screen('manager')
  await ask('查看我的关联待办')
  await label('本次处理意见').fill('核对后确认只增加一个关联')
  await click('核对并送审')
  await panel.getByText('待审核', { exact: true }).waitFor()
  await role('reviewer', '审核人')
  await ask('哪些关联变更待我审核')
  await panel.getByText('待审核', { exact: true }).waitFor()
  await screen('review')
  await label('本次处理意见').fill('已核对设备编号和交接单')
  await click('审核通过')
  await panel.getByText('待发布', { exact: true }).waitFor()
  assert.equal((await state(s)).links.length, 0)
  console.log('PASS management quality analysis and separate review without early publish')
  await role('owner')
  await label('业务需求').fill('查看我的关联待办')
  await click('发送')
  await label('本次处理意见').fill('按审核结果发布关联')
  await click('确认发布关联')
  await panel.getByText('已发布', { exact: true }).waitFor()
  assert.equal((await state(s)).links.length, 1)
  await role('operator', '业务经办')
  await ask('查 A100 的关联')
  await panel.getByText(/包装机.*→.*一号车间/).waitFor()
  await screen('readback')
  if (!pilot) {
    await role('manager', '业务管理者')
    await ask('请记住：设备换班时先核对包装机 A100 的编号和车间。')
    await label('知识标题').fill('设备换班交接')
    assert.match(await label('处理建议').inputValue(), /包装机 A100/)
    await label('依据或出处').fill('交接规范第七条')
    await panel.getByRole('checkbox', { name: '建模管理员' }).uncheck()
    await click('确认并提交审核')
    await panel.getByText('建议已提交，等待另一位审核人确认。').waitFor()
    await role('operator', '业务经办')
    await ask('企业知识')
    assert.doesNotMatch(await panel.innerText(), /换班交接/)
    await role('reviewer', '审核人')
    await ask('查看待审核企业知识')
    await label('知识处理意见').fill('核对第七条和设备编号')
    await click('确认共享')
    await panel.getByText('已按指定岗位共享。').waitFor()
    await role('owner')
    assert.doesNotMatch(JSON.stringify((await post('workspace', { action: 'status' })).memory), /设备换班交接/)
    await role('operator', '业务经办')
    await ask('设备换班的业务口径是什么？')
    await panel.getByText('设备换班交接', { exact: true }).waitFor()
    await ask('查 A100 的关联')
    await panel.locator('.kn-related summary').first().click()
    await panel.getByText('设备换班交接', { exact: true }).waitFor()
    await role('manager', '业务管理者')
    await ask('知识治理，查看采纳率')
    const article = panel.locator('.kg-record').filter({ hasText: '设备换班交接' })
    await article.locator(':scope > summary').click()
    await click('起草修订')
    await label('修订内容').fill('交接时核对包装机 A100 的设备标签与所在车间，复查换班记录。')
    await label('修订原因').fill('补充核对换班记录的步骤')
    await article.getByText('暂无可比的已签收案件，无法估算变化。').first().waitFor()
    await click('提交修订审核')
    await panel.getByText('修订已提交，等待另一位审核人确认。').waitFor()
    await role('operator', '业务经办')
    await ask('企业知识')
    assert.doesNotMatch(await panel.innerText(), /复查换班记录|知识治理/)
    await role('reviewer', '审核人')
    await ask('待审核修订')
    await article.locator(':scope > summary').click()
    await article.getByRole('region', { name: '修订影响回放' }).waitFor()
    await label('修订审核意见').fill('交接要求核对通过')
    await click('确认发布新版')
    await panel.getByText('已发布新版。新案件将引用新版本。').waitFor()
    await role('operator', '业务经办')
    await ask('企业知识')
    await panel.getByText(/复查换班记录/).waitFor()
    console.log('PASS manufacturing V1 → V2 after separate review, restricted audience excluded')
    await role('manager', '业务管理者')
    await ask('知识实验')
    const expandArticle = async () => {
      if (!(await article.evaluate((el) => el.open))) await article.locator(':scope > summary').click()
    }
    await expandArticle()
    await click('起草修订')
    await label('修订内容').fill('试用新版交接清单，提交前核对设备编号。')
    await label('修订原因').fill('独立工作区试用演练')
    await label('发布方式').selectOption('trial')
    await label('新版案件比例').fill('20')
    await click('提交试用审核')
    await panel.getByText('修订已提交，等待另一位审核人确认。').waitFor()
    await role('reviewer', '审核人')
    await ask('审核知识实验')
    await expandArticle()
    await label('修订审核意见').fill('核对原授权范围')
    await click('确认开始试用')
    await panel.getByText(/已通过试用审核/).waitFor()
    await role('operator', '业务经办')
    await ask('企业知识')
    assert.doesNotMatch(await panel.innerText(), /试用新版交接清单|知识治理/)
    await role('manager', '业务管理者')
    await ask('查看试用效果')
    await expandArticle()
    await panel.getByText(/此知识未绑定案件流程/).waitFor()
    await click('调整试用')
    const steps = article.getByLabel('下一步')
    assert.deepEqual(
      await steps.evaluate((el) => [...el.options].filter((o) => o.matches(':disabled')).map((o) => o.value)),
      ['expand', 'promote'],
    )
    await steps.selectOption('rollback')
    await label('调整原因').fill('本次演练已完成')
    await click('提交试用决定')
    await panel.getByText(/已提交试用决定/).waitFor()
    await role('reviewer', '审核人')
    await ask('集中审核优化实验')
    const center = panel.getByLabel('业务优化运营中心', { exact: true })
    await center.getByText(/暂无可核对的签收案件/).waitFor()
    await center.getByLabel('收益统计期间').selectOption('7')
    await center.getByText('只看待审', { exact: true }).click()
    await expandArticle()
    await center.getByText(/未绑定案件流程，仅演练权限与审核/).waitFor()
    assert.equal(await center.getByLabel('统计可信度').count(), 0)
    assert.doesNotMatch(await center.innerText(), /¥0|统计显著/)
    await label('试用审核意见').fill('确认恢复试用前版本')
    await click('确认执行试用决定')
    await panel.getByText(/试用决定已执行/).waitFor()
    await role('operator', '业务经办')
    await ask('企业知识')
    await panel.getByText(/复查换班记录/).waitFor()
    assert.doesNotMatch(await panel.innerText(), /试用新版交接清单/)
    await ask('企业收益看板')
    assert.equal(await panel.locator('.opt-center').count(), 0)
    console.log('PASS scoped trial, central review, no-data protection, operator denial and rollback')
    await role('reviewer', '审核人')
    await ask('企业知识')
    await panel.getByText('停用这条知识', { exact: true }).click()
    await label('知识处理意见').fill('制度已更新，停用旧版')
    await click('确认停用')
    await panel.getByText('已停止引用这条知识。').waitFor()
    await role('operator', '业务经办')
    await ask('企业知识')
    assert.doesNotMatch(await panel.innerText(), /设备换班交接/)
    console.log('PASS confirmed memory from conversation, separate reviewer, targeted reuse and withdrawal')
  }
  await panel.locator('.ws-history summary').click()
  await click('清除提问记录')
  await panel.getByText('已清除当前身份的记录查询历史。').waitFor()
  const afterReload = p.waitForResponse(
    (r) => r.url().includes('/api/workspace?space=' + s) && r.request().postDataJSON().action === 'status',
  )
  await p.reload()
  assert.deepEqual((await (await afterReload).json()).history, [])
  await panel.waitFor()
  assert.equal(await panel.locator('.ws-history').count(), 0)
  const other = await browser.newContext()
  try {
    assert.equal(
      (await (await other.request.get(origin + '/api/state?space=' + s)).json()).access.current.key,
      'owner',
    )
    const request = (path, data) =>
      other.request.post(origin + '/api/' + path + '?space=' + s, { headers: { origin }, data })
    assert.ok((await request('identity', { role: 'owner', profile: 'operator' })).ok())
    assert.deepEqual((await (await request('workspace', { action: 'status' })).json()).history, [])
    assert.ok((await request('identity', { role: 'viewer', profile: 'manager' })).ok())
    assert.ok((await (await request('workspace', { action: 'status' })).json()).history.length > 0)
  } finally {
    await other.close()
  }
  if (!pilot) {
    await role('owner')
    await label('业务需求').fill('30 天内将资料覆盖率提升至 100%，每天巡检，每周复盘')
    await click('发送')
    const goals = panel.locator('.goals')
    await goals
      .getByText(/资料覆盖率.*50%/)
      .first()
      .waitFor()
    await click('提交目标审核')
    await goals
      .getByText(/等待审核/)
      .first()
      .waitFor()
    await role('reviewer', '审核人')
    await ask('本体目标')
    await goals.getByLabel('处理意见').first().fill('按当前本体和已发布资料核对')
    await click('审核通过并启动')
    await goals
      .getByText(/巡检中/)
      .first()
      .waitFor()
    await goals
      .getByText(/第 1 次巡检/)
      .first()
      .waitFor()
    await screen('objectives')
    await role('owner')
    await label('业务需求').fill('目标与巡检')
    await click('发送')
    await click('生成复盘')
    await goals.getByRole('button', { name: /复盘报告 · 1/ }).click()
    await goals.getByText(/偏离目标，目标/).waitFor()
    await click('目标进度')
    await goals.getByText('审核记录与巡检管理').click()
    await goals.getByLabel('处理意见').fill('已核对演练结果')
    await click('结束目标')
    await goals
      .getByText(/已结束/)
      .first()
      .waitFor()
    console.log('PASS standalone ontology goal, second reviewer, background worker and recap')
  }
  await label('切换工作区').selectOption('haohu')
  await p.locator('.cc-top p').filter({ hasText: '皓湖' }).waitFor()
  assert.doesNotMatch(await p.locator('.cc').innerText(), /包装机|设备验收清单|一号车间/)
  assert.deepEqual(errors, [])
  console.log('PASS owner publish, operator readback, forget, tenant switch and four widths')
} catch (e) {
  console.log(
    'UI',
    new URL(p.url()).hash,
    (
      await p
        .locator('main')
        .innerText()
        .catch(() => '')
    ).slice(0, 360),
    errors,
  )
  throw e
} finally {
  await browser.close()
}

// A separate fixture DB. No external provider or host calls.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39852)
assert.notEqual(origin, 'http://127.0.0.1:39850')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
const useModel = process.env.STUDIO_MODULE_AI_CHECK === '1'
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
      await p.screenshot({ path: '.local/screens/flow-' + name + '-' + width + '.png', animations: 'disabled' })
  }
  await p.setViewportSize({ width: 1440, height: 900 })
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/#center')
  assert.equal((await state('studio')).access.mode, 'demo')
  const custom = 'flow-' + marker
  await pick('切换工作区', '+')
  await p.locator('dialog [name=title]').fill('云帆研究院')
  await p.locator('dialog [name=id]').fill(custom)
  await p.locator('dialog [name=sandboxReview]').check()
  await p.locator('dialog').getByRole('button', { name: '新建工作区', exact: true }).click()
  await p.waitForFunction((id) => document.querySelector('[aria-label=切换工作区]')?.value === id, custom)
  await waitFor('生成预览')
  await click('能力编排')
  await see('包含示例数据')
  await screen('blank')
  await pick('编排方案包', 'changqing')
  const node = button('节点 完整性校验')
  const pos = await node.boundingBox()
  await p.mouse.move(pos.x + 20, pos.y + 15)
  await p.mouse.down()
  await p.mouse.move(pos.x + 56, pos.y + 23, { steps: 6 })
  await p.mouse.up()
  const moved = await node.boundingBox()
  assert.ok(moved.x > pos.x + 10)
  await press('整理')
  await press('节点 完整性校验')
  await press('断开 完整性校验 至 汇总报告')
  await press('保存编排')
  await see('未接入报告')
  await press('从 完整性校验 连线')
  await press('连接到 汇总报告')
  await press('关联覆盖检查')
  await press('保存编排')
  await see('草稿已保存')
  await press('试跑')
  await see('试跑完成')
  const draft = (await status(custom)).editions[0]
  assert.equal(draft.trial.steps.length, 6)
  await press('关闭提示')
  await screen('tested')
  const pending = p.waitForEvent('download')
  await press('导出模板')
  const artifact = await pending
  const parsed = JSON.parse((await (await artifact.createReadStream()).toArray()).join(''))
  assert.deepEqual(parsed, draft.graph)
  assert.ok(!JSON.stringify(parsed).includes(custom))
  await press('提交审核')
  await see('请由另一位审核人处理')
  await press('关闭编排')
  await pick('切换演练身份', 'reviewer')
  await ui.getByRole('button', { name: '技术模块', exact: true }).waitFor({ state: 'hidden' })
  await click('能力编排')
  await press('审核编排')
  await label('编排审核意见').fill('已核对运行输入和四个检查分支')
  await press('通过并发布')
  await see('编排已发布')
  await press('关闭编排')
  await pick('切换演练身份', 'owner')
  await waitFor('技术模块')
  await click('能力编排')
  await press('运行编排')
  await see('运行完成')
  await press('生成初始化预览')
  await fc.waitFor({ state: 'hidden' })
  await waitFor('提交审核')
  const preview = await send(custom, { action: 'status' })
  assert.equal(preview.record.body.composition.id, draft.id)
  assert.equal((await state(custom)).objects.length, 0)
  await click('提交审核')
  await waitFor('请由另一位')
  await pick('切换演练身份', 'reviewer')
  await waitFor('通过并发布')
  await p.getByLabel('审核意见', { exact: true }).first().fill('复核样例与对象字段')
  await click('通过并发布')
  await waitFor('本体和资料已发布')
  assert.ok((await state(custom)).objects.length > 0)
  await pick('切换演练身份', 'owner')
  await waitFor('技术模块')
  await click('能力编排')
  await press('运行编排')
  await see('运行完成')
  await fc
    .locator('input[accept=".json"]')
    .setInputFiles({
      name: 'flow.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(parsed)),
    })
  await see('已按当前工作区校验')
  await pick('选择编排', 'upload')
  await label('本次建模需求').fill('设备包含编号、型号，设备属于车间')
  await label('上传运行资料').setInputFiles({
    name: '设备.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('编号,型号\n001,ZY'),
  })
  await press('保存编排')
  await see('草稿已保存')
  await press('试跑')
  await see('试跑完成')
  const latest = (await status(custom)).editions[0]
  assert.equal(latest.trial.steps[2].items.at(-1).value, 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS diagram editing, links, export/import, independent review, published run, staged install and material intake',
  )
} catch (e) {
  console.log((await fc.innerText({ timeout: 1000 }).catch(() => '')).slice(-400))
  await p.screenshot({ path: '.local/screens/flow-failure.png', animations: 'disabled' })
  throw e
} finally {
  await browser.close()
}

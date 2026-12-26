import { navigate } from './navigation.mjs'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const url = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const path = fileURLToPath(new URL('../.local/screens/', import.meta.url))
await mkdir(path, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--disable-background-networking'],
})
const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const issues = []
p.on('pageerror', (err) => issues.push(err.message))
p.on('console', (msg) => {
  if (msg.type() === 'error') issues.push(msg.text())
})
p.setDefaultTimeout(16000)
const button = (name) => p.getByRole('button', { name, exact: true })
const snap = async (name) => {
  await p.waitForTimeout(310)
  await p.screenshot({ path: path + name + '.png', fullPage: true })
}
const open = async () => {
  await p.goto(url + '/#graph')
  await p.locator('.node').first().waitFor()
}
try {
  await open()
  await snap('graph')
  await p.locator('.node').filter({ hasText: '退款核准单' }).click()
  assert.match(await p.locator('.inspector').innerText(), /180.00/)
  await p.locator('.inspector .tabs').getByText('关系').click()
  assert.equal(await p.locator('.relation').count(), 2)
  await p.locator('.inspector .tabs').getByText('依据').click()
  await p.locator('.excerpt').waitFor()
  await button('列表').click()
  await p.getByLabel('搜索全部对象').fill('D1007-L2')
  assert.equal(await p.locator('tbody tr').count(), 1)
  await button('图谱').click()
  await navigate(p, '对象与字段')
  await p.getByText('新增类型').waitFor()
  await snap('model')
  await navigate(p, '资料审核')
  await p.locator('tbody button').first().click()
  await snap('review')
  await button('关闭').click()
  await navigate(p, '记录与关联')
  const checks = []
  await p.setViewportSize({ width: 1280, height: 800 })
  await p.getByLabel('选择联调订单').selectOption('D1008-L1')
  await snap('return')
  await p.setViewportSize({ width: 1440, height: 900 })
  for (const [id, state] of [
    ['D1007-L2', '已签收'],
    ['D1008-L1', '已签收'],
    ['D1009-L1', '已转人工'],
    ['D1010-L1', '待补证'],
  ]) {
    await p.getByLabel('选择联调订单').selectOption(id)
    await button('发起联调').click()
    const launch = p.waitForResponse(
      (res) => res.url().includes('/api/runs?') && res.request().method() === 'POST',
      { timeout: 185000 },
    )
    const entry = id === 'D1007-L2' || id === 'D1009-L1' ? 'agent' : 'native'
    let remoteId
    if (entry === 'native') {
      await button('智脉原生工作流').click()
      await button('生成关联码').click()
      const line = await p.locator('.ticket code').innerText()
      assert.ok(line.endsWith('=' + id))
      const popup = p.waitForEvent('popup')
      await p.getByText('打开智脉原生流程').click()
      const host = await popup
      assert.match(host.url(), /^http:\/\/127\.0\.0\.1:\d+\//)
      await host.getByRole('button', { name: '发起新流程' }).first().click({ timeout: 40000 })
      await host.locator('textarea').first().fill(line)
      const posted = host.waitForResponse(
        (r) => r.url().includes('/actions/flow-start') && r.request().method() === 'POST',
      )
      await host.getByRole('button', { name: '确认发起' }).click()
      const created = await (await posted).json()
      remoteId = (created.data ?? created).case.id
      await host.close()
      await button('读取原生案卷').click()
    } else {
      await button('启动 Agent').click()
    }
    const started = await (await launch).json()
    assert.equal(started.state, 'waiting', started.error)
    await p.locator('.cases section .approval').waitFor()
    const original = await p.locator('.cases section .meta code').innerText()
    if (remoteId) assert.equal(original, remoteId)
    console.log(entry, id, original)
    if (id === 'D1007-L2') {
      await snap('waiting')
      await p.reload()
      await button('继续核验').click()
      assert.equal(await p.locator('.cases section .meta code').innerText(), original)
    }
    let gates = 0
    while ((await p.locator('.cases .approval').count()) > 0) {
      const b = p.locator('.approval button.primary')
      assert.ok(await b.isDisabled())
      await p.getByLabel('人工核验依据').fill('浏览器测试员已核对本次合成演练凭证')
      const reply = p.waitForResponse(
        (r) => r.url().includes('/api/confirm?') && r.request().method() === 'POST',
        { timeout: 200000 },
      )
      await b.click()
      const result = await (await reply).json()
      assert.equal(result.id, started.id, result.error)
      await p.locator('.app[aria-busy=false]').waitFor()
      assert.ok(++gates <= 7)
      console.log(id, gates, result.state)
    }
    assert.equal(gates, { 'D1007-L2': 3, 'D1008-L1': 7, 'D1009-L1': 1, 'D1010-L1': 3 }[id])
    await p.locator('.cases section').waitFor()
    const status = await p.locator('.cases section>.actions .tag').innerText()
    assert.equal(status, state)
    const file = await p.locator('.cases section .meta code').innerText()
    if (state === '已签收') {
      assert.match(await p.locator('.totals').innerText(), /250.00/)
      if (id === 'D1007-L2') {
        await p.locator('.math summary').click()
        await snap('case')
      }
    } else {
      assert.equal(await p.locator('.totals').count(), 0)
    }
    console.log(id, status, file)
    checks.push({ scenario: id, status, caseId: file, entry, gates })
    await navigate(p, '记录与关联')
  }
  await p.reload()
  await p.locator('.result').waitFor()
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('mobile')
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await button('查看案件').click()
  await snap('mobile-run')
  assert.ok(
    await p
      .locator('.cases .picker .pick')
      .evaluateAll((items) => items.every((el) => el.scrollWidth <= el.clientWidth + 1)),
  )
  assert.ok(await p.locator('.cases .scroll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await p.getByLabel('切换演练身份').selectOption('viewer')
  await p.locator('.node').first().waitFor()
  assert.equal(await p.locator('.result').count(), 0)
  await p.locator('.node').filter({ hasText: '商品毛利' }).click()
  assert.doesNotMatch(await p.locator('.inspector').innerText(), /1,000|510.00/)
  await p.getByLabel('切换演练身份').selectOption('owner')
  await p.locator('.cc').waitFor()
  await navigate(p, '记录与关联')
  await p.locator('.result').waitFor()
  assert.deepEqual(issues, [])
  await writeFile(path + 'browser.json', JSON.stringify(checks, null, 2))
  console.log('Browser scenarios and role checks passed')
} finally {
  await browser.close()
}

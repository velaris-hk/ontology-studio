// Browser-only regression. Changes to the binding form here are never submitted.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const url = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT || 39850)
const ref = JSON.parse(await readFile('.local/recheck.json'))
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1460, height: 1030 }, locale: 'zh-CN' })
p.setDefaultTimeout(7800)
const issues = []
p.on('pageerror', (e) => issues.push(e.message))
const btn = (name) => p.getByRole('button', { name, exact: true })
const shot = async (name, fullPage = false) => {
  await p.evaluate(() => window.scrollTo(0, 0))
  await p.waitForTimeout(270)
  await p.screenshot({ path: '.local/screens/route-view-' + name + '.png', fullPage })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' overflow')
}
try {
  for (const row of ref.checks) {
    await p.goto(url + '/?case=' + row.caseId + '#runs')
    await p.locator('.meta').filter({ hasText: row.caseId }).waitFor()
    await p.locator('.rc').getByText('已续办并签收').waitFor()
    await p.locator('.math summary').click()
    await shot(row.entry)
    await p.locator('.rs-trace > summary').click()
    const t = p.locator('.rs-trace-row').filter({ hasText: '续办并重算' })
    await t.locator('summary').click()
    await t.getByText('映射　Approval.proposed → Receipt.approved').waitFor()
    await t.locator('button').click()
    await p.locator('.rs-body h2').filter({ hasText: '退款差异补证' }).waitFor()
    await btn('配置智脉绑定').click()
    await p.locator('.rt-nodes [aria-pressed=true]').filter({ hasText: 'O09' }).waitFor()
  }
  await p.goto(url + '/#bindings')
  const node = p.locator('.rt-nodes [aria-pressed=true]')
  await node.waitFor()
  for (const [w, h] of [
    [1460, 1030],
    [1280, 880],
    [1024, 790],
    [768, 920],
    [390, 844],
    [360, 765],
  ]) {
    await p.setViewportSize({ width: w, height: h })
    if (w <= 960) await p.reload()
    await node.waitFor()
    await shot(w, true)
    const box = await node.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= w + 1, 'selected node ' + w)
  }
  await p.setViewportSize({ width: 1460, height: 1030 })
  await btn('基于此版修改').click()
  await p.locator('.rt-nodes button').filter({ hasText: 'R12' }).click()
  await btn('原生工作流').click()
  await p.getByLabel('映射 Receipt.paidBack').selectOption('Result.gross')
  await p.getByLabel('映射 Receipt.approved').selectOption('Allocation.variable')
  await p.getByLabel('未通过时动作').selectOption('record')
  assert.equal(await p.getByLabel('通过时动作', { exact: true }).inputValue(), 'continue')
  assert.equal(await btn('原生工作流').getAttribute('aria-pressed'), 'false')
  await btn('查看规则与样本').click()
  await btn('配置智脉绑定').click()
  assert.equal(await p.getByLabel('映射 Receipt.paidBack').inputValue(), 'Result.gross')
  await btn('解除绑定').click()
  await p.locator('.rt-main').getByText('请选择左侧触发节点，开始配置。').waitFor()
  assert.deepEqual(issues, [])
  console.log(
    'PASS case links, actual mapping, pinned rule, six viewports, Agent-only draft on R12, clear binding',
  )
} catch (e) {
  console.log(issues, (await p.locator('body').innerText()).slice(0, 480))
  await shot('error', true)
  throw e
} finally {
  await browser.close()
}

// Read-only layout and tenant switching checks against the two isolated, published examples.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 940 } })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
  const state = await (await page.request.get(origin + '/api/state?space=haohu')).json()
  assert.equal(state.access.mode, 'local_implicit')
  assert.equal(state.integration.name, '皓湖电商 · 本体隔离联调')
  const panel = page.locator('.fw')
  const check = async (one, other) => {
    await panel.getByText('图谱已发布', { exact: true }).waitFor()
    const items = await panel.locator('.fw-definition').innerText()
    assert.ok(items.includes(one) && !items.includes(other))
    for (const width of [1360, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 900 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        'Overflow at ' + width,
      )
      const definition = panel.getByText('查看对象、字段与关联', { exact: true })
      await definition.click()
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        'Open details at ' + width,
      )
      await definition.click()
    }
    await page.setViewportSize({ width: 1360, height: 940 })
  }
  const openModel = async () => {
    const button = page.getByRole('button', { name: '管理业务图谱', exact: true })
    // A workspace without the optional assistant can still open the workbench directly.
    await panel.or(button).first().waitFor()
    if (await button.isVisible()) await button.click()
  }
  await page.goto(origin + '/#center')
  await openModel()
  await check('Review', 'StockItem')
  await panel.getByText('返回工作室').click()
  await page.getByLabel('切换工作区').selectOption('blank23')
  await page.locator('.cc-top p').filter({ hasText: '独立企业' }).waitFor()
  await openModel()
  await check('StockItem', 'Review')
  await page.reload()
  await openModel()
  await check('StockItem', 'Review')
  assert.deepEqual(errors, [])
  console.log('PASS published graphs at four widths, workspace switch and reload')
} finally {
  await browser.close()
}

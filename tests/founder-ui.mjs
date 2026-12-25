import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const base = 'http://127.0.0.1:39850'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  const p = await browser.newPage({ viewport: { width: 1360, height: 970 }, locale: 'zh-CN' })
  p.setDefaultTimeout(12000)
  const state = await (await p.request.get(base + '/api/state?space=haohu')).json()
  assert.equal(state.integration.name, '皓湖电商 · 本体隔离联调')
  assert.equal(state.access.mode, 'local_implicit')
  const errors = []
  p.on('pageerror', (e) => errors.push(e.name))
  const button = (name) => p.getByRole('button', { name, exact: true })
  await p.goto(base + '/#center')
  const panel = p.locator('.fa')
  const table = panel.locator('.fa-verdict tbody')
  await table.waitFor()
  await panel.getByText('逐案重算后，两个入口的经营贡献一致。').waitFor()
  assert.deepEqual(await table.locator('tr').allInnerTexts(), [
    '退货物流\t250.00\t250.00\t0.00',
    '退款到账\t250.00\t250.00\t0.00',
    '成本分摊\t245.00\t245.00\t0.00',
  ])
  for (const width of [1360, 768, 390, 360]) {
    await p.setViewportSize({ width, height: 960 })
    await panel.locator('.fa-proof summary').first().click()
    await p.waitForTimeout(320)
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      'overflow at ' + width,
    )
  }
  console.log('PASS typed native/MCP contribution comparison, four widths')
  await p.setViewportSize({ width: 1200, height: 900 })
  await p.getByLabel('业务需求').fill('确认发布图谱')
  await button('发送').click()
  await panel.getByText(/审批需要独立审核人/).waitFor()
  await p.getByLabel('业务需求').fill('')
  await p.getByLabel('切换工作区').selectOption('blank23')
  await panel.locator('.fa-proof').first().waitFor()
  await panel
    .getByText(/库存|StockItem/)
    .first()
    .waitFor()
  assert.equal(await table.count(), 0)
  assert.doesNotMatch(await panel.innerText(), /经营贡献|皓湖|退款/)
  await p.reload()
  await panel
    .getByText(/库存|StockItem/)
    .first()
    .waitFor()
  await p.getByLabel('切换演练身份').selectOption('reviewer')
  await button('图谱审核').waitFor()
  assert.equal(await panel.count(), 0)
  const denied = await p.request.post(base + '/api/center/founder?space=blank23', {
    headers: { origin: base },
    data: { action: 'status' },
  })
  assert.equal(denied.status(), 403)
  console.log('PASS publication language held for review, tenant switch, reload and reviewer denial')
  if (process.argv.includes('--native')) {
    const site = 'http://127.0.0.1:39906'
    const target = JSON.parse(await readFile('.local/foundry-targets.json', 'utf8')).find(
      (t) => t.space === 'haohu',
    )
    assert.equal(target.origin, 'http://127.0.0.1:39894')
    await p.goto(site + '/ask/' + target.ontology)
    await p.getByText('选择工作区', { exact: true }).waitFor()
    await p.getByText('My workspace', { exact: true }).first().click()
    await p.locator('.ak-hello').waitFor()
    await p.locator('.fd-card-prompt:visible').first().waitFor()
    assert.match(await p.locator('.ak-hello').innerText(), /你想了解/)
    for (const name of ['问题', '看板', '本体', '智能体']) {
      const tab = p.getByRole('tab', { name, exact: true })
      if (await tab.count()) {
        await tab.click()
        const first = p.locator('.fd-card-prompt:visible').first()
        await first.waitFor()
        assert.match(await first.innerText(), /[一-龥]/)
      }
    }
    if (process.argv.includes('--send')) {
      const input = p.locator('.ak-start textarea')
      await input.fill('请用一句简短的中文说明你能怎样帮我查询本体。只做介绍，不执行操作。')
      const sent = p.waitForResponse((r) => r.url().endsWith('/agent/turns') && r.request().method() === 'POST')
      await input.press('Enter')
      const response = await sent
      assert.ok(response.ok())
      assert.ok(response.request().postDataJSON().text.startsWith('请用简体中文回答'))
      await p
        .locator('.ag-msg--agent .ag-text')
        .filter({ hasText: /[一-龥]/ })
        .first()
        .waitFor({ timeout: 140000 })
      console.log('PASS live native Chinese reply')
    }
    console.log('PASS native Founder picker, navigation, prompts and proposal tabs')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

// Browser acceptance for the synthetic Haohu lab ONLY. This is a simulated reviewer, never a production approval.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const url = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT || 39850)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1460, height: 1010 }, locale: 'zh-CN' })
const button = (name) => p.getByRole('button', { name, exact: true })
const wait = (label) => p.getByText(label, { exact: true }).first().waitFor()
p.setDefaultTimeout(8000)
const errors = []
p.on('pageerror', (err) => errors.push(err.message))
const shot = async (name) => {
  await p.evaluate(() => window.scrollTo(0, 0))
  await p.waitForTimeout(350)
  await p.screenshot({ path: '.local/screens/routes-' + name + '.png', fullPage: true })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(url + '/#bindings')
  await p.locator('.rt-top').waitFor()
  const read = async (path = 'rules/state') =>
    (await p.request.get(url + '/api/' + path + '?space=haohu')).json()
  const info = await read('state')
  assert.equal(info.space.id, 'haohu')
  assert.equal(info.integration.online, true)
  assert.equal(info.scenarios.length, 7)
  assert.ok(info.runs.every((t) => t.source_mode === 'synthetic'))
  const h = await read('health')
  assert.ok(h.local && h.plugin)

  const state = await read()
  const prior = state.version
  if (!prior?.program.some((r) => r.binding?.pass === 'resume')) {
    if (prior) {
      assert.ok(
        prior.state === 'published' && prior.rev === state.active && prior.program.length === 8,
        '保留已有编辑版本',
      )
      for (const item of state.slots)
        assert.equal(prior.program.find((t) => t.step === item.step).expression, item.expression)
    }
    await button('添加退款补证规则').click()
    const nodes = p.locator('.rt-nodes button')
    assert.equal(await nodes.count(), 14)
    await nodes.filter({ hasText: 'R10' }).click()
    assert.equal(await p.getByLabel('通过时动作', { exact: true }).inputValue(), 'continue')
    await nodes.filter({ hasText: 'O09' }).click()
    await p.getByLabel('映射 Receipt.approved').selectOption('Approval.proposed')
    await p.getByLabel('映射 Receipt.paidBack').selectOption('Receipt.paidBack')
    await p.getByLabel('未通过时动作').selectOption('need')
    assert.equal(await p.getByLabel('通过时动作', { exact: true }).inputValue(), 'resume')
    const agent = button('Agent')
    await agent.click()
    assert.equal(await agent.getAttribute('aria-pressed'), 'false')
    await agent.click()
    await button('查看规则与样本').click()
    assert.equal(await p.getByLabel('规则表达式').inputValue(), 'Receipt.paidBack == Receipt.approved')
    await button('配置智脉绑定').click()
    await shot('edit')
    await button('模拟全部规则').click()
    await wait('39 / 39 通过')
    await p.getByLabel('送审说明').fill('合成演练，退款差异复核后自动从原案续办。')
    await button('提交人工审核').click()
    await wait('请切换至资料审核员，核对表达式和模拟结果。')
    await p.getByLabel('切换演练身份').selectOption('reviewer')
    await button('审核通过').waitFor()
    const next = (await read()).version
    assert.equal(next.report.total, 39)
    assert.ok(next.report.rows.every((t) => t.pass && t.expected === t.actual))
    const rule = next.program.at(-1)
    assert.equal(rule.expression, 'Receipt.paidBack == Receipt.approved')
    assert.deepEqual(rule.binding, {
      flow: info.integration.version,
      node: 'O09',
      role: 'care',
      entries: ['native', 'agent'],
      map: { 'Receipt.paidBack': 'Receipt.paidBack', 'Receipt.approved': 'Approval.proposed' },
      pass: 'resume',
      fail: 'need',
    })
    await p
      .getByLabel('审核意见')
      .fill('本机自动化复核 · 已核对双入口、字段来源、续办动作和 39 项基准，无真实业务授权。')
    await shot('review')
    await button('审核通过').click()
    await wait('审核已通过，等待建模管理员发布。')
    await p.getByLabel('切换演练身份').selectOption('owner')
    await p.getByLabel('发布说明').fill('仅供 0.5 版皓湖本机合成退款补证联调。')
    await button('发布规则').click()
    await p.locator('.rs-header strong').filter({ hasText: '已发布' }).waitFor()
  }
  const now = await read()
  assert.ok(
    now.active &&
      now.version.rev === now.active &&
      now.version.program.some((r) => r.binding?.pass === 'resume'),
  )
  await p.locator('.rt-main').waitFor()
  for (const [w, h] of [
    [1460, 1030],
    [1120, 870],
    [768, 927],
    [390, 844],
    [360, 765],
  ]) {
    await p.setViewportSize({ width: w, height: h })
    await shot('published' + w)
  }
  assert.deepEqual(errors, [])
  console.log('PASS: published R' + now.active, now.version.report.total, 'simulations, both entries')
} catch (e) {
  console.log(errors, (await p.locator('body').innerText()).slice(0, 540))
  await p.screenshot({ path: '.local/screens/routes-error.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}

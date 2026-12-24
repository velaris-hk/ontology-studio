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
  await p.screenshot({ path: '.local/screens/rules-' + name + '.png', fullPage: true })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(url + '/#rules')
  await p.locator('.rs-body').waitFor()
  const read = async (path = 'rules/state') =>
    (await p.request.get(url + '/api/' + path + '?space=haohu')).json()
  const info = await read('state')
  assert.equal(info.space.id, 'haohu')
  assert.equal(info.integration.online, true)
  assert.equal(info.scenarios.length, 7)
  assert.ok(info.runs.every((t) => t.source_mode === 'synthetic'))
  const h = await read('health')
  assert.ok(h.local && h.plugin)
  let snap = await read()
  assert.equal(snap.slots.length, 8)
  const first = !snap.history.length
  if (first) {
    await p.locator('.rs-index button').filter({ hasText: 'O09' }).click()
    await p.locator('.rs-probe summary').click()
    await p.getByLabel('选择试算样本').selectOption('1')
    await button('试算当前规则').click()
    await p.locator('output').filter({ hasText: '待补证' }).waitFor()
    await shot('probe')
    await button('模拟全部规则').click()
    await wait('35 / 35 通过')
    await shot('simulated')
    await p.getByLabel('送审说明').fill('合成验收 · 退款与经营贡献，仅限本机试点。')
    await button('提交人工审核').click()
    await wait('请切换至资料审核员，核对表达式和模拟结果。')
    await p.getByLabel('切换演练身份').selectOption('reviewer')
    await button('审核通过').waitFor()
    const item = (await read()).version
    assert.equal(item.state, 'pending')
    assert.equal(item.report.total, 35)
    assert.equal(item.report.passed, 35)
    assert.ok(item.report.rows.every((t) => t.pass && t.expected === t.actual))
    for (const t of snap.slots) {
      await p.locator('.rs-index button').filter({ hasText: t.step }).click()
      assert.equal(await p.getByLabel('规则表达式').inputValue(), t.expression)
    }
    await p.getByLabel('审核意见').fill('自动化演练审核员 · 已核对 8 个模板及 35 个预期结果，无真实业务授权。')
    await shot('review')
    await button('审核通过').click()
    await wait('审核已通过，等待建模管理员发布。')
    await p.getByLabel('切换演练身份').selectOption('owner')
    await p.getByLabel('发布说明').fill('仅对皓湖本机合成演练生效。')
    await button('发布规则').click()
    await p.locator('.rs-header strong').filter({ hasText: '已发布' }).waitFor()
  } else {
    assert.ok(snap.active, '已有草稿或待审版本，保留现场')
    await p.getByLabel('选择规则版本').selectOption(String(snap.active))
  }
  snap = await read()
  assert.ok(snap.active)
  await p.locator('.rs-index button').filter({ hasText: 'O08' }).click()
  await shot('published')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot('mobile')
  assert.deepEqual(errors, [])
  console.log('Haohu synthetic lab: active R' + snap.active, 'v' + snap.modelRev, 'new release', first)
} catch (e) {
  console.log((await p.locator('body').innerText()).slice(-570))
  await p.screenshot({ path: '.local/screens/rules-error.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}

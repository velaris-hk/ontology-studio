import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1420, height: 1050 }, locale: 'zh-CN' })
const err = []
p.on('pageerror', (e) => err.push(e.message))
p.setDefaultTimeout(7000)
const button = (name) => p.getByRole('button', { name, exact: true })
const label = (name) => p.getByLabel(name, { exact: true })
const shot = async (name) => {
  await p.waitForTimeout(250)
  const overflow = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll('.fs-layout,.fd,.fd-state,.fd-edit,.fd-filter,.fd-map,.fs-tools'),
    ]
      .filter((x) => x.clientWidth && x.scrollWidth > x.clientWidth + 1)
      .map((t) => [t.className, t.scrollWidth, t.clientWidth]),
  )
  await p.screenshot({ path: '.local/screens/center-' + name + '.png', fullPage: true })
  assert.deepEqual(overflow, [], name + JSON.stringify(overflow))
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/#feeds')
  await p.locator('.fs-center').waitFor()
  await button('刷新连接').click()
  await p.locator('.fs-status').waitFor({ state: 'hidden' })
  const independent = !(await (await p.request.get(origin + '/api/state?space=haohu')).json()).integration
  const prefix = independent ? 'standalone-' : 'live-'
  await shot(prefix + 'desktop')
  for (const width of [360, 390, 768, 1024, 1400]) {
    await p.setViewportSize({ width, height: 900 })
    await shot(prefix + width)
  }
  for (const [code, kind] of [
    ['O04', 'HTTP API'],
    ['O09', 'PostgreSQL'],
    ['R12', '飞书多维表格'],
  ]) {
    await p.locator('.fs-layout aside button').filter({ hasText: code }).click()
    await button(kind).click()
    await button('连接外部服务').click()
    assert.equal(await button('保存并同步').isEnabled(), false)
    await p.setViewportSize({ width: 390, height: 852 })
    await shot(prefix + code + '-external')
    await p.setViewportSize({ width: 1420, height: 1080 })
    await button('演练数据').click()
    await p.locator('summary').filter({ hasText: '来源字段映射' }).click()
    const query = p.waitForResponse((r) => r.url().includes('/api/feeds/preview'))
    await button('试查连接').click()
    const r = await query
    const out = await r.json()
    assert.ok(r.ok(), out.error)
    assert.equal(out.count, code === 'R12' ? 10 : 4)
    assert.equal(out.rows.length, 3)
    await p.getByText(/^试查通过/).waitFor()
    await shot(prefix + code + '-preview')
    await label('查询值 1').fill('空')
    assert.equal(await button('保存并同步').isEnabled(), false)
    await button('取消新建').click()
  }
  await label('切换演练身份').selectOption('reviewer')
  await p.locator('.fs-tools .fd-bar span').filter({ hasText: '只读' }).waitFor()
  assert.equal(await button('立即同步').count(), 0)
  assert.equal(await button('HTTP API').count(), 0)
  assert.deepEqual(err, [])
  console.log('PASS', prefix, 'three adapters, field edit invalidates test, reviewer, 5 widths')
} catch (e) {
  await p.screenshot({ path: '.local/screens/center-error.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}

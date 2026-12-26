import { navigate } from './navigation.mjs'
import { chromium } from 'playwright-core'
import { mkdir, readFile } from 'node:fs/promises'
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
p.setDefaultTimeout(7000)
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
  await button('回放').click()
  await button('暂停').click()
  await p.getByLabel('下一步记录').click()
  await p.locator('.node[aria-pressed=true]').filter({ hasText: '物流包裹' }).waitFor()
  await snap('paused')
  await p.getByLabel('回到最新记录').click()
  await p.getByLabel('客服售后办理记录').click()
  await p.locator('.inspector').getByText('订单行', { exact: true }).first().waitFor()
  await button('发起联调').click()
  await snap('prompt')
  await button('取消').click()
  await button('查看案件').click()
  await snap('records')
  await p.getByLabel('下一步记录').click()
  await p.locator('tr[aria-current=step]').filter({ hasText: 'N10' }).waitFor()
  await navigate(p, '数据接入')
  await snap('sources')
  for (const detail of await p.locator('.sources details').all())
    await detail.evaluate((el) => (el.open = true))
  assert.equal(await p.locator('.srcRow').count(), 11)
  const download = p.waitForEvent('download')
  await p.getByText('CSV 模板').first().click()
  assert.match(
    await readFile(await (await download).path(), 'utf8'),
    /namespace,code,title,ref,source,locator,excerpt,audience,validUntil,prop\./,
  )
  await p.getByLabel('订单行预检 CSV').click()
  const csv =
    (await readFile(await (await download).path(), 'utf8')).trim() +
    '\ntrial,DEMO-1,订单,trial-1,合成订单,第一行,客服反馈,business,,DEMO-1,退货,1,是,'
  const input = p.locator('dialog input[type=file]')
  await input.setInputFiles({ name: 'trial.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await p.getByText('预检通过', { exact: false }).waitFor()
  await snap('preflight')
  await p.locator('dialog footer').getByText('关闭').click()
  await navigate(p, '记录与关联')
  await p.getByLabel('选择联调订单').selectOption('D1008-L1')
  for (const width of [1280, 1024, 768, 390, 360]) {
    await p.setViewportSize({ width, height: 800 })
    if (width === 390) await p.emulateMedia({ reducedMotion: 'reduce' })
    await snap('layout' + width)
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(
      await p.locator('.toolbar').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      '工具栏溢出 ' + width,
    )
    assert.ok(
      await p.locator('.add').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      '新建对象按钮溢出 ' + width,
    )
  }
  assert.equal(await p.locator('main').evaluate((el) => getComputedStyle(el).animationName), 'none')
  assert.deepEqual(issues, [])
  console.log('Layout, playback, reduced motion and 11 templates passed')
} finally {
  await browser.close()
}

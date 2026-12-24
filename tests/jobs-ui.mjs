import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
assert.ok(process.env.STUDIO_PORT)
const base = 'http://127.0.0.1:' + process.env.STUDIO_PORT
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 360, height: 920 } })
const errors = []
let streams = 0
context.on('request', (r) => {
  if (r.url().includes('/job-stream?')) streams++
  if (r.url().includes('/center/orchestrate?')) errors.push('client drove the worker')
})
context.on('page', (p) => {
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(18000)
})
let page = await context.newPage()
const click = (name) => page.locator('.cc').getByRole('button', { name, exact: true }).click()
const prompt = () => page.getByLabel('业务需求', { exact: true })
const state = (key) => page.locator('.job-track[data-job-state=' + key + ']').waitFor()
const shot = async (label) => {
  await page.screenshot({ path: '.local/screens/jobs-ui-' + label + '.png', animations: 'disabled' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
}
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(base + '/')
  await prompt().fill('新增一个供应商对象和合作期限属性')
  await page.getByLabel('后台任务', { exact: true }).click()
  await page.getByRole('button', { name: '通知与授权', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '通知与授权' })
  await settings.getByRole('button', { name: '保存设置' }).waitFor()
  await shot('settings')
  assert.ok(await settings.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await settings.getByRole('button', { name: '投递记录' }).click()
  await settings.getByText(/最近 .* 次投递/).waitFor()
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'hidden' })
  assert.equal(await prompt().inputValue(), '新增一个供应商对象和合作期限属性')
  const request = page.waitForResponse((r) => r.url().includes('/center/converse?'))
  await click('发送')
  const { job } = await (await request).json()
  assert.ok(job)
  await state('failed')
  await click('重试本步')
  await state('retrying')
  await shot('retry')
  await page.close()
  page = await context.newPage()
  await page.goto(base + '/#runs')
  const item = page.locator('.job-bell button[data-job="' + job + '"][data-unread=true]')
  await item.waitFor({ state: 'attached' })
  await page.getByLabel('后台任务', { exact: true }).click()
  await shot('inbox')
  await item.click()
  await state('waiting')
  await page.getByText('合作期限按什么单位计算？', { exact: true }).first().waitFor()
  await prompt().fill('天')
  await click('继续回答')
  await state('done')
  await page.getByRole('button', { name: '提交审核', exact: true }).waitFor()
  const snapshot = await page.request.post(base + '/api/center/job?space=haohu', {
    headers: { origin: base },
    data: { id: job },
  })
  const detail = await snapshot.json()
  assert.equal(detail.retries, 1)
  assert.equal(detail.state, 'done')
  assert.equal(detail.revision, 2)
  assert.equal(detail.events[0].notice, true)
  assert.equal(detail.events[0].seen_at, null)
  assert.ok(streams >= 2)
  assert.deepEqual(errors, [])
  await shot('ready')
  console.log(
    'PASS asynchronous retry, offline continuation, inbox, clarification and validation without submitting',
  )
} finally {
  await browser.close()
}

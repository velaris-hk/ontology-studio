// Opt-in, persistent exercise. Never run against a customer workspace.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const origin = 'http://127.0.0.1:39850'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1400, height: 1060 } })
p.setDefaultTimeout(18000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const state = async (s) => (await p.request.get(origin + '/api/state?space=' + s)).json()
const api = async (s, path, data, status = 200) => {
  const res = await p.request.post(origin + '/api/' + path + '?space=' + s, {
    headers: { origin },
    data,
    timeout: 100000,
  })
  const r = await res.json()
  assert.equal(res.status(), status, path + ' ' + (r.error ?? ''))
  return r
}
const desk = (s) => api(s, 'workspace', { action: 'status' })
const by = (name) => p.getByLabel(name, { exact: true })
const button = (name) => p.getByRole('button', { name, exact: true }).first()
const ws = p.locator('.ws-panel')
const action = (name) =>
  p.waitForResponse((r) => r.url().includes('/api/workspace?') && r.request().postDataJSON().action === name, {
    timeout: 100000,
  })
const doAction = async (name, click) => {
  const done = action(name)
  await click()
  const r = await done
  const d = await r.json()
  assert.ok(r.ok(), d.error)
  await p.locator('.ws-panel[aria-busy=false]').waitFor()
  return d
}
const role = async (key) => {
  const waiting = action('status')
  await by('切换演练身份').selectOption(key)
  assert.ok((await waiting).ok())
  if (key === 'owner') await p.locator('.ws-drawer').waitFor()
  else await p.locator('.ws-panel[aria-busy=false]').waitFor()
}
const ask = async (question, owner = false) => {
  const input = by(owner ? '业务需求' : '业务提问')
  await input.fill(question)
  return doAction('ask', () => button('发送').click())
}
const shot = async (tag, width = 1400) => {
  await p.setViewportSize({ width, height: 1060 })
  await p.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    return document.fonts.ready
  })
  await p.waitForTimeout(250)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'overflow ' + width)
  await p.screenshot({
    path:
      '.local/screens/' +
      (process.argv[1]?.endsWith('goals-pilot.mjs')
        ? 'goal-'
        : process.argv[1]?.endsWith('optimization-pilot.mjs')
          ? 'opt-'
          : process.argv[1]?.endsWith('trial-pilot.mjs')
            ? 'trial-'
            : 'impact-') +
      tag +
      '-' +
      width +
      '.png',
    fullPage: true,
  })
}

const open = async (r) => {
  const record = ws.locator('.kg-record').filter({ hasText: r.title })
  const summary = record.locator(':scope > summary')
  await summary.waitFor()
  if (!(await record.evaluate((el) => el.open))) await summary.click()
  return record
}
const changeSpace = async (s) => {
  const waiting = action('status')
  await by('切换工作区').selectOption(s)
  assert.ok((await waiting).ok())
  await p.locator('.ws-drawer').waitFor()
}
const specific = (record, name) => record.getByRole('button', { name, exact: true })
export {
  origin,
  browser,
  p,
  errors,
  state,
  api,
  desk,
  by,
  button,
  ws,
  action,
  doAction,
  role,
  ask,
  shot,
  open,
  changeSpace,
  specific,
}

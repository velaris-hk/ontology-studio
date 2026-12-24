import { reviewFixture } from './reviewer.mjs'
import { chromium } from 'playwright-core'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const url = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const state = await fetch(url + '/api/state')
const cookie = state.headers.get('set-cookie').split(';')[0]
const { integration: c } = await state.json()
assert.ok(c.online)
async function post(path, body) {
  const r = await fetch(url + path, {
    method: 'POST',
    headers: { origin: url, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const out = await r.json()
  assert.ok(r.ok, out.error)
  return out
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(24000)
const path = fileURLToPath(new URL('../.local/screens/', import.meta.url))
try {
  for (const scenario of ['D1007-L2', 'D1008-L1', 'D1009-L1', 'D1010-L1']) {
    const ticket = await post('/api/native/prepare', { scenario })
    await page.goto(ticket.url, { waitUntil: 'domcontentloaded', timeout: 50000 })
    await page.getByRole('button', { name: '发起新流程' }).first().click()
    await page.locator('textarea').first().fill(ticket.line)
    await page.screenshot({ path: path + 'native.png' })
    const posted = page.waitForResponse(
      (r) => r.url().includes('/actions/flow-start') && r.request().method() === 'POST',
    )
    await page.getByRole('button', { name: '确认发起' }).click()
    const res = await posted
    const created = await res.json()
    assert.ok(res.ok())
    const view = created.data ?? created
    console.log(view.case?.id, view.case?.materialKeys?.length, view.currentStep?.code)
    const input = { entry: 'native', scenario, ticket: ticket.token, requestKey: randomUUID() }
    const out = await post('/api/runs', input)
    const api = (p, b) =>
      p ? post(p, b) : fetch(url + '/api/state', { headers: { cookie } }).then((r) => r.json())
    const r = await reviewFixture(api, out)
    assert.ok(r.steps.every((t) => t.actor_ref === 'local-board'))
    const replay = await post('/api/runs', input)
    assert.equal(replay.id, out.id)
    console.log(r.case_id, r.state, r.steps.length, r.error, r.handoff?.decision)
    assert.equal(view.case.id, r.case_id)
    const state = scenario === 'D1009-L1' ? 'manual' : scenario === 'D1010-L1' ? 'need' : 'accepted'
    assert.equal(r.state, state)
    if (state === 'accepted') assert.equal(r.summary.contribution, 25000)
    else assert.equal(r.summary, null)
    if (state === 'need') assert.equal(r.current_step, 'O09')
    if (scenario === 'D1008-L1') {
      await page.reload()
      await page.waitForTimeout(1800)
      await page.screenshot({ path: path + 'native-complete.png' })
    }
  }
} catch (e) {
  console.log((await page.locator('body').innerText()).slice(0, 310))
  await page.screenshot({ path: path + 'native-err.png' })
  throw e
} finally {
  await browser.close()
}

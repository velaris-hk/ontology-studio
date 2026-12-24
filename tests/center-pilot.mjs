import { proposalResult } from './proposal-result.mjs'
// Exercises the browser and the enforcement endpoints against an isolated fixture.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
const pilot = process.argv.includes('--pilot')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
assert.ok(pilot, 'Run only in the isolated pilot')
export async function openPilot(group) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  })
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const panel = page.locator('.cc'),
    label = (name) => panel.getByLabel(name, { exact: true })
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const state = async (s = 'haohu') => (await page.request.get(base + '/api/state?space=' + s)).json()
  const request = async (verb, data = {}, expected = 200, space = 'haohu') => {
    const response = await page.request.post(base + '/api/' + verb + '?space=' + space, {
      headers: { origin: base },
      data,
    })
    const result = await response.json()
    assert.equal(response.status(), expected, verb + ': ' + (result.error || response.status()))
    return result
  }
  const login = async (key) => {
    const picker = page.getByLabel('切换演练身份')
    const res = page.waitForResponse((r) => r.url().includes('/api/identity?'))
    await picker.selectOption(key)
    assert.ok((await res).ok())
    await page.waitForFunction((k) => document.querySelector('[aria-label="切换演练身份"]')?.value === k, key)
    await page.locator('.app[aria-busy=false]').waitFor()
  }

  const fire = async (action, name) => {
    const response = page.waitForResponse((r) => r.url().includes('/api/center/' + action + '?'), {
      timeout: 100000,
    })
    await button(name).click()
    const res = await response
    assert.ok(res.ok(), await res.text().then((t) => t.slice(0, 180)))
    const ack = await res.json()
    const value = ['jobs21', 'jobs22'].includes(group)
      ? ack
      : await proposalResult(page, request, ack, { fixture: true, early: group === 'orchestration20' })
    if (value.id && (action === 'converse' || action === 'adopt')) await writeFile(key, value.id)
    await page.locator('.cc[aria-busy=false]').waitFor()
    assert.ok(['', '#center'].includes(new URL(page.url()).hash))
    return value
  }
  const key = '.local/' + group + '-id.txt'
  const board = () => request('center/overview')
  const read = async () => (await board()).plans.find((p) => p.id === readFileSync(key, 'utf8'))
  const ref = (p) => ({ id: p.id, revision: p.revision })
  const rules = async () => (await page.request.get(base + '/api/rules/state?space=haohu')).json()

  const capture = async (tag) => {
    await page.evaluate(() => window.scrollTo(0, 0))
    for (const width of ['insights18', 'orchestration20', 'jobs21', 'jobs22'].includes(group)
      ? [1440, 1024, 768, 390, 360]
      : [1440, 390]) {
      await page.setViewportSize({ width, height: 960 })
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({
        path: '.local/screens/' + group + '-' + tag + '-' + width + '.png',
        animations: 'disabled',
        fullPage: true,
      })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        tag +
          width +
          (await page.evaluate(() =>
            Array.from(document.querySelectorAll('main *'))
              .filter((t) => t.getBoundingClientRect().right > innerWidth + 1)
              .map((t) => t.tagName + '.' + t.className)
              .slice(0, 12)
              .join(','),
          )),
      )
    }
    await page.setViewportSize({ width: 1440, height: 960 })
  }
  const focus = async (p) => {
    await label('配置方案').selectOption(p.id)
    await page.locator('.cc-grid').waitFor()
  }
  return {
    page,
    panel,
    base,
    key,
    errors,
    browser,
    button,
    label,
    fire,
    ref,
    login,
    state,
    request,
    focus,
    rules,
    capture,
    read,
  }
}

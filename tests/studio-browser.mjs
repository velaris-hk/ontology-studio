import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'

assert.ok(process.env.STUDIO_PORT && process.env.STUDIO_PORT !== '39850')
const origin = 'http://127.0.0.1:' + process.env.STUDIO_PORT
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
p.setDefaultTimeout(11000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('dialog', (d) => d.accept())
const cc = p.locator('.cc')
const launch = p.locator('.launch')
const top = p.locator('.top .language-switch')
const field = (name) => cc.getByLabel(name, { exact: true })
const click = (name, root = cc) => root.getByRole('button', { name, exact: true }).click()
const see = (text, root = cc) =>
  root.getByText(text, { exact: false }).filter({ visible: true }).first().waitFor()
const state = async (s) => (await p.request.get(origin + '/api/state?space=' + s)).json()
async function send(space, path, data = {}) {
  const response = await p.request.post(origin + '/api/' + path + '?space=' + space, {
    data,
    headers: { origin },
  })
  assert.ok(response.ok(), path + ' ' + (await response.text()).slice(0, 180))
  return response.json()
}
const toggle = async (lang) => {
  await top.click()
  await p.locator('html[lang="' + lang + '"]').waitFor()
}
async function check(root) {
  const mixed = await root.evaluate((el) => {
    const found = []
    for (const node of el.querySelectorAll('*')) {
      if (!node.getClientRects().length || node.closest('[translate=no]')) continue
      for (const attr of ['title', 'aria-label', 'placeholder']) {
        if (node.hasAttribute(attr)) found.push(node.getAttribute(attr))
      }
      // A textarea's text node mirrors the user's editable value.
      if (node.matches('textarea')) continue
      for (const child of node.childNodes) if (child.nodeType === Node.TEXT_NODE) found.push(child.textContent)
    }
    return found.filter((x) => /\p{Script=Han}/u.test(x))
  })
  assert.deepEqual([...new Set(mixed)], [])
}
const role = async (key) => {
  const res = p.waitForResponse((r) => r.url().includes('/api/identity?'))
  await p.getByLabel('Switch demo role', { exact: true }).selectOption(key)
  assert.ok((await res).ok())
  await p.locator('.app[aria-busy=false]').waitFor()
}
const snap = async (name) => {
  await p.mouse.move(1, 1)
  await p.evaluate(async () => {
    scrollTo(0, 0)
    await document.fonts.ready
  })
  await p.screenshot({ path: '.local/screens/dialogue-' + name + '.png', animations: 'disabled' })
  const overflow = await p.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth + 1
      ? []
      : [...document.querySelectorAll('.app *')]
          .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
          .slice(0, 8)
          .map((el) => [el.tagName, el.className, el.getBoundingClientRect().right]),
  )
  if (name !== 'failure') assert.deepEqual(overflow, [], name + ' overflow ' + JSON.stringify(overflow))
}
const marker = randomUUID().slice(0, 8)
const plant = 'cq-' + marker,
  blank = 'empty-' + marker
const board = (s) => send(s, 'center/overview')
const plan = async (s, id) => (await board(s)).plans.find((x) => x.id === id)
async function setup(s, title) {
  await send('haohu', 'workspaces', { id: s, title, sandboxReview: 'on' })
  await p.reload()
  await p.locator('.top .ws select').selectOption(s)
  await see('Generate preview', launch)
  assert.equal((await state(s)).space.model_rev, 0)
}
async function install() {
  await click('Install package', launch)
  await launch.getByRole('button', { name: /Changqing Manufacturing/ }).click()
  await launch.getByRole('checkbox').check()
  await click('Preview installation', launch)
  await see('Submit for review', launch)
  await check(launch)
  await snap('changqing-preview')
  await click('Submit for review', launch)
  await p.waitForFunction(
    () => !document.querySelector('.launch button.primary')?.textContent.includes('Submit'),
  )
  await role('reviewer')
  await see('Approve and publish', launch)
  await launch.getByLabel('Review comments').fill('Verified the four sample records.')
  await click('Approve and publish', launch)
  await p.waitForFunction(() => !document.querySelector('#launch-reason'))
  await role('owner')
  assert.equal((await state(plant)).objects.length, 4)
}

export {
  origin,
  browser,
  errors,
  p,
  field,
  cc,
  launch,
  click,
  see,
  state,
  send,
  toggle,
  check,
  role,
  snap,
  plant,
  blank,
  plan,
  setup,
  install,
}

// Real application, PostgreSQL and Chromium. No provider or host connection.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import {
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
  setup,
  install,
} from './studio-browser.mjs'

const panel = cc.locator('.gl')
const subject = (key) => panel.locator('[data-asset="' + key + '"]')
const board = (space) => send(space, 'workspace', { action: 'status' })
async function ask(q) {
  const input = cc.locator('.cc-compose textarea:visible').last()
  await input.fill(q)
  const sent = p.waitForResponse(
    (res) => res.url().includes('/api/workspace?') && res.request().postDataJSON()?.question === q,
  )
  await input.locator('xpath=ancestor::form').locator('button[type=submit], button.primary').last().click()
  const response = await sent
  assert.equal(response.status(), 200, (await response.text()).slice(0, 100))
  await cc
    .locator('.ws-user')
    .getByText(q, { exact: true })
    .or(cc.locator('.ws-user').filter({ hasText: q }))
    .first()
    .waitFor()
  return response.json()
}

const opt = panel.locator('.opt')
async function open() {
  await click('Business glossary')
  await click('Term governance', panel)
  await click('Optimize', panel)
}
async function decide(action, title) {
  await opt.getByLabel('Decision notes').fill('Checked the asset, audience and replay.')
  await click(action, opt)
  await see(title, opt)
  await check(opt)
}
async function label() {
  await click('Quality', panel)
  await panel.getByLabel('Expected assets').selectOption('type:Device')
  await click('Save labels', panel)
  await see('Labeled', panel)
  await click('Optimize', panel)
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/?lang=en#center')
  await field('Request').waitFor()
  await ask('Define refund settlement')
  await ask('Semantic optimization')
  await check(opt)
  await toggle('zh-CN')
  await see('近三十天的查询信号', opt)
  await toggle('en')
  console.log('PASS Haohu · bilingual optimization from the main conversation')
  await setup(plant, 'Changqing Manufacturing')
  const cfg = await send(plant, 'access/overview')
  cfg.policy.mappings.find((m) => m.member === cfg.self).profiles.push('operator')
  await send(plant, 'access/publish', {
    previous: cfg.version,
    policy: cfg.policy,
    reason: 'Allow trial feedback from an operator in this test company',
  })
  await p.reload()
  await see('Generate preview', launch)
  await install()
  const q = 'Define industrial machinery'
  const original = await ask(q)
  assert.equal(original.terms.match.ids.length, 0)
  await click('View suggestions')
  await see('Suggested matches', opt)
  const target = opt.getByLabel('Target asset')
  const model = await send(plant, 'workspace', { action: 'learning', cursor: (await board(plant)).cursor })
  if (model.terms.learning.modelAvailable) {
    await opt.getByText('Local AI suggestion').first().waitFor({ timeout: 95000 })
    assert.equal(await target.inputValue(), 'type:Device')
  } else await target.selectOption('type:Device')
  await check(panel)
  await opt.getByLabel('Trial share').selectOption('50')
  await click('Replay queries', opt)
  await opt.locator('.learn-impact').waitFor()
  await opt.getByLabel('Min. labelers per group').selectOption('1')
  assert.equal(await opt.locator('.learn-impact').count(), 0)
  await click('Replay queries', opt)
  await see('Request trial review', opt)
  await check(panel)
  await panel.screenshot({ path: '.local/screens/optimization.png', animations: 'disabled' })
  await click('Request trial review', opt)
  await see('Awaiting trial approval', opt)
  assert.equal(await opt.getByText('Approve trial').count(), 0)
  await role('reviewer')
  await open()
  await decide('Approve trial', 'Trial in progress')
  assert.equal(await opt.getByText('Approve rollout').isDisabled(), true)
  const trial = []
  for (const key of ['owner', 'reviewer']) {
    await role(key)
    const d = await ask(q)
    trial.push(!!d.terms.optimized)
    if (d.terms.match.ids.length) await click('All terms', panel)
    await click('Term governance', panel)
    await label()
  }
  assert.deepEqual(trial.sort(), [false, true])
  await see('The trial meets its criteria', opt)
  await check(panel)
  await panel.screenshot({ path: '.local/screens/optimization-trial.png', animations: 'disabled' })
  await toggle('zh-CN')
  await see('灰度试用中', opt)
  await panel.screenshot({ path: '.local/screens/optimization-trial-zh.png', animations: 'disabled' })
  await toggle('en')
  await p.setViewportSize({ width: 390, height: 844 })
  await check(opt)
  await opt.screenshot({ path: '.local/screens/optimization-mobile.png', animations: 'disabled' })
  assert.ok(await panel.evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
  await p.setViewportSize({ width: 1440, height: 1000 })
  await decide('Approve rollout', 'Rolled out')
  await role('owner')
  assert.deepEqual((await ask(q)).terms.match.ids, ['type:Device'])
  const rows = await ask('Show industrial machinery records')
  assert.equal(rows.result.lines.length, 2)
  assert.deepEqual(rows.terms.match.ids, ['type:Device'])
  await role('operator')
  const employee = await ask(q)
  assert.ok(employee.terms.feedback)
  await cc.getByText('Rate this result', { exact: true }).click()
  await cc.getByLabel('Expected assets').selectOption('type:Device')
  await click('Save labels', cc)
  await see('Labeled', cc)
  await check(cc.locator('.ws-panel'))
  await role('reviewer')
  await open()
  await see('After rollout', opt)
  await decide('Roll back', 'Rolled back')
  await role('owner')
  assert.deepEqual((await ask(q)).terms.match.ids, [])
  console.log(
    'PASS Changqing · guidance, replay, independent start, both arms, measured rollout, rollback and mobile',
  )
  await setup(blank, 'Atlas Works')
  await click('Workspace', launch)
  await ask(q)
  await ask('Semantic optimization')
  await see('Publish a term or an ontology', opt)
  await check(panel)
  assert.equal((await board(blank)).terms.assets.length, 0)
  assert.equal(await opt.locator('.opt-trial').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS Blank · no targets, no inherited decisions')
} catch (error) {
  await p.screenshot({ path: '.local/screens/optimization-error.png' })
  console.error((await cc.innerText()).slice(-1150))
  throw error
} finally {
  await browser.close()
}

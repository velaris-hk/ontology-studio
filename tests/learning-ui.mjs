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
async function equivalent(zh, en, id) {
  const one = await ask('Define ' + en)
  assert.deepEqual(one.terms.match, { ids: [id], ambiguous: false }, en)
  await subject(id).waitFor()
  const two = await ask('解释' + zh)
  assert.deepEqual(one.terms.match, two.terms.match, zh)
  await subject(id).waitFor()
}

async function discover(name, text, useModel = false) {
  const history = panel.getByLabel('Include my recent questions')
  if (await history.isEnabled()) await history.uncheck()
  const model = panel.getByLabel('Draft bilingual definitions with local AI')
  const available = !!(await model.count())
  if (available && !useModel) await model.uncheck()
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) })
  const result = p.waitForResponse(
    (r) => r.url().includes('/api/workspace?') && r.request().postDataJSON()?.action === 'discoverTerms',
    { timeout: 100000 },
  )
  await click('Find terms', panel)
  const response = await result
  assert.ok(response.ok(), (await response.text()).slice(0, 120))
  const { terms } = await response.json()
  if (available && useModel) assert.equal(terms.learning.batch.model, 'used')
  await panel.locator('.learn-item').first().waitFor()
  return terms.learning.batch
}
async function review(space, key) {
  await click('Replay queries', panel)
  await panel.locator('.learn-impact').waitFor()
  await check(panel)
  await click('Submit terms for review', panel)
  await see('Submitted for review. The current terms stay in use until approval.')
  const item = (await board(space)).terms.assets.find((a) => a.id === key)
  assert.equal(item.version, 0)
  assert.ok(item.pending.assessment)
  await role('reviewer')
  await click('Business glossary')
  await panel.locator('[data-ref="' + key + '"]').click()
  await panel.locator('.learn-impact').waitFor()
  await panel.getByLabel('Terminology review comments').fill('Checked against the original policy.')
  await click('Approve and publish terms', panel)
  await see('Terms published. Source data is unchanged.')
  await role('owner')
  assert.equal((await board(space)).terms.assets.find((a) => a.id === key).version, 1)
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/?lang=en#center')
  await field('Request').waitFor()
  await equivalent('退款到账', 'refund settlement', 'type:Receipt')
  await ask('Business glossary')
  await click('Term governance', panel)
  await check(panel)
  const sales = await discover(
    'Glossary.csv',
    'Business term,Alias\nRefund settlement,Settlement advice\nReverse logistics,Inbound return\nExpense allocation,Cost split',
  )
  assert.deepEqual(sales.items.map((c) => c.targets[0]).sort(), [
    'type:Allocation',
    'type:Receipt',
    'type:ReturnParcel',
  ])
  await check(panel)
  const sizes = await panel.locator('.learn-item').evaluateAll((el) => el.map((row) => row.clientWidth))
  assert.ok(sizes.every((s) => s === sizes[0] && s > 500))
  await snap('learning-retail')
  await panel.screenshot({ path: '.local/screens/learning-retail.png', animations: 'disabled' })
  await toggle('zh-CN')
  await see('发现候选', panel)
  await snap('learning-retail-zh')
  await toggle('en')
  await panel.locator('.learn-item').filter({ hasText: 'Settlement advice' }).click()
  await click('Replay queries', panel)
  await panel.locator('.learn-impact').waitFor()
  await panel.getByLabel('English · Aliases').fill('Settlement advice X')
  assert.equal(await panel.locator('.learn-impact').count(), 0)
  await click('Cancel', panel)
  await panel.getByRole('button', { name: /Conflicts and duplicates/ }).click()
  await check(panel)
  await click('Discover', panel)
  await click('Clear candidates', panel)
  await panel.locator('input[type=file]').waitFor({ state: 'attached' })
  console.log('PASS Haohu Retail — three aliases, bilingual scan, conflict view, replay invalidation')
  await setup(plant, 'Changqing Manufacturing')
  await install()
  await ask('Define production cell')
  await ask('Term governance')
  await click('Quality', panel)
  await panel.getByLabel('Expected assets').selectOption('type:Device')
  await click('Save labels', panel)
  await see('Labeled', panel)
  await check(panel)
  await click('Discover', panel)
  await discover('Maintenance.txt', 'Machine is also called production cell.')
  await panel.locator('.learn-item').first().click()
  await review(plant, 'type:Device')
  await equivalent('设备', 'production cell', 'type:Device')
  const read = await ask('Term governance')
  assert.equal(read.terms.learning.metrics.labeled, 1)
  assert.ok(read.terms.learning.trend.length >= 2)
  await click('Quality', panel)
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('learning-mobile')
  await check(panel)
  await p.setViewportSize({ width: 1440, height: 1000 })
  console.log('PASS Changqing Manufacturing — labels, second reviewer, release metrics, mobile')
  await setup(blank, 'Atlas Works')
  await click('Workspace', launch)
  assert.equal((await board(blank)).terms.assets.length, 0)
  const initial = await ask('Term governance')
  const available = initial.terms.learning.modelAvailable
  const batch = await discover(
    available ? 'Policy.txt' : 'Terms.csv',
    available
      ? '停线复核：产线恢复运行前确认故障已经排除。'
      : 'Chinese name,English name,Chinese definition,English definition\n停线复核,Restart check,恢复生产前确认故障已经排除。,Confirm faults are resolved before restarting.',
    available,
  )
  await panel.locator('.learn-item').first().click()
  const enName = panel.getByLabel('English · Name', { exact: true })
  const enMeaning = panel.getByLabel('English · Definition')
  assert.ok((await enName.inputValue()).length > 1)
  assert.ok((await enMeaning.inputValue()).length > 8)
  await enName.fill('Restart check')
  const key = 'concept:' + batch.items[0].id
  await review(blank, key)
  if (await launch.getByRole('button', { name: 'Workspace', exact: true }).isVisible())
    await click('Workspace', launch)
  await equivalent('停线复核', 'restart check', key)
  assert.deepEqual((await ask('Define production cell')).terms.match.ids, [])
  assert.equal((await state(blank)).space.model_rev, 0)
  assert.doesNotMatch(JSON.stringify(await board(blank)), /Settlement advice|Machine hours/)
  assert.doesNotMatch(JSON.stringify(await board(plant)), /Restart check|Settlement advice/)
  assert.deepEqual(errors, [])
  if (available) {
    await ask('Term governance')
    await click('Clear candidates', panel)
    await panel.locator('input[type=file]').waitFor({ state: 'attached' })
    await discover('Glossary.txt', '账期冻结：对账期间暂停付款。')
    await click('Draft definitions', panel)
    await panel.getByText('Local AI assisted', { exact: true }).waitFor({ timeout: 95000 })
    await panel.locator('.learn-item').first().click()
    assert.ok((await panel.getByLabel('English · Definition').inputValue()).length > 6)
  }
  console.log(
    'PASS Blank — first concept without ontology writes, model:',
    batch.model,
    'tenant boundaries verified',
  )
} catch (error) {
  await snap('failure')
  console.error((await cc.innerText({ timeout: 1800 }).catch(() => '')).slice(0, 1200))
  throw error
} finally {
  await browser.close()
}

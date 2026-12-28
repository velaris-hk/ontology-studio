// Real application, PostgreSQL and Chromium. No provider or host connection.
import { ask, capture } from './semantic-capture.mjs'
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
  send,
  toggle,
  check,
  role,
  plant,
  blank,
  setup,
  install,
} from './studio-browser.mjs'

const panel = cc.locator('.gl')
const board = (space) => send(space, 'workspace', { action: 'status' })

const ops = panel.locator('.sop')
const q = 'Define industrial machinery'
const waitForCheck = async () => {
  const deadline = Date.now() + 45000
  do {
    const value = await send(plant, 'workspace', {
      action: 'optimization',
      cursor: (await board(plant)).cursor,
    })
    const data = value.terms.learning.tuning
    if (data.operations.checks.length || data.operations.patrol.stage === 'blocked') {
      assert.equal(data.operations.patrol.stage, 'active')
      assert.equal(data.operations.checks[0].proposed, 1, JSON.stringify(data.operations.checks))
      assert.equal(data.trials[0].state, 'pending')
      return
    }
    await new Promise((r) => setTimeout(r, 1000))
  } while (Date.now() < deadline)
  assert.fail('No scheduled inspection result')
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/?lang=en#center')
  await field('Request').waitFor()
  await ask('Semantic operations')
  await see('Semantic quality', ops)
  await check(panel)
  await toggle('zh-CN')
  await see('语义质量', ops)
  await toggle('en')
  console.log('PASS Haohu · operations dashboard from the conversation in both languages')
  await setup(plant, 'Changqing Manufacturing')
  await install()
  await ask('解释设备')
  await ask('Define device')
  await ask(q)
  await ask(q)
  await ask('Term governance')
  await click('Quality', panel)
  await panel.getByLabel('Expected assets').selectOption('type:Device')
  await click('Save labels', panel)
  await see('Labeled', panel)
  await panel.getByLabel('Recent questions').selectOption({ label: 'Define device' })
  await panel.getByLabel('Expected assets').selectOption('type:Device')
  await click('Save labels', panel)
  await see('Labeled', panel)
  await panel.getByLabel('Recent questions').selectOption({ label: '解释设备' })
  await panel.getByLabel('Expected assets').selectOption('type:Device')
  await click('Save labels', panel)
  await see('Labeled', panel)
  await click('Operations', panel)
  await ops.locator('.sop-patrol summary').click()
  await ops.getByRole('checkbox').check()
  await check(panel)
  await click('Enable monitoring', ops)
  await see('Monitoring on', ops)
  await p.goto('about:blank')
  console.log('Waiting for the first scheduled check')
  await waitForCheck()
  await p.goto(origin + '/?lang=en#center')
  await p.locator('.top .ws select').selectOption(plant)
  await ask('Semantic operations')
  await see('Monitoring on', ops)
  await see('Awaiting trial approval', ops)
  await ops.locator('details').first().locator('summary').click()
  await check(panel)
  await capture(panel, 'semantic-ops-en')
  await toggle('zh-CN')
  await see('待试用审核', ops)
  await capture(panel, 'semantic-ops-zh')
  await toggle('en')
  await p.setViewportSize({ width: 390, height: 844 })
  await capture(panel, 'semantic-ops-mobile')
  assert.ok(await ops.locator('.sop-inline-label').first().isVisible())
  await p.setViewportSize({ width: 360, height: 800 })
  await capture(panel, 'semantic-ops-narrow')
  await p.setViewportSize({ width: 1440, height: 1000 })
  await ops.locator('.sop-patrol summary').click()
  await check(panel)
  await click('Pause monitoring', ops)
  await see('Monitoring paused', ops)
  await role('reviewer')
  await ask('Semantic operations')
  await ops.locator('.sop-row').first().click()
  await check(panel)
  await ops.getByLabel('Decision notes').fill('Checked the sample and the proposed match.')
  await click('Approve trial', ops)
  await see('Trial in progress', ops)
  await see('Too few independent samples', ops)
  assert.equal(await ops.getByText('Approve rollout').isDisabled(), true)
  await ops.locator('.sop-impact summary').click()
  await check(panel)
  await role('owner')
  await ask(q)
  await cc.locator('.sop-follow summary').click()
  await click('Track next link change')
  await see('Outcome tracking on')
  if (!(await cc.getByText('Stop tracking', { exact: true }).isVisible()))
    await cc.locator('.sop-follow summary').click()
  await click('Stop tracking')
  await see('Track the outcome of this query')
  console.log(
    'PASS Changqing · background proposal, pause, independent review, tracking, bilingual layout and mobile',
  )
  await setup(blank, 'Atlas Works')
  await click('Workspace', launch)
  await ask('语义运营中心')
  await see('No trials to show.', ops)
  await check(panel)
  assert.equal(await ops.locator('.sop-row').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS Blank · no inherited checks or experiments')
} catch (error) {
  await p.screenshot({ path: '.local/screens/semantic-ops-error.png' })
  console.error((await cc.innerText().catch(() => '')).slice(-900))
  throw error
} finally {
  await browser.close()
}

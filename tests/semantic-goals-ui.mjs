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

const goals = panel.locator('.sg')
const prompt =
  'Semantic goals: recognition accuracy to 95%, coverage to 90%, contribution per case to CNY 120 within 30 days. Report weekly.'
async function waitForReport(count) {
  const deadline = Date.now() + 75000
  do {
    const x = await send(plant, 'workspace', { action: 'optimization', cursor: (await board(plant)).cursor })
    const data = x.terms.learning.tuning
    assert.equal(data.operations.patrol.stage, 'active')
    if (data.operations.goals.current.reports.length >= count) return data
    await new Promise((resolve) => setTimeout(resolve, 900))
  } while (Date.now() < deadline)
  assert.fail('No recap returned after leaving the page')
}
async function feedback(phrase, id, share = true) {
  const q = await ask(phrase.startsWith('解释') ? phrase : 'Define ' + phrase)
  await cc.getByText('Rate this result', { exact: true }).click()
  await cc.getByLabel('Expected assets').selectOption('type:' + id)
  if (share) await cc.getByLabel(/Share this phrase/).check()
  await click('Save labels')
  await see('Labeled')
  return q.terms.match
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/?lang=en#center')
  await field('Request').waitFor()
  const plan = await ask(prompt)
  await see('Submit goal for review', goals)
  await check(panel)
  const zh = await ask(
    '语义目标：30天内识别准确率达到95%，识别覆盖率至少90%，每案经营贡献至少120元，每周复盘。',
  )
  assert.deepEqual(
    zh.terms.learning.tuning.operations.goals.draft,
    plan.terms.learning.tuning.operations.goals.draft,
  )
  await toggle('zh-CN')
  await see('提交目标审核', goals)
  await toggle('en')
  console.log('PASS Haohu · one bilingual preview, same measurement and no write')
  await setup(plant, 'Changqing Manufacturing')
  const cfg = await send(plant, 'access/overview')
  cfg.policy.mappings.find((m) => m.member === cfg.self).profiles.push('operator')
  await send(plant, 'access/publish', {
    previous: cfg.version,
    policy: cfg.policy,
    reason: 'Allow voluntary feedback in this isolated company',
  })
  await p.reload()
  await see('Generate preview', launch)
  await install()
  await role('operator')
  await feedback('industrial machinery', 'Device')
  await feedback('production hall', 'Room')
  await role('owner')
  await ask(prompt)
  await see('Submit goal for review', goals)
  const editor = goals.getByLabel('Describe your goals')
  await editor.fill(
    'Recognition accuracy to 95%, coverage to 90%, link publication rate to 85% within 30 days. Report weekly.',
  )
  assert.equal(await goals.getByText('Submit goal for review').count(), 0)
  await click('Preview goals', goals)
  await see('Link publication rate', goals)
  await click('Submit goal for review', goals)
  await see('Awaiting goal approval', goals)
  assert.equal(await goals.getByText('Approve and start tracking').count(), 0)
  await role('reviewer')
  await ask('Semantic goals')
  await goals
    .getByLabel('Reason for decision')
    .fill('Reviewed the baseline, scope and weekly reporting schedule.')
  await check(panel)
  await capture(panel, 'semantic-goals-approval')
  await click('Approve and start tracking', goals)
  await see('Tracking goals', goals)
  await p.goto('about:blank')
  const first = await waitForReport(1)
  assert.equal(first.trials.length, 2)
  assert.ok(first.trials.every((t) => t.state === 'pending'))
  await p.goto(origin + '/?lang=en#center')
  await p.locator('.top .ws select').selectOption(plant)
  await role('operator')
  const zhLookup = await feedback('解释设备', 'Device', false)
  const enLookup = await feedback('Machine', 'Device', false)
  assert.deepEqual(zhLookup, enLookup)
  assert.deepEqual(zhLookup.ids, ['type:Device'])
  await feedback('industrial machinery', 'Device', false)
  await feedback('production hall', 'Room', false)
  await role('owner')
  await ask('Semantic goals')
  await see('Recap history', goals)
  await click('Request recap', goals)
  await see('Recap queued', goals)
  const second = await waitForReport(2)
  const report = second.operations.goals.current.latest
  assert.deepEqual(
    report.readings.map((r) => [r.samples, r.value, r.gap]),
    [
      [4, 50, 45],
      [4, 50, 40],
      [0, null, null],
    ],
  )
  assert.deepEqual(report.plans, first.operations.goals.current.latest.plans)
  assert.equal(second.operations.checks[0].proposed, 0)
  await click('Refresh goals', goals)
  await see('45 pp', goals)
  await check(panel)
  await capture(panel, 'semantic-goals-en')
  await toggle('zh-CN')
  await see('复盘记录', goals)
  await capture(panel, 'semantic-goals-zh')
  await toggle('en')
  await p.setViewportSize({ width: 390, height: 844 })
  await capture(panel, 'semantic-goals-mobile')
  await p.setViewportSize({ width: 360, height: 800 })
  await capture(panel, 'semantic-goals-narrow')
  await p.setViewportSize({ width: 1440, height: 1000 })
  await goals.locator('.sg-reports>summary').click()
  await goals
    .getByText(/On-demand recap/)
    .first()
    .click()
  await check(panel)
  await role('reviewer')
  await ask('Semantic goals')
  await goals.locator('summary').filter({ hasText: 'Close goal' }).click()
  await goals.getByLabel('Reason for decision').fill('End the isolated exercise.')
  await click('Close goal', goals)
  await see('Past goals', goals)
  console.log(
    'PASS Changqing · reviewed goal, closed-page planning, two proposals, on-demand recap, closure and mobile',
  )
  await role('owner')
  await setup(blank, 'Atlas Works')
  await click('Workspace', launch)
  await ask('语义目标：识别准确率提高10%')
  await see('No usable baseline', goals)
  await check(panel)
  assert.equal(await goals.locator('.sg-archive').count(), 0)
  await goals
    .getByLabel('Describe your goals')
    .fill('Recognition accuracy to 92% within 14 days, daily reports.')
  await click('Preview goals', goals)
  await see('Awaiting data', goals)
  assert.equal(await panel.locator('.sop-row').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS Blank · independent cold start, clarification and no shared plans')
} catch (error) {
  await p.screenshot({ path: '.local/screens/semantic-goals-error.png' })
  console.error((await cc.innerText({ timeout: 500 }).catch(() => '')).slice(-1400))
  throw error
} finally {
  await browser.close()
}

// The only stub in this suite is the model's structured JSON response.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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
  plan,
  setup,
  install,
} from './studio-browser.mjs'

async function run(s, label, publish) {
  const before = await state(s)
  const coverage = 'Which records are missing links?'
  await field('Request').fill(coverage)
  await click('Send')
  const result = cc.locator('.ws-result')
  await see('Only links between visible records count.', result)
  await check(result)
  const englishCoverage = await result.locator(':scope > p').first().innerText()
  await toggle('zh-CN')
  await see('这里只统计两端都可见的关联。', result)
  assert.equal(await cc.locator('.ws-user').innerText(), coverage)
  await toggle('en')
  assert.equal(await result.locator(':scope > p').first().innerText(), englishCoverage)
  await cc.locator('.ws-heading button').first().click()
  const code = s === blank ? 'Supplier' : 'Trial' + randomUUID().slice(0, 8)
  const request =
    (s === plant
      ? '新增供应商对象，保留原始标识 '
      : 'Create an eligibility rule for a new object type called ') + code
  if (s === plant) await toggle('zh-CN')
  await field(s === plant ? '业务需求' : 'Request').fill(request)
  const posted = p.waitForResponse((r) => r.url().includes('/center/converse?'))
  await click(s === plant ? '发送' : 'Send')
  const response = await posted
  assert.equal(response.request().headers()['x-studio-language'], s === plant ? 'zh-CN' : 'en')
  assert.ok((await response.json()).job)
  const english = 'How many days must a supplier be active?'
  const chinese = '供应商至少需要合作多少天？'
  await see(s === plant ? chinese : english)
  if (s === plant) await toggle('en')
  await see(english)
  await check(cc.locator('.studio-question'))
  await snap(label + '-question')
  await toggle('zh-CN')
  await see(chinese)
  await snap(label + '-zh')
  await toggle('en')
  await field('Request').fill('Require at least 30 days.')
  await click('Answer')
  await see('Submit for review')
  await see('Supplier eligibility')
  await see('at least 30 days of activity.')
  const id = await field('Configuration').inputValue()
  const item = await plan(s, id)
  assert.equal(item.body.turns[0].text, request)
  assert.equal(item.body.report.passed, item.body.report.total)
  assert.ok(item.body.report.total >= 2)
  assert.equal(item.body.value.types[0].key, code)
  assert.equal(item.body.value.rules[0].expression, code + '.days >= 30')
  assert.equal(item.body.value.display, undefined)
  await cc.locator('.cc-dialogue summary').click()
  await see(request, cc.locator('.cc-chat'))
  await see(english, cc.locator('.cc-chat'))
  await check(cc)
  await snap(label + '-en')
  await p.setViewportSize({ width: 390, height: 900 })
  await p.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1)
  await snap(label + '-narrow')
  await p.setViewportSize({ width: 1440, height: 1000 })
  await toggle('zh-CN')
  await see('供应商准入')
  await see('合作满 30 天才可准入')
  await see(chinese, cc.locator('.cc-chat'))
  await see('审核报告')
  await snap(label + '-report-zh')
  await toggle('en')
  assert.deepEqual(await plan(s, id), item)
  assert.equal((await state(s)).space.model_rev, before.space.model_rev)
  assert.deepEqual((await state(s)).objects, before.objects)
  await click('Submit for review')
  await see('An independent reviewer')
  await role('reviewer')
  const comment = publish ? '保留原文 · 30 days' : '请补充 30 天限制的依据'
  await field('Review comments').fill(comment)
  await check(cc)
  if (!publish) {
    await click('Return for changes')
    await see('Changes requested.')
    await see(comment)
    await toggle('zh-CN')
    await see('方案已退回，请按审核意见修改后重新验证。')
    await see(comment)
    await toggle('en')
    await check(cc)
    await role('owner')
    const rejected = await plan(s, id)
    assert.equal(rejected.stage, 'rejected')
    assert.notEqual(rejected.author, rejected.reviewer)
    assert.equal(rejected.review_note, comment)
    assert.equal((await state(s)).space.model_rev, before.space.model_rev)
    assert.deepEqual((await state(s)).objects, before.objects)
  } else {
    await click('Approve')
    await see('The changes are ready to publish')
    await role('owner')
    if (s === blank) await click('Workspace', launch)
    await cc.locator('.cc-recent button').filter({ hasText: 'Supplier eligibility' }).first().click()
    assert.equal(await field('Configuration').inputValue(), id)
    await click('Publish configuration')
    await see('Approved and published.')
    await cc.locator('.cc-note summary').click()
    await see('保留原文 · 30 days')
    await check(cc)
    const published = await plan(s, id)
    assert.equal(published.stage, 'published')
    assert.notEqual(published.author, published.reviewer)
    assert.equal(published.review_note, '保留原文 · 30 days')
    assert.deepEqual(published.body.report, item.body.report)
    assert.equal((await state(s)).space.model_rev, before.space.model_rev + 1)
    await snap(label + '-published')
  }
  console.log('PASS', label, { records: before.objects.length, tests: item.body.report.total, publish })
  return id
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/?lang=en#center')
  await field('Request').waitFor()
  assert.ok((await state('haohu')).objects.length)
  const pilotId = await run('haohu', 'haohu', false)
  await setup(plant, 'Changqing Manufacturing')
  await install()
  const plantId = await run(plant, 'changqing', true)
  await setup(blank, 'Atlas Works')
  const schema = 'Machine has ID, name and hours. Machine belongs to Workshop. Workshop has name.'
  await p.locator('#intent').fill(schema)
  await click('Generate preview', launch)
  await see('Proposed model · 2 object types, 1 relationship and 0 records.', launch)
  const initial = (await send(blank, 'modules', { action: 'status' })).record
  assert.equal(initial.body.materials.question, schema)
  assert.deepEqual(
    initial.body.blueprint.definition.types[0].fields.map((f) => f.label),
    ['ID', 'name', 'hours'],
  )
  await check(launch)
  await toggle('zh-CN')
  await see('建模建议 · 2 类对象', launch)
  await toggle('en')
  await snap('blank-model')
  await click('Withdraw request', launch)
  await see('Generate preview', launch)
  await click('Workspace', launch)
  const blankId = await run(blank, 'blank', true)
  assert.equal(await plan(plant, blankId), undefined)
  assert.equal(await plan(blank, plantId), undefined)
  assert.equal(await plan(blank, pilotId), undefined)
  assert.deepEqual(errors, [])
  console.log('PASS separate workspaces, original requests, approval comments and simulation reports')
} catch (error) {
  await snap('failure')
  console.error((await cc.innerText({ timeout: 2000 }).catch(() => '')).slice(-1150))
  throw error
} finally {
  await browser.close()
}

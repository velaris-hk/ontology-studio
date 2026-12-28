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
async function setupRule(space) {
  const modelRev = (await state(space)).space.model_rev
  const program = [
    {
      step: 'Custom1',
      label: '运行工时非负',
      expression: 'Device.hours >= 0',
      samples: [0, -1].map((n) => ({ label: 'hours ' + n, values: { 'Device.hours': n }, expected: n >= 0 })),
    },
  ]
  const { rev, state: result } = await send(space, 'rules/simulate', { parent: null, program, modelRev })
  assert.equal(result, 'simulated')
  const body = { rev, note: 'Verified 0 and -1 hours' }
  await send(space, 'rules/submit', body)
  await role('reviewer')
  await send(space, 'rules/review', { ...body, accept: true })
  await role('owner')
  await send(space, 'rules/publish', body)
  await p.reload()
  await field('Request').waitFor()
  return program[0]
}
async function submit() {
  await click('Submit terms for review', panel)
  await see('Submitted for review. The current terms stay in use until approval.')
}
async function approve(key) {
  await role('reviewer')
  await click('Business glossary')
  await panel.locator('[data-ref="' + key + '"]').click()
  await panel.getByLabel('Terminology review comments').fill('Confirmed against source · 审核原文')
  await click('Approve and publish terms', panel)
  await see('Terms published. Source data is unchanged.')
  await role('owner')
}
async function edit(key, zh, en) {
  await subject(key).waitFor()
  await click('Edit bilingual terms', panel)
  for (const [lang, values] of [
    ['Simplified Chinese', zh],
    ['English', en],
  ]) {
    for (const [i, label] of ['Name', 'Definition', 'Aliases', 'Industry terms'].entries())
      await panel.getByLabel(lang + ' · ' + label, { exact: true }).fill(values[i])
  }
  await submit()
  await approve(key)
}
async function verifyRaw(space, snapshot) {
  const after = await state(space)
  // Row order can change between reads. Keep every original field in the equality check.
  const stable = (rows) =>
    rows.toSorted(
      (a, b) =>
        String(a.id ?? a.rev).localeCompare(String(b.id ?? b.rev)) ||
        JSON.stringify(a).localeCompare(JSON.stringify(b)),
    )
  for (const key of ['facts', 'sources', 'objects', 'links', 'releases'])
    assert.deepEqual(stable(after[key]), stable(snapshot[key]), key)
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/?lang=en#center')
  await field('Request').waitFor()
  const retail = await state('haohu')
  assert.ok(retail.objects.length)
  await equivalent('退货物流', 'reverse logistics', 'type:ReturnParcel')
  await equivalent('到账金额', 'settled refund amount', 'field:Receipt.paidBack')
  await equivalent('成本分摊', 'expense allocation', 'type:Allocation')
  await equivalent('回执核销', 'receipt reconciliation', 'link:confirms')
  await ask('Define refund settlement')
  await subject('type:Receipt').waitFor()
  await check(panel)
  await snap('terms-retail')
  await toggle('zh-CN')
  await ask('解释退款到账')
  await subject('type:Receipt').waitFor()
  await snap('terms-retail-zh')
  await toggle('en')
  const zh = await ask('查询到账回执记录')
  const en = await ask('Show refund confirmation records')
  assert.deepEqual(zh.result, en.result)
  assert.ok(en.result.lines.length)
  await verifyRaw('haohu', retail)
  console.log('PASS Haohu', retail.objects.length, 'records, returns, settlement, allocation and receipt links')
  await setup(plant, 'Changqing Manufacturing')
  await install()
  const rule = await setupRule(plant)
  const original = await state(plant)
  assert.equal(Object.keys(original.terms.labels).length, 9)
  await equivalent('运行时长', 'machine hours', 'field:Device.hours')
  await equivalent('设备归属', 'workshop assignment', 'link:in_room')
  const one = await ask('Show production asset records')
  assert.deepEqual((await ask('List all production assets')).result, one.result)
  assert.equal(one.result.count, 2)
  assert.deepEqual(one.result, (await ask('查询机台记录')).result)
  await ask('Add alias Lathe fleet to equipment')
  const aliases = panel.getByLabel('English · Aliases')
  assert.match(await aliases.inputValue(), /Lathe fleet/)
  await toggle('zh-CN')
  await toggle('en')
  assert.match(await aliases.inputValue(), /Lathe fleet/)
  await submit()
  const pending = await board(plant)
  assert.equal(pending.terms.assets.find((a) => a.id === 'type:Device').version, 0)
  await approve('type:Device')
  await equivalent('生产设备', 'lathe fleet', 'type:Device')
  await ask('Define production asset')
  await subject('type:Device').waitFor()
  await click('Compare languages', panel)
  await see('生产设备', panel)
  await snap('terms-device')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('terms-mobile')
  await p.setViewportSize({ width: 1440, height: 1000 })
  await ask('Define rule:Custom1')
  await edit(
    'rule:Custom1',
    ['工时校验', '设备的累计工时不能为负。', '工时核对', '设备工时下限'],
    ['Hours check', 'Operating hours must be zero or greater.', 'Validate hours', 'Minimum operating hours'],
  )
  await equivalent('工时核对', 'minimum operating hours', 'rule:Custom1')
  const live = await board(plant)
  assert.equal(live.terms.assets.find((a) => a.id === 'rule:Custom1').context, rule.expression)
  const rules = await (await p.request.get(origin + '/api/rules/state?space=' + plant)).json()
  assert.deepEqual(rules.version.program, [rule])
  for (const hours of [-1, 0, 36]) {
    const evaluated = await send(plant, 'rules/probe', { rule, values: { 'Device.hours': hours } })
    assert.equal(evaluated.value, hours >= 0)
  }
  const visible = (await state(plant)).terms
  assert.equal(visible.labels['rule:Custom1'].zh, '工时校验')
  assert.equal(visible.labels['rule:Custom1'].en, 'Hours check')
  assert.ok(visible.labels['type:Device'].forms.includes('lathe fleet'))
  await verifyRaw(plant, original)
  await p.goto(origin + '/?lang=en#graph')
  await p.getByLabel('Search all objects', { exact: true }).fill('Lathe fleet')
  const machines = p.locator('tbody tr').filter({ hasText: 'Machine' })
  await machines.first().waitFor()
  assert.equal(await machines.count(), 2)
  await toggle('zh-CN')
  await p.getByLabel('搜索全部对象', { exact: true }).fill('机台')
  assert.equal(await p.locator('tbody tr').filter({ hasText: '设备' }).count(), 2)
  await toggle('en')
  await p.goto(origin + '/?lang=en#rules')
  await see('Hours check', p.locator('.rs-index'))
  await toggle('zh-CN')
  await see('工时校验', p.locator('.rs-index'))
  await toggle('en')
  await p.goto(origin + '/?lang=en#center')
  await field('Request').waitFor()
  console.log(
    'PASS Changqing',
    original.objects.length,
    'records, independent alias and rule reviews, unchanged expression and results',
  )
  await setup(blank, 'Atlas Works')
  assert.equal((await board(blank)).terms.assets.length, 0)
  const question = 'Supplier has name and days. Supplier belongs to Region. Region has code.'
  await p.locator('#intent').fill(question)
  await click('Generate preview', launch)
  await see('Submit for review', launch)
  const preview = await send(blank, 'modules', { action: 'status' })
  const type = preview.record.body.blueprint.definition.types.find((t) => t.label === 'Supplier')
  assert.ok(type)
  await click('Submit for review', launch)
  await p.waitForFunction(
    () => !document.querySelector('.launch button.primary')?.textContent.includes('Submit'),
  )
  await role('reviewer')
  await see('Approve and publish', launch)
  await launch.getByLabel('Review comments').fill('Verified the blank ontology.')
  await click('Approve and publish', launch)
  await p.waitForFunction(() => !document.querySelector('#launch-reason'))
  await role('owner')
  const clean = await state(blank)
  const id = 'type:' + type.key
  await ask('Define ' + id)
  await edit(
    id,
    ['供应商', '提供原材料的合作单位。', '供方', '产能资源'],
    ['Supplier', 'A company that supplies raw materials.', 'Vendor', 'Production asset'],
  )
  await equivalent('供方', 'production asset', id)
  const third = await board(blank)
  assert.doesNotMatch(JSON.stringify(third.terms), /Lathe fleet|Machine hours|Refund settlement/)
  assert.equal(third.terms.assets.filter((a) => a.version > 0).length, 1)
  await verifyRaw(blank, clean)
  const switched = p.waitForResponse(
    (res) =>
      res.url().includes('/api/workspace?space=' + plant) && res.request().postDataJSON()?.action === 'status',
  )
  await p.locator('.top .ws select').selectOption(plant)
  assert.ok((await switched).ok())
  await p.locator('.app[aria-busy=false]').waitFor()
  await field('Request').waitFor()
  await equivalent('机台', 'production asset', 'type:Device')
  assert.doesNotMatch(JSON.stringify((await board(plant)).terms), /raw materials|Refund settlement/)
  assert.deepEqual(errors, [])
  console.log(
    'PASS blank company',
    clean.objects.length,
    'records, shared phrase resolved independently after tenant switch',
  )
} catch (error) {
  await snap('failure')
  console.error((await cc.innerText({ timeout: 1800 }).catch(() => '')).slice(0, 850))
  throw error
} finally {
  await browser.close()
}

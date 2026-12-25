// Opt-in pilot for the disposable equipment workspace only. Both human roles are simulated.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1350, height: 900 } })
  p.setDefaultTimeout(16000)
  const origin = 'http://127.0.0.1:39850'
  const state = async (s) => (await p.request.get(origin + '/api/state?space=' + s)).json()
  const host = await state('haohu')
  assert.equal(host.integration.name, '皓湖电商 · 本体隔离联调')
  const start = await state('trial24')
  assert.equal(start.access.mode, 'local_implicit')
  assert.equal(start.space.title, '新企业 · 设备与车间')
  assert.equal(start.runs.length, 0)
  const query = async (key, data = {}) =>
    (
      await p.request.post(origin + '/api/center/' + key + '?space=trial24', { headers: { origin }, data })
    ).json()
  const plans = async () => (await query('overview')).plans
  const info = await query('founder', { action: 'status' })
  assert.ok(info.published && info.workspace === '设备与车间')
  const edit = process.argv.includes('--edit')
  const text = edit
    ? '把巡检记录对象 Inspection 的 hours 属性显示名修改为「当班巡检时长」，保留所有现有规则和其他字段。'
    : '新增独立的巡检记录对象 Inspection，包含必填文本属性 serial（设备编码）和必填整数属性 hours（巡检时长）。不新增规则、连接或权限。'
  const match = (plan) => plan.body.turns.some((t) => t.text === text)
  const previous = (await plans()).find(match)
  if (!previous) assert.equal(start.space.model_rev, edit ? 1 : 0)
  const button = (name) => p.getByRole('button', { name, exact: true })
  const pick = async (next) => {
    await p.getByLabel('切换演练身份').selectOption(next)
    if (next === 'owner') await p.locator('.fa').waitFor()
    else await button('图谱审核').waitFor()
  }
  const focus = async (id) => {
    await p.getByLabel('配置方案').selectOption(id)
  }
  const wait = async (predicate) => {
    for (let i = 0; i < 175; i++) {
      const row = (await plans()).find(match)
      if (row && predicate(row)) return row
      const warning = await p.locator('.cc-warning,[role=alert]').allInnerTexts()
      if (warning.length) throw Error(warning.join(' ').slice(0, 120))
      if (row?.stage === 'clarifying') throw Error('More information requested')
      await p.waitForTimeout(1600)
    }
    throw Error('Timed out')
  }
  p.on('dialog', (d) => d.accept())
  await p.goto(origin + '/#center')
  await p.getByLabel('切换工作区').selectOption('trial24')
  await p.locator('.cc-top p').filter({ hasText: '新企业 · 设备与车间' }).waitFor()
  await p.locator('.fa').waitFor()
  if (!previous) {
    await p.getByLabel('业务需求').fill(text)
    await button('发送').click()
  } else await focus(previous.id)
  const draft = await wait((t) => t.stage !== 'clarifying')
  console.log('plan', draft.stage, !!draft.job_id)
  if (draft.stage === 'draft') {
    if (!draft.body.report && (await button('模拟验证').isVisible())) await button('模拟验证').click()
    await button('提交审核').waitFor({ timeout: 160000 })
    const ready = await wait((t) => !!t.body.report)
    assert.equal(ready.body.report.total, ready.body.report.passed)
    assert.ok(ready.body.receipts.some((t) => t.tokens > 0))
    if (edit) {
      assert.ok(
        ready.body.value.edits.some(
          (e) => e.kind === 'label' && e.field === 'hours' && e.label === '当班巡检时长',
        ),
      )
    } else assert.ok(ready.body.value.types.some((t) => t.key === 'Inspection'))
    assert.equal((await state('trial24')).space.model_rev, start.space.model_rev)
    await button('提交审核').click()
    await wait((t) => t.stage === 'pending')
    console.log('PASS model gateway, simulation, no publication before submission')
  }
  if (!['approved', 'published'].includes(draft.stage)) {
    await pick('reviewer')
    await p.getByLabel('审核意见').fill('核实演练设备巡检字段、模型结构和变更范围')
    await button('审核通过').click()
    await wait((t) => t.stage === 'approved')
    console.log('PASS separate reviewer')
    await pick('owner')
    await focus(draft.id)
  }
  if (draft.stage !== 'published') {
    await button('发布整套配置').click()
    await wait((t) => t.stage === 'published')
  }
  const actual = (await state('trial24')).space.model_rev
  if (previous?.stage === 'published') assert.equal(actual, start.space.model_rev)
  else assert.equal(actual, edit ? 2 : 1)
  assert.equal((await query('founder', { action: 'status' })).release, info.release)
  assert.equal((await state('haohu')).space.model_rev, host.space.model_rev)
  assert.equal(new URL(p.url()).hash, '#center')
  console.log('PASS configuration published, unchanged graph pin, separate shop, same page')
} finally {
  await browser.close()
}

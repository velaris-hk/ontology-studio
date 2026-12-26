// Opt-in, persistent exercise. Never run against a customer workspace.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFile, mkdir } from 'node:fs/promises'
const origin = 'http://127.0.0.1:39850'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1400, height: 1060 } })
p.setDefaultTimeout(18000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const state = async (s) => (await p.request.get(origin + '/api/state?space=' + s)).json()
const api = async (s, path, data, status = 200) => {
  const res = await p.request.post(origin + '/api/' + path + '?space=' + s, {
    headers: { origin },
    data,
    timeout: 100000,
  })
  const r = await res.json()
  assert.equal(res.status(), status, path + ' ' + (r.error ?? ''))
  return r
}
const desk = (s) => api(s, 'workspace', { action: 'status' })
const by = (name) => p.getByLabel(name, { exact: true })
const button = (name) => p.getByRole('button', { name, exact: true }).first()
const ws = p.locator('.ws-panel')
const action = (name) =>
  p.waitForResponse((r) => r.url().includes('/api/workspace?') && r.request().postDataJSON().action === name, {
    timeout: 100000,
  })
const doAction = async (name, click) => {
  const done = action(name)
  await click()
  const r = await done
  const d = await r.json()
  assert.ok(r.ok(), d.error)
  await p.locator('.ws-panel[aria-busy=false]').waitFor()
  return d
}
const role = async (key) => {
  const waiting = action('status')
  await by('切换演练身份').selectOption(key)
  assert.ok((await waiting).ok())
  if (key === 'owner') await p.locator('.ws-drawer').waitFor()
  else await p.locator('.ws-panel[aria-busy=false]').waitFor()
}
const ask = async (question, owner = false) => {
  const input = by(owner ? '业务需求' : '业务提问')
  await input.fill(question)
  return doAction('ask', () => button('发送').click())
}
const shot = async (tag, width = 1400) => {
  await p.setViewportSize({ width, height: 1060 })
  await p.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    return document.fonts.ready
  })
  await p.waitForTimeout(250)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'overflow ' + width)
  await p.screenshot({ path: '.local/screens/impact-' + tag + '-' + width + '.png', fullPage: true })
}

import { fields, revisedText } from './impact-fixture.mjs'
const observe = process.argv.includes('--observe-and-isolate')
const target = 'haohu',
  plant = 'plant25'
const settings = { prevention: 50, checkSeconds: 0, unitCostFen: 600 }
const cases = { O04: 'D1011-L1', O09: 'D1010-L1', R12: 'D1012-L1' }
const base = (node) => (node === 'R12' ? 2 : 1)
const item = (d, node) => d.memory.governance.reports.find((r) => r.scenario === cases[node])
const open = async (r) => {
  const record = ws.locator('.kg-record').filter({ hasText: r.title })
  const summary = record.locator(':scope > summary')
  await summary.waitFor()
  if (!(await record.evaluate((el) => el.open))) await summary.click()
  return record
}
const changeSpace = async (s) => {
  const waiting = action('status')
  await by('切换工作区').selectOption(s)
  assert.ok((await waiting).ok())
  await p.locator('.ws-drawer').waitFor()
}
const specific = (record, name) => record.getByRole('button', { name, exact: true })
const beforeCheck = (i, node) => {
  assert.equal(i.edition, base(node))
  assert.deepEqual(i.added, [fields[node]])
  assert.equal(i.covered, 2)
  assert.equal(i.before.cases, node === 'R12' ? 4 : 8)
  assert.equal(i.excluded, 0)
  assert.equal(i.before.reworkPct, 100)
  assert.equal(i.projected.reworkPct, node === 'R12' ? 75 : 87.5)
  assert.equal(i.before.costFen, 1200)
  assert.equal(i.projected.costFen, node === 'R12' ? 1050 : 1125)
  assert.ok(i.projected.seconds < i.before.seconds)
  assert.equal(i.before.contributionFen, node === 'R12' ? 24500 : 25000)
  assert.equal(i.before.contributionFen, i.projected.contributionFen)
  for (const channel of ['native', 'agent']) assert.equal(i.byEntry[channel].covered, 1)
}
const review = async (r, node) => {
  const record = await open(r)
  const change = r.change
  assert.ok(change.canReview && !change.stale)
  if (node) beforeCheck(change.impact, node)
  const approved = {
    action: 'reviewRevision',
    id: r.id,
    token: r.token,
    request: change.id,
    step: 'approve',
    note: '演练核对回放结果',
    cursor: (await desk(node ? target : plant)).cursor,
  }
  if (node) await api(target, 'workspace', { ...approved, impactStamp: '0'.repeat(64) }, 409)
  await record
    .getByLabel('修订审核意见')
    .fill(node ? '演练，已核对历史样本、假设及两个入口。' : '演练，确认没有可比案件，按制造交接规范独立审核。')
  if (node === 'O04') await shot('review', 768)
  return doAction('reviewRevision', () => specific(record, '确认发布新版').click())
}
const verifyRead = async (d) => {
  const { checks } = JSON.parse(await readFile('.local/impact28-after-recovery-verified.json'))
  await ws.locator('.kg-ai').filter({ hasText: 'AI 已为 3 条知识提出建议' }).waitFor({ timeout: 99000 })
  console.log('PASS AI reviewed the three post-release gaps')
  const beforeHistory = d.history
  const refreshed = await doAction('status', () =>
    p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
  )
  assert.deepEqual(refreshed.history, beforeHistory)
  assert.deepEqual(refreshed.memory.governance.reports, d.memory.governance.reports)
  console.log('PASS effect refresh without adding conversation turns')
  assert.ok(checks.length === 6 && checks.every((c) => c.delivery === 'accept' && c.adopted))
  for (const node of Object.keys(cases)) {
    const r = item(d, node)
    assert.equal(r.versions[0].number, base(node) + 1)
    const track = r.versions[0].tracking
    beforeCheck(track.forecast, node)
    assert.equal(track.actual.cases, 2)
    assert.equal(track.actual.costFen, 1200)
    assert.equal(track.actual.reworkPct, 100)
    assert.equal(track.actual.contributionFen, track.forecast.before.contributionFen)
    assert.equal(track.byEntry.native.cases, 1)
    assert.equal(track.byEntry.agent.cases, 1)
    assert.ok(track.alerts.includes('返工率高于预计') && r.findings.some((f) => f.kind === 'drift'))
    assert.ok(track.actual.seconds > 0)
    const card = await open(r)
    const comparison = card.getByLabel('发布后效果')
    await comparison.waitFor()
    await card.locator('.kg-advice').waitFor()
    assert.match(await comparison.innerText(), /审核成本高于预计/)
    const channel = comparison.getByLabel('按办理入口比较')
    for (const kind of ['native', 'agent']) {
      await channel.selectOption(kind)
      assert.match(await comparison.innerText(), /已签收 1 案/)
    }
    await channel.selectOption('all')
    if (node === 'R12') {
      for (const width of [1400, 768, 390, 360]) await shot('observed', width)
      await p.setViewportSize({ width: 1400, height: 1060 })
    }
    await card.locator(':scope > summary').click()
    console.log(
      'PASS measured rework above forecast',
      node,
      'duration old, projected, observed',
      track.forecast.before.seconds,
      track.forecast.projected.seconds,
      track.actual.seconds,
    )
  }
  const foreign = item(d, 'O04')
  const draft = {
    action: 'previewImpact',
    id: foreign.id,
    token: foreign.token,
    wording: foreign.guidance + ' 提交前核对其他记录。',
    settings,
  }
  await role('operator')
  const op = await ask('知识修订影响')
  assert.equal(op.memory.governance, undefined)
  await api(target, 'workspace', { ...draft, cursor: op.cursor }, 403)
  await role('owner')
  const haohu = await desk(target)
  await changeSpace(plant)
  let other = await ask('知识修订影响', true)
  assert.doesNotMatch(JSON.stringify(other), /D101[012]-L1|退货运单号|分摊批次号|支付流水号/)
  assert.doesNotMatch(JSON.stringify(haohu), /包装机归属|A100|一号车间/)
  assert.equal(other.memory.governance.reports.length, 1)
  const machine = other.memory.governance.reports[0]
  assert.match(machine.title, /包装机归属/)
  assert.equal(machine.metrics.uses, 0)
  await api(plant, 'workspace', { ...draft, cursor: other.cursor }, 403)
  await api(plant, 'workspace', { ...draft, cursor: haohu.cursor }, 409)
  await api(
    plant,
    'workspace',
    {
      action: 'proposeRevision',
      id: foreign.id,
      token: foreign.token,
      cursor: other.cursor,
      request: crypto.randomUUID(),
      reason: '验证企业隔离',
      settings,
      wording: draft.wording,
      impactStamp: foreign.versions[0].tracking.forecast.stamp,
    },
    403,
  )
  const clarification = '提交前核对设备编号并记录交接车间。'
  const old = machine.versions.at(-1).wording
  if (machine.versions.length === 1 && !machine.change) {
    const card = await open(machine)
    await specific(card, '起草修订').click()
    await by('修订内容').fill(old + ' ' + clarification)
    await by('修订原因').fill('演练，补充长青设备交接要求')
    await card.getByText('暂无可比的已签收案件，无法估算变化。').waitFor()
    await shot('factory', 390)
    await p.setViewportSize({ width: 1400, height: 1060 })
    other = await doAction('proposeRevision', () => specific(card, '提交修订审核').click())
  }
  await role('reviewer')
  const audit = await ask('查看待审核修订')
  await api(
    plant,
    'workspace',
    {
      action: 'reviewRevision',
      cursor: audit.cursor,
      request: crypto.randomUUID(),
      id: foreign.id,
      token: foreign.token,
      step: 'approve',
      note: '应拒绝跨企业审核',
    },
    403,
  )
  let managed = audit.memory.governance.reports[0]
  if (managed.change) {
    assert.equal(managed.change.wording, old + ' ' + clarification)
    assert.equal(managed.change.impact.before.cases, 0)
    managed = (await review(managed)).memory.governance.reports[0]
  }
  assert.equal(managed.versions[0].number, 2)
  assert.equal(managed.versions[0].tracking.actual.cases, 0)
  await role('operator')
  const hidden = await ask('企业知识')
  assert.equal(hidden.memory.governance, undefined)
  assert.ok(hidden.memory.items.some((i) => i.guidance.includes(clarification)))
  await api(plant, 'workspace', { ...draft, id: managed.id, token: managed.token, cursor: hidden.cursor }, 403)
  await p.reload()
  await ws.locator('.kn-article').first().waitFor()
  assert.doesNotMatch(await ws.innerText(), /支付流水号|退货运单号|分摊批次号|历史案件回放/)
  console.log('PASS independent manufacturing V2, no fabricated estimates, cross-tenant and role denials')
}
try {
  const lab = await state(target),
    factory = await state(plant)
  assert.equal(lab.access.mode, 'local_implicit')
  assert.equal(lab.integration.name, '皓湖电商 · 本体隔离联调')
  assert.ok(lab.integration.online && !lab.runs.some((r) => ['need', 'waiting', 'running'].includes(r.state)))
  assert.equal(factory.access.mode, 'local_implicit')
  assert.equal(factory.space.title, '长青制造 · 关联维护演练')
  const { checks } = JSON.parse(await readFile('.local/impact28-before-recovery-verified.json'))
  assert.ok(
    checks.length === 6 &&
      checks.every(
        (c) => c.delivery === 'accept' && lab.runs.some((r) => r.id === c.id && r.source_mode === 'synthetic'),
      ),
  )
  await mkdir('.local/screens', { recursive: true })
  const ready = action('status')
  await p.goto(origin + '/#center')
  await ready
  let d = await ask('回放知识修订影响，跟踪发布后效果', true)
  assert.equal(d.memory.governance.reports.length, 3)
  if (observe) await verifyRead(d)
  else {
    assert.ok(d.memory.ai)
    for (const node of Object.keys(cases)) {
      const r = item(d, node)
      if (r.versions.length === base(node) + 1) {
        beforeCheck(r.versions[0].tracking.forecast, node)
        continue
      }
      assert.equal(r.versions.length, base(node))
      const wording = r.guidance + ' ' + revisedText(node)
      if (r.change) {
        assert.equal(r.change.wording, wording)
        beforeCheck(r.change.impact, node)
        continue
      }
      const card = await open(r)
      await specific(card, '查看修订建议').click()
      assert.ok((await by('修订内容').inputValue()).includes(revisedText(node)))
      await by('修订内容').fill(wording)
      await by('修订原因').fill('演练，按历史退回意见增加送审前核对')
      await card.locator('.ki-draft summary').first().click()
      await by('审核单价（元/次）').fill('6')
      await card.locator('.ki-model').filter({ hasText: 'AI 优化建议' }).waitFor({ timeout: 99000 })
      await specific(card, '将优化建议写入修订原因').click()
      const body = { action: 'previewImpact', cursor: d.cursor, id: r.id, token: r.token, wording, settings }
      const snapshot = (await api(target, 'workspace', body)).memory.governance.preview.impact
      beforeCheck(snapshot, node)
      const request = crypto.randomUUID()
      const tampered = {
        ...body,
        request,
        action: 'proposeRevision',
        reason: '验证防止修改',
        impactStamp: snapshot.stamp,
      }
      await api(target, 'workspace', { ...tampered, settings: { ...settings, prevention: 100 } }, 409)
      await api(target, 'workspace', { ...tampered, wording: wording + '另改条款。' }, 409)
      if (node === 'O04') for (const width of [1400, 768, 390, 360]) await shot('forecast', width)
      await p.setViewportSize({ width: 1400, height: 1060 })
      d = await doAction('proposeRevision', () => specific(card, '提交修订审核').click())
      assert.deepEqual(item(d, node).change.impact, snapshot)
      console.log('PASS AI proposal, sensitivity and wording guards', node)
    }
    await role('operator')
    const op = await ask('企业知识')
    assert.ok(!op.memory.governance)
    for (const node of Object.keys(cases))
      if (item(d, node).change) assert.ok(!JSON.stringify(op).includes(revisedText(node)))
    await role('reviewer')
    let auditor = await ask('查看待审核修订')
    for (const node of Object.keys(cases)) {
      const r = item(auditor, node)
      if (!r.change) continue
      assert.equal(r.change.wording, r.guidance + ' ' + revisedText(node))
      auditor = await review(r, node)
      const updated = item(auditor, node)
      assert.equal(updated.versions[0].number, base(node) + 1)
      assert.deepEqual(updated.versions[0].tracking.forecast, r.change.impact)
      assert.equal(updated.versions[0].tracking.actual.cases, 0)
      console.log('PASS publication with original forecast, waiting for observations', node)
    }
    await role('operator')
    const read = await ask('企业知识')
    for (const node of Object.keys(cases))
      assert.ok(read.memory.items.some((i) => i.guidance.includes(revisedText(node))))
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

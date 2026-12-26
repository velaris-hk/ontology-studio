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
  await p.screenshot({ path: '.local/screens/governance-' + tag + '-' + width + '.png', fullPage: true })
}
const cost = (d) => d.memory.governance.reports.find((r) => r.scenario === 'D1012-L1')
const record = ws.locator('.kg-record').filter({ hasText: '成本分摊 · ' })
const switchSpace = async (s) => {
  const ready = action('status')
  await by('切换工作区').selectOption(s)
  assert.ok((await ready).ok())
}
const article = async () => {
  await record.locator(':scope > summary').waitFor()
  if (!(await record.evaluate((el) => el.open))) await record.locator(':scope > summary').click()
}
const target = 'haohu',
  plant = 'plant25'
const note = '跨期分摊先核对原成交期、分摊月份和退回凭证。'
try {
  const lab = await state(target),
    factory = await state(plant)
  assert.equal(lab.access.mode, 'local_implicit')
  assert.equal(lab.integration.name, '皓湖电商 · 本体隔离联调')
  assert.ok(lab.integration.online && !lab.runs.some((r) => ['running', 'waiting', 'need'].includes(r.state)))
  assert.equal(factory.access.mode, 'local_implicit')
  assert.equal(factory.space.title, '长青制造 · 关联维护演练')
  const { checks } = JSON.parse(await readFile('.local/governance27-recovery-verified.json'))
  assert.equal(checks.length, 6)
  assert.equal(checks.filter((c) => c.adopted === true).length, 5)
  assert.ok(checks.every((c) => c.knowledge && lab.runs.some((r) => r.id === c.id && r.state === 'accepted')))
  await mkdir('.local/screens', { recursive: true })
  const ready = action('status')
  await p.goto(origin + '/#center')
  await ready
  const model = action('refineRevision')
  const before = await ask('知识治理，查看采纳率和执行偏差', true)
  const g = before.memory.governance
  const m = g.metrics
  const readOnly = process.argv.includes('--read')
  const replayed = cost(before).versions.length === 2 && cost(before).versions[0].metrics.uses === 2
  if (readOnly) assert.ok(replayed)
  if (replayed) {
    const { checks: next } = JSON.parse(await readFile('.local/edition27-recovery-verified.json'))
    assert.ok(next.length === 6 && next.every((c) => c.adopted && !checks.some((x) => x.id === c.id)))
    assert.deepEqual(
      [m.uses, m.native, m.agent, m.adopted, m.declined, m.eligible, m.effective, m.rework, m.issues, m.period],
      [18, 9, 9, 11, 1, 11, 11, 18, 12, 1],
    )
    console.log('PASS both new entries used V2 for cost allocation and V1 for unchanged guidance')
  } else
    assert.deepEqual(
      [m.uses, m.native, m.agent, m.adopted, m.declined, m.eligible, m.effective, m.rework, m.issues, m.period],
      [12, 6, 6, 5, 1, 5, 5, 12, 8, 1],
    )
  assert.equal(g.reports.length, 3)
  assert.ok(g.reports.every((r) => r.metrics.uses === (replayed ? 6 : 4)))
  await ws.locator('.kg').waitFor()
  assert.match(await ws.locator('.kg-stats').innerText(), replayed ? /91\.7%/ : /83\.3%/)
  if (!replayed)
    console.log('PASS twelve references, six explicit decisions, five met outcome checks, twelve with rework')
  assert.ok(before.memory.ai, 'the opt-in pilot requires a configured model')
  const modelResult = await model
  const analysis = await modelResult.json()
  assert.ok(modelResult.ok(), analysis.error)
  const suggestions = analysis.memory.governance.advice
  assert.equal(suggestions.length, g.reports.filter((r) => r.canPropose && r.findings.length).length)
  assert.ok(suggestions.every((x) => g.reports.some((r) => r.token === x.token) && x.text.length >= 6))
  await ws
    .locator('.kg-ai')
    .filter({ hasText: 'AI 已为 ' + suggestions.length + ' 条知识提出建议' })
    .waitFor()
  console.log('PASS automatic AI review of three scoped articles, operator text left untouched')
  const first = cost(before)
  let pending = first.change
  if (first.versions.length === 1) {
    assert.ok(
      first.findings.some((i) => i.kind === 'deviation') && first.findings.some((i) => i.kind === 'declined'),
    )
    assert.match(first.suggestion, /跨期/)
    await article()
    if (!pending) {
      await button('查看修订建议').click()
      await button('加入 AI 建议').click()
      const recommendation = suggestions.find((s) => s.token === first.token).text
      assert.ok(recommendation.length >= 6)
      assert.ok((await by('修订内容').inputValue()).includes(recommendation))
      console.log('PASS configured model suggested a review action, no automatic publication')
      // Simulate a maintainer choosing the exact text. Never auto-publish model output.
      await by('修订内容').fill(first.guidance + ' ' + note)
      await by('修订原因').fill('演练反馈指出跨期分摊缺少月份核对说明')
      for (const width of [1400, 768, 390, 360]) await shot('draft', width)
      await p.setViewportSize({ width: 1400, height: 1060 })
      pending = cost(await doAction('proposeRevision', () => button('提交修订审核').click())).change
    }
    assert.ok(pending.canCancel && !pending.canReview)
    assert.equal(pending.wording, first.guidance + ' ' + note)
    await role('operator')
    const business = await ask('成本分摊的处理经验')
    assert.equal(business.memory.governance, undefined)
    assert.equal(business.memory.items.find((i) => i.id === first.id).guidance, first.guidance)
    assert.ok(!JSON.stringify(business).includes(note))
    await api(
      target,
      'workspace',
      {
        action: 'reviewRevision',
        cursor: business.cursor,
        request: pending.id,
        id: first.id,
        token: first.token,
        step: 'approve',
        note: '越权应拒绝',
      },
      403,
    )
    await role('reviewer')
    const review = await ask('查看待审核修订')
    const item = cost(review)
    assert.ok(item.change.canReview && !item.change.stale && !item.change.canCancel)
    assert.equal(item.change.wording, first.guidance + ' ' + note)
    await article()
    await by('修订审核意见').fill('演练，已核对原案和跨期说明。沿用原范围。')
    await shot('review', 768)
    const after = await doAction('reviewRevision', () => button('确认发布新版').click())
    assert.equal(cost(after).change, undefined)
    await role('owner')
  } else {
    assert.equal(first.versions.length, 2)
    if (replayed) {
      await article()
      await button('查看修订建议').click()
      const draft = by('修订内容')
      const selected = suggestions.find((s) => s.token === first.token)
      const original = await draft.inputValue()
      await button('加入 AI 建议').click()
      assert.equal(await draft.inputValue(), original + ' ' + selected.text)
      await record.getByRole('button', { name: '取消', exact: true }).click()
      assert.equal(cost(await desk(target)).change, undefined)
    }
  }
  const after = first.versions.length > 1 ? before : await ask('查看知识版本', true)
  const revised = cost(after)
  assert.deepEqual(
    revised.versions.map((v) => [v.number, v.metrics.uses]),
    [
      [2, replayed ? 2 : 0],
      [1, 4],
    ],
  )
  assert.equal(revised.guidance, revised.versions[1].wording + ' ' + note)
  assert.equal(revised.metrics.declined, 1)
  await article()
  await record.locator('.kg-log summary').click()
  for (const width of [1400, 768, 390, 360]) {
    await shot('editions', width)
    assert.ok(
      await ws
        .locator('.kg-stats dd')
        .evaluateAll((list) =>
          list.every(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 &&
              el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1,
          ),
        ),
    )
  }
  await p.setViewportSize({ width: 1400, height: 1060 })
  assert.match(await record.innerText(), /V2/)
  assert.match(await record.innerText(), /V1/)
  await role('operator')
  const read = await ask('成本分摊的处理经验')
  assert.equal(read.memory.items.find((i) => i.id === revised.id)?.guidance, revised.guidance)
  assert.ok(!read.memory.governance)
  assert.equal(await ws.locator('.kg').count(), 0)
  console.log('PASS published V2 is available to operations, V1 retains four historic references')
  await switchSpace(plant)
  if ((await by('切换演练身份').inputValue()) !== 'owner') await role('owner')
  const other = await ask('知识治理', true)
  assert.equal(other.memory.governance.metrics.uses, 0)
  assert.equal(other.memory.governance.reports.length, 1)
  const plantItem = other.memory.governance.reports[0]
  assert.match(plantItem.title, /包装机归属/)
  assert.doesNotMatch(JSON.stringify(other), /D101[012]-L1|支付渠道到账确认单|分摊月份/)
  assert.doesNotMatch(JSON.stringify(after), /A100|包装机归属|设备交接单/)
  await ws.locator('.kg').waitFor()
  assert.match(await ws.locator('.kg-stats').innerText(), /暂无样本/)
  await shot('isolation', 390)
  await p.setViewportSize({ width: 1400, height: 1060 })
  const proposal = {
    action: 'proposeRevision',
    request: crypto.randomUUID(),
    cursor: other.cursor,
    id: revised.id,
    token: revised.token,
    wording: '跨企业操作应当被拒绝。',
    reason: '越权应拒绝',
  }
  await api(plant, 'workspace', proposal, 403)
  await api(
    plant,
    'workspace',
    { ...proposal, id: plantItem.id, token: plantItem.token, cursor: after.cursor },
    409,
  )
  await role('operator')
  const denied = await desk(plant)
  assert.equal(denied.memory.governance, undefined)
  await api(
    plant,
    'workspace',
    { ...proposal, id: plantItem.id, token: plantItem.token, cursor: denied.cursor },
    403,
  )
  await role('reviewer')
  const auditor = await ask('查看待审核修订')
  assert.equal(auditor.memory.governance.reviews, 0)
  await api(
    plant,
    'workspace',
    {
      action: 'reviewRevision',
      id: revised.id,
      token: revised.token,
      request: pending?.id ?? crypto.randomUUID(),
      cursor: auditor.cursor,
      step: 'approve',
      note: '跨企业应拒绝',
    },
    403,
  )
  await p.reload()
  await ws.locator('.kg').waitFor()
  assert.doesNotMatch(await ws.innerText(), /D101[012]-L1|分摊月份|退款到账/)
  assert.deepEqual(errors, [])
  console.log('PASS manufacturing workspace isolation, foreign requests, stale cursor, role denial and reload')
} finally {
  await browser.close()
}

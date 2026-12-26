// Opt-in, persistent exercise. Never run against a customer workspace.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFile, mkdir } from 'node:fs/promises'
const isolation = process.argv.includes('--isolation')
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
  await p.locator('.ws-panel[aria-busy=false]').waitFor()
}
const ask = async (question, owner = false) => {
  const input = by(owner ? '业务需求' : '业务提问')
  await input.fill(question)
  return doAction('ask', () => button('发送').click())
}
const shot = async (tag, width = 1400) => {
  await p.setViewportSize({ width, height: 1060 })
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(250)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'overflow ' + width)
  await p.screenshot({ path: '.local/screens/knowledge-' + tag + '-' + width + '.png', fullPage: true })
}
const topics = [
  ['D1011-L1', '退货物流', '承运商退件回单'],
  ['D1010-L1', '退款到账', '支付渠道到账确认单'],
  ['D1012-L1', '成本分摊', '月度分摊清单'],
]
const items = isolation ? [['A100', '包装机归属', '所在车间']] : topics
const space = isolation ? 'plant25' : 'haohu'
const find = (m, code) =>
  m.items.find(
    (i) =>
      i.title.startsWith(items.find((t) => t[0] === code)[1] + ' · ') &&
      (i.scenario ?? 'A100') === code &&
      ['published', 'pending'].includes(i.state),
  )
try {
  const lab = await state('haohu')
  assert.equal(lab.access.mode, 'local_implicit')
  assert.equal(lab.integration.name, '皓湖电商 · 本体隔离联调')
  assert.ok(lab.integration.online && !lab.runs.some((r) => r.state === 'running' || r.state === 'waiting'))
  await mkdir('.local/screens', { recursive: true })
  if (isolation) {
    const verified = JSON.parse(await readFile('.local/knowledge26-recovery-verified.json'))
    assert.ok(JSON.stringify(verified).includes('"knowledge"'))
    const plant = await state(space)
    assert.equal(plant.space.title, '长青制造 · 关联维护演练')
    assert.equal(plant.access.mode, 'local_implicit')
    assert.equal(plant.objects.length, 2)
    const cfg = await api(space, 'access/overview', {})
    const op = cfg.policy.profiles.find((r) => r.key === 'operator')
    if (op.tools && !op.tools.includes('recall')) {
      assert.ok(op.tools.includes('knowledge') && op.tools.includes('records'))
      op.tools.push('recall')
      await api(space, 'access/publish', {
        policy: cfg.policy,
        previous: cfg.version,
        reason: '长青制造演练 · 开通经办人查企业知识',
      })
    }
  }
  const ready = action('status')
  await p.goto(origin + '/#center')
  await ready
  if (isolation) {
    const waiting = action('status')
    await by('切换工作区').selectOption(space)
    await waiting
  }
  let initial = await desk(space)
  if (isolation) assert.doesNotMatch(JSON.stringify(initial), /D101[012]-L1|支付渠道到账确认单/)
  for (const [code, name, source] of items) {
    if (find(initial.memory, code)) continue
    const check = await ask('查看经验建议', true)
    const candidate = check.memory.candidates.find((c) =>
      isolation ? c.source === 'relationship' && c.title.includes(code) : c.scenario === code,
    )
    assert.ok(candidate && candidate.title.includes(source), name + ' no evidence')
    await p.locator('.kn-candidate').filter({ hasText: code }).first().click()
    if (code === 'D1011-L1' && check.memory.ai) {
      const drafted = await doAction('compose', () => button('AI 补充核对建议').click())
      assert.ok(drafted.memory.draft.guidance.length > candidate.guidance.length)
      console.log('PASS live model added advice to the reviewable draft')
    }
    await by('知识标题').fill(name + ' · ' + source + '核对')
    if (code === items[0][0]) await shot(isolation ? 'plant-draft' : 'draft')
    initial = await doAction('submitKnowledge', () => button('确认并提交审核').click())
    assert.equal(find(initial.memory, code)?.state, 'pending')
    console.log('PASS proposal', name)
  }
  await role('operator')
  const before = await desk(space)
  for (const [code] of items)
    if (find(initial.memory, code).state === 'pending') assert.ok(!find(before.memory, code))
  await role('reviewer')
  await ask('查看待审核企业知识')
  for (const [code, name] of items) {
    if (find(initial.memory, code)?.state === 'published') continue
    const article = p.locator('.kn-article').filter({ hasText: name + ' · ' })
    await article.getByLabel('知识处理意见').fill('演练审核，已核对来源、岗位和范围')
    if (code === items[0][0]) await shot(isolation ? 'plant-review' : 'review', 768)
    const reviewed = await doAction('reviewKnowledge', () =>
      article.getByRole('button', { name: '确认共享' }).click(),
    )
    assert.equal(find(reviewed.memory, code)?.state, 'published')
    console.log('PASS independent local review', name)
  }
  await role('operator')
  for (const [code, name] of items) {
    const response = await ask(name + '的处理经验是什么？')
    const item = find(response.memory, code)
    assert.ok(item && response.memory.matched.includes(item.id))
    await ws
      .locator('.kn-article')
      .filter({ hasText: name + ' · ' })
      .first()
      .waitFor()
  }
  await ask('企业知识')
  for (const width of [1400, 768, 390, 360]) await shot(isolation ? 'plant' : 'shared', width)
  if (isolation) {
    const here = await desk(space),
      there = await desk('haohu')
    assert.doesNotMatch(JSON.stringify(here), /D101[012]-L1|支付渠道到账确认单|承运商退件回单/)
    assert.doesNotMatch(JSON.stringify(there), /A100|包装机归属|设备交接单/)
    assert.notEqual(here.cursor, there.cursor)
    await api(space, 'workspace', { action: 'ask', question: '企业知识', cursor: there.cursor }, 409)
    await role('reviewer')
    const auditor = await desk(space)
    assert.ok(auditor.tools.includes('curate'))
    const first = there.memory.items.find((i) => i.state === 'published')
    await api(
      space,
      'workspace',
      {
        action: 'reviewKnowledge',
        id: first.id,
        revision: first.revision,
        cursor: auditor.cursor,
        step: 'withdraw',
        note: '跨空间应拒绝',
      },
      403,
    )
    const waiting = action('status')
    await by('切换工作区').selectOption('haohu')
    await waiting
    if ((await by('切换演练身份').inputValue()) !== 'operator') await role('operator')
    await ask('企业知识')
    await p.reload()
    await ws.locator('.kn-article').first().waitFor()
    assert.doesNotMatch(await ws.innerText(), /A100|包装机|设备交接单/)
    assert.equal((await desk('haohu')).memory.items.filter((i) => i.state === 'published').length, 3)
    console.log('PASS cross-workspace read, history, cursor, attempted write, switch and reload')
  }
  assert.deepEqual(errors, [])
  console.log('PASS authorized reuse at four widths', space)
} finally {
  await browser.close()
}

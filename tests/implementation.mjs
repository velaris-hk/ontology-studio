import { proposalResult } from './proposal-result.mjs'
import { navigate } from './navigation.mjs'
// Exercises the browser and the enforcement endpoints against an isolated fixture.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
const pilot = process.argv.includes('--pilot')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const guided = pilot && process.argv.includes('--guided')
const group = guided ? 'guided' : pilot ? 'implementation' : 'implementation-demo'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1070 } })
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const panel = page.locator('.cc'),
  label = (name) => panel.getByLabel(name, { exact: true })
const button = (name) => panel.getByRole('button', { name, exact: true })
const state = async (s = 'haohu') => (await page.request.get(base + '/api/state?space=' + s)).json()
const request = async (verb, data = {}, expected = 200, space = 'haohu') => {
  const response = await page.request.post(base + '/api/' + verb + '?space=' + space, {
    headers: { origin: base },
    data,
  })
  const result = await response.json()
  assert.equal(response.status(), expected, verb + ': ' + (result.error || response.status()))
  return result
}
// Exercise a large directory in a fresh standalone test database without inserting extra connections.
async function ensureLargeCatalog(route) {
  const upstream = await route.fetch()
  assert.ok(upstream.ok())
  const x = await upstream.json()
  if (x.feeds.length < 20) {
    x.feeds = Array.from({ length: 120 }, (_, i) => ({
      node: i < 12 ? 'O04' : i < 108 ? 'O09' : 'R12',
      title: '演练连接 ' + (i + 1),
      kind: 'api',
      demo: true,
      linked: i === 107,
      columns: [{ from: 'custom_' + (i + 1), column: '核验金额', target: 'Receipt.paidBack' }],
    }))
  }
  await route.fulfill({ response: upstream, json: x })
}
async function verifyDirectory(feeds) {
  const nodes = [...new Set(feeds.map((f) => f.node))]
  const groups = panel.locator('.impl-group')
  assert.equal(await groups.count(), nodes.length)
  const node = nodes.sort(
    (a, b) => feeds.filter((f) => f.node === b).length - feeds.filter((f) => f.node === a).length,
  )[0]
  const matches = feeds.filter((f) => f.node === node)
  const dialog = panel.getByRole('dialog', { name: '查找验真连接' })
  const listed = dialog.locator('.impl-hits details')
  await groups
    .filter({ hasText: { O04: '退货物流', O09: '退款到账', R12: '成本分摊' }[node] || node })
    .first()
    .click()
  await dialog.waitFor()
  assert.equal(await label('按场景查找').inputValue(), node)
  assert.equal(await listed.count(), Math.min(matches.length, 5))
  if (matches.some((f) => f.linked)) assert.match(await listed.first().innerText(), /已绑定/)
  if (matches.length > 5) {
    await button('下一页').click()
    assert.equal(await listed.count(), Math.min(5, matches.length - 5))
    await button('上一页').click()
  }
  await label('搜索连接').fill('no-such-column-404')
  assert.equal(await listed.count(), 0)
  await label('搜索连接').fill(matches.at(-1).columns[0].from)
  if (!(await listed.first().evaluate((el) => el.open))) await listed.first().locator('summary').click()
  assert.ok((await listed.first().innerText()).includes(matches.at(-1).columns[0].from))
  await label('搜索连接').fill('')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 360, height: 760 })
  await button('查找连接').click()
  assert.equal(await label('按场景查找').inputValue(), '')
  assert.equal(await listed.count(), Math.min(feeds.length, 5))
  assert.ok(
    await dialog.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().width <= innerWidth,
    ),
  )
  await page.screenshot({ path: '.local/screens/' + group + '-directory.png', animations: 'disabled' })
  await button('关闭连接窗口').click()
  await page.setViewportSize({ width: 1440, height: 1120 })
  console.log('Directory', feeds.length, 'connections', nodes.length, 'groups, largest', matches.length)
}
const capture = async (tag) => {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1120 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(380)
    const overflow = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '.cc,.cc-line,.cc-track,.cc-top,.cc-bar,.cc-grid section,.impl-batch,.impl-node,.impl-evidence',
        ),
      ]
        .filter((t) => t.clientWidth && t.scrollWidth > t.clientWidth + 2)
        .map((t) => [t.className, t.clientWidth, t.scrollWidth]),
    )
    await page.screenshot({
      path: '.local/screens/' + group + '-' + tag + '-' + width + '.png',
      fullPage: true,
    })
    if (width === 1440 && tag === 'published')
      await page.screenshot({ path: '.local/screens/' + group + '-overview.png' })
    if (width === 1440 && ['input', 'published'].includes(tag)) {
      const height = await panel.evaluate((el) => Math.round(el.getBoundingClientRect().height))
      assert.ok(height < 1110, 'summary height ' + height)
      console.log('Panel', tag, width, height)
    }
    assert.deepEqual(overflow, [], tag + width)
  }
}
const login = async (key) => {
  const picker = page.getByLabel('切换演练身份')
  const res = page.waitForResponse((r) => r.url().includes('/api/identity?'))
  await picker.selectOption(key)
  assert.ok((await res).ok())
  await page.waitForFunction((k) => document.querySelector('[aria-label="切换演练身份"]')?.value === k, key)
  await page.locator('.app[aria-busy=false]').waitFor()
}

const fire = async (action, name) => {
  const response = page.waitForResponse((r) => r.url().includes('/api/center/' + action + '?'), {
    timeout: 100000,
  })
  await button(name).click()
  const res = await response
  assert.ok(res.ok(), await res.text().then((t) => t.slice(0, 180)))
  await page.locator('.cc[aria-busy=false]').waitFor()
  await proposalResult(page, request, await res.json(), { fixture: pilot })
}
const key = '.local/' + group + '-id.txt'
const board = () => request('center/overview')
const read = async () => (await board()).plans.find((p) => p.id === readFileSync(key, 'utf8'))
const ref = (p) => ({ id: p.id, revision: p.revision })
const rules = async () => (await page.request.get(base + '/api/rules/state?space=haohu')).json()
const focus = async (p) => {
  if (guided) {
    await navigate(page, '待办审核')
    const todo = page.locator('.inbox button').filter({ hasText: p.body.value.title }).first()
    await todo.click()
    await page.waitForFunction((id) => document.querySelector('[aria-label="配置方案"]')?.value === id, p.id)
  } else await label('配置方案').selectOption(p.id)
  await panel.getByText(p.body.value.title, { exact: true }).first().waitFor()
}
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(base + '/')
  await label('业务需求').waitFor()
  const initial = await state()
  assert.equal(initial.access.mode, pilot ? 'local_implicit' : 'demo')
  if (pilot) assert.ok(initial.integration.online && initial.integration.name === '皓湖电商 · 本体隔离联调')
  if (!pilot || !existsSync(key)) {
    if (await button('新建方案').isVisible()) await button('新建方案').click()
    await panel.locator('.impl-tools summary').click()
    await label('回放案卷数').fill('201')
    assert.ok(await button('上传资料').isDisabled())
    await label('回放案卷数').fill('48')
    await panel.locator('.impl-tools summary').click()
    if (guided)
      await label('业务需求').fill(
        '请按制度和实施规则表配置三种差异的原生工作流和 Agent 双入口，复用现有本体与来源，保留权限与同步频率。用历史记录评估影响。',
      )
    if (!pilot) await page.route('**/api/center/discover?*', ensureLargeCatalog, { times: 1 })
    const pending = page.waitForResponse((r) => r.url().includes('/api/center/discover?'))
    await label('选择实施资料').setInputFiles(
      ['returns.md', guided ? 'returns-10.xlsx' : 'returns.xlsx'].map(
        (name) => 'examples/implementation/' + name,
      ),
    )
    const response = await pending
    assert.ok(response.ok(), await response.text().then((t) => t.slice(0, 170)))
    const d = await response.json()
    assert.equal(d.tables.find((t) => t.history).count, 8)
    assert.equal(d.clauses.length, 7)
    assert.ok(!JSON.stringify(d).includes('"samples"'))
    await panel.locator('.cc-selected>details>summary').click()
    await panel.locator('summary').filter({ hasText: '历史订单' }).click()
    await panel
      .getByText(/Allocation.unallocated/)
      .first()
      .waitFor()
    assert.match(await label('业务需求').inputValue(), /历史记录/)
    await panel.locator('summary').filter({ hasText: '历史订单' }).click()
    await capture('input')
    if (!pilot) {
      assert.ok(d.feeds.length >= 20)
      await verifyDirectory(d.feeds)
    }
    const current = await board()
    assert.equal(await button('生成实施方案').isEnabled(), !!current.provider)
    if (pilot) {
      await fire('describe', '生成实施方案')
      const plan = (await board()).plans.find((p) => p.body.discovery?.id === d.id)
      assert.ok(plan)
      await writeFile(key, plan.id)
    } else {
      await fire('discover', '载入皓湖示例')
      await panel.locator('.impl-tools summary').click()
      await fire('discover', '仅读取目录')
      assert.equal(await panel.locator('summary').filter({ hasText: '历史订单' }).count(), 0)
    }
  }
  if (pilot) {
    assert.ok((await (await page.request.get(base + '/api/health')).json()).local)
    let p = await read()
    assert.ok(p)
    await label('配置方案').selectOption(p.id)
    if (p.stage === 'clarifying') {
      await label('业务需求').fill(
        '同时配置制度要求的三个场景，原生和Agent均适用。按实施规则表对应的岗位、金额和重算范围处理。不修改其他内容。',
      )
      await fire('describe', '继续回答')
      p = await read()
    }
    const d = p.body.discovery
    assert.equal(d.flow.steps.length, 14)
    assert.equal(d.feeds.length, 3)
    assert.equal(d.tables.find((t) => t.history).columns.filter((t) => t.key).length, 8)
    assert.ok(!d.samples)
    await verifyDirectory(d.feeds)
    const info = panel.locator('.cc-more')
    assert.equal(await info.locator('.cc-track').isVisible(), false)
    await info.locator(':scope > summary').click()
    await info.getByText('工作流与 Agent', { exact: true }).waitFor()
    await info.locator(':scope > summary').click()
    const { value, receipts } = p.body
    assert.ok(receipts.length >= 1 && receipts.every((t) => t.tokens > 0))
    assert.ok(!value.types.length && !value.links.length && !value.rules.length)
    assert.equal(value.routes.length, 3)
    for (const [node, reviewer, source, targets] of [
      ['O04', 'care', 'api', ['R10', 'R12']],
      ['O09', 'finance', 'postgres', ['R02', 'R10', 'R12']],
      ['R12', 'ops', 'feishu', ['R12']],
    ]) {
      const t = value.routes.find((t) => t.node === node)
      assert.equal(t.reviewer, reviewer)
      assert.ok([source, 'existing'].includes(t.source))
      assert.deepEqual(t.entries.slice().sort(), ['agent', 'native'])
      assert.deepEqual(t.targets.slice().sort(), targets)
      if (node === 'R12') assert.equal(t.thresholdFen, guided ? 1000 : 1200)
    }
    if (p.stage === 'draft') {
      if (!p.body.report) await fire('preview', '模拟验证')
      await fire('submit', '提交审核')
      p = await read()
    }
    const { report: r, base: prev } = p.body
    assert.ok(
      r.passed === 47 && r.total === 47 && r.proofs.length === 6 && r.modelRev === initial.space.model_rev,
    )
    assert.ok(r.routes.length === 3 && r.routes.every((t) => t.demo && !t.created))
    assert.deepEqual(r.diff, [])
    const { history, uploaded } = r.replay
    assert.ok(history.compared > 0 && history.native > 0 && history.agent > 0)
    assert.equal(uploaded.compared, 8)
    assert.equal(uploaded.skipped, 0)
    assert.equal(uploaded.after, guided ? 16 : 12)
    if (guided) {
      assert.equal(uploaded.before, 12)
      assert.equal(uploaded.changed, 4)
      assert.ok(history.changed > 0)
      assert.equal(history.changed, history.byNode.find((t) => t.node === 'R12').added)
    }
    if (prev.rules === 7) {
      assert.equal(uploaded.before, 16)
      assert.equal(uploaded.changed, 4)
      assert.equal(history.changed, history.byNode.find((t) => t.node === 'R12').removed)
    }
    await panel.getByText('历史影响回放').waitFor()
    const detail = panel.locator('.impl-batch').first()
    await detail.locator('summary').click()
    await detail.locator('select').selectOption('all')
    assert.equal(await detail.locator('.impl-list>div').count(), history.total)
    await detail.locator('summary').click()
    if (p.stage === 'pending') {
      assert.equal(initial.access.version, prev.access)
      assert.equal((await rules()).active, prev.rules)
      await request('center/review', { ...ref(p), accept: true, note: '作者自审应拒绝' }, 403)
      await request('center/publish', ref(p), 409)
      await request('center/simulate', { id: p.id, revision: p.revision - 1 }, 409)
      await capture('pending')
      await login('reviewer')
      await focus(p)
      await request('center/discover', { demo: true }, 403)
      await request('center/publish', ref(p), 403)
      await label('审核意见').fill(
        '隔离演练审核。核对制度与表格来源、三节点双入口、金额上限、逐单回放和权限不变。',
      )
      await fire('review', '审核通过')
      await login('owner')
      p = await read()
      await focus(p)
    }
    if (p.stage === 'approved') {
      assert.notEqual(p.author, p.reviewer)
      await fire('publish', '发布整套配置')
      p = await read()
    }
    assert.equal(p.stage, 'published')
    await request('center/publish', ref(p), 409)
    const { active, version } = await rules()
    assert.equal(active, r.ruleRev)
    assert.equal(version.reviewer, p.reviewer)
    assert.equal(version.author, p.author)
    const after = await state(),
      policy = (await request('access/overview')).policy
    assert.equal(after.access.version, r.accessRev)
    assert.equal(policy.minutes, 30)
    const op = policy.profiles.find((t) => t.key === 'operator')
    assert.deepEqual(op.orders.slice().sort(), ['D1010-L1', 'D1011-L1', 'D1012-L1', 'D1013-L1'])
    assert.deepEqual(op.entries.slice().sort(), ['agent', 'native'])
    const plans = {
      workflow: after.integration.version,
      model: after.space.model_rev,
      rev: active,
      report: version.report,
      policies: version.program.filter((t) => t.binding?.recovery),
    }
    assert.equal(plans.policies.length, 3)
    await writeFile(
      '.local/' + group + '-accepted.json',
      JSON.stringify({ receipts, report: r, stage: p.stage, independent: p.reviewer !== p.author }, null, 2),
    )
    await writeFile('.local/' + group + '-plans.json', JSON.stringify(plans, null, 2) + '\n')
    await panel.getByText(/配置已生效/).waitFor()
    await capture('published')
    console.log({
      stage: p.stage,
      receipts,
      model: r.modelRev,
      rules: active,
      policy: after.access.version,
      passed: r.passed,
      proofs: r.proofs.length,
    })
  }
  assert.deepEqual(errors, [])
  console.log('PASS Autonomous implementation passed at 360, 390, 768, 1024 and 1440 px')
} catch (e) {
  console.error('panel', (await panel.innerText({ timeout: 1200 }).catch(() => '')).slice(0, 250), errors)
  throw e
} finally {
  await browser.close()
}

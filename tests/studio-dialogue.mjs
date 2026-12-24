// Exercises the browser and the enforcement endpoints against an isolated fixture.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
const pilot = process.argv.includes('--pilot')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
assert.ok(pilot, 'Run only in the isolated pilot')
const group = 'studio17'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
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
  const value = await res.json()
  if (value.id && action === 'converse') await writeFile(key, value.id)
  await page.locator('.cc[aria-busy=false]').waitFor()
  assert.ok(['', '#center'].includes(new URL(page.url()).hash))
  return value
}
const key = '.local/' + group + '-id.txt'
const board = () => request('center/overview')
const read = async () => (await board()).plans.find((p) => p.id === readFileSync(key, 'utf8'))
const ref = (p) => ({ id: p.id, revision: p.revision })
const rules = async () => (await page.request.get(base + '/api/rules/state?space=haohu')).json()

const capture = async (tag) => {
  await page.evaluate(() => window.scrollTo(0, 0))
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 960 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({
      path: '.local/screens/' + group + '-' + tag + '-' + width + '.png',
      animations: 'disabled',
      fullPage: true,
    })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      tag +
        width +
        (await page.evaluate(() =>
          Array.from(document.querySelectorAll('main *'))
            .filter((t) => t.getBoundingClientRect().right > innerWidth + 1)
            .map((t) => t.tagName + '.' + t.className)
            .slice(0, 12)
            .join(','),
        )),
    )
  }
  await page.setViewportSize({ width: 1440, height: 960 })
}
const query = '查询退货物流、退款到账、成本分摊的双入口审核岗位、验真连接同步频率及未分摊上限。'
async function lookup() {
  await label('业务需求').fill(query)
  const { reading } = await fire('converse', '发送')
  assert.ok(reading.receipt?.model)
  const forNode = (n) =>
    reading.rows
      .filter((t) => t.node === n)
      .map((t) => t.value)
      .join(' ')
  for (const n of ['O04', 'O09', 'R12']) assert.match(forNode(n), /原生工作流、Agent/)
  assert.equal(await panel.locator('.read-line').count(), 3)
  return forNode
}
const focus = async (p) => {
  await label('配置方案').selectOption(p.id)
  await page.locator('.cc-grid').waitFor()
}
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(base + '/')
  await label('业务需求').waitFor()
  const initial = await state()
  assert.equal(initial.access.mode, 'local_implicit')
  assert.ok(initial.integration.online && initial.integration.name === '皓湖电商 · 本体隔离联调')
  let p = existsSync(key) ? await read() : null
  if (!p) {
    assert.equal((await rules()).active, 9)
    const before = await lookup()
    assert.match(before('O04'), /每 1 分钟/)
    assert.match(before('O09'), /每 10 分钟/)
    assert.match(before('R12'), /上限 10 元/)
    await capture('read')
    await label('业务需求').fill(
      '把退货物流的验真同步间隔改为 5 分钟，把退款到账的验真同步间隔改为 15 分钟，同时调整成本分摊未分摊上限。保留双入口、审核岗位、重算范围和其他配置。上限数值暂未确定，请先追问我。',
    )
    assert.equal((await fire('converse', '发送')).stage, 'clarifying')
    p = await read()
  } else await focus(p)
  if (p.stage === 'clarifying') {
    assert.match(p.body.value.questions.join(''), /上限|分摊/)
    await capture('clarify')
    await label('业务需求').fill(
      '未分摊上限改为 12 元（1200 分）。只改 O04 同步间隔为 5 分钟、O09 同步间隔为 15 分钟、R12 未分摊上限为 12 元，其他设置保持原样。',
    )
    assert.equal((await fire('converse', '继续回答')).stage, 'draft')
    p = await read()
  }
  assert.equal(p.body.base.rules, 9)
  assert.ok(p.body.turns.some((t) => t.who === 'assistant' && /上限|分摊/.test(t.text)))
  assert.deepEqual(
    p.body.differences.map((d) => [d.before, d.after]).sort(),
    [
      ['1 分钟', '5 分钟'],
      ['10 分钟', '15 分钟'],
      ['10 元', '12 元'],
    ].sort(),
  )
  const edits = p.body.value.edits
  assert.equal(edits.length, 3)
  assert.ok(edits.some((t) => t.kind === 'feed' && t.node === 'O04' && t.every === 5))
  assert.ok(edits.some((t) => t.kind === 'feed' && t.node === 'O09' && t.every === 15))
  assert.ok(edits.some((t) => t.kind === 'route' && t.node === 'R12' && t.thresholdFen === 1200))
  if (p.stage === 'draft') {
    assert.equal(await button('提交审核').count(), p.body.report ? 1 : 0)
    if (!p.body.report) await request('center/submit', ref(p), 409)
    await fire('preview', p.body.report ? '重新验证' : '模拟验证')
    p = await read()
    assert.equal(p.stage, 'draft')
    assert.equal((await rules()).active, 9)
    const before = await request('center/converse', { text: query })
    for (const [node, min] of [
      ['O04', 1],
      ['O09', 10],
    ])
      assert.ok(before.reading.rows.some((t) => t.node === node && t.value.includes('每 ' + min + ' 分钟')))
    await capture('preview')
  }
  const { report: r, receipts } = p.body
  assert.ok(r.total === 47 && r.passed === 47 && r.proofs.length === 6)
  assert.ok(r.routes.length === 3 && r.routes.every((t) => t.demo && !t.created))
  const { history } = r.replay
  assert.ok(history.total === 48 && history.native > 0 && history.agent > 0 && history.changed > 0)
  assert.equal(history.changed, history.byNode.find((t) => t.node === 'R12').removed)
  if (p.stage === 'draft') {
    await fire('submit', '提交审核')
    p = await read()
    assert.equal(p.stage, 'pending')
  }
  if (p.stage === 'pending') {
    assert.equal((await rules()).active, 9)
    await request('center/review', { ...ref(p), accept: true, note: '作者自审应拒绝' }, 403)
    await request('center/publish', ref(p), 409)
    await capture('pending')
    await login('reviewer')
    await focus(p)
    await request('center/converse', { text: query }, 403)
    await label('审核意见').fill('仅限隔离演练。核对两处周期和分摊上限，检查双入口回放差异。')
    await fire('review', '审核通过')
    await login('owner')
    p = await read()
    await focus(p)
  }
  if (p.stage === 'approved') {
    assert.ok(p.reviewer && p.reviewer !== p.author)
    await fire('publish', '发布整套配置')
    p = await read()
  }
  assert.equal(p.stage, 'published')
  const { active, version } = await rules()
  assert.equal(active, 10)
  assert.equal(active, r.ruleRev)
  assert.equal(version.reviewer, p.reviewer)
  assert.equal(version.author, p.author)
  const after = await state()
  const plans = {
    workflow: after.integration.version,
    model: after.space.model_rev,
    rev: active,
    report: version.report,
    policies: version.program.filter((t) => t.binding?.recovery),
  }
  assert.equal(plans.policies.length, 3)
  await panel.getByText(/配置已生效/).waitFor()
  await capture('published')
  await label('配置方案').selectOption('')
  const result = await lookup()
  assert.match(result('O04'), /每 5 分钟/)
  assert.match(result('O09'), /每 15 分钟/)
  assert.match(result('R12'), /上限 12 元/)
  assert.deepEqual(errors, [])
  await writeFile(
    '.local/' + group + '-accepted.json',
    JSON.stringify({ receipts, report: r, stage: p.stage, independent: p.reviewer !== p.author }, null, 2),
  )
  await writeFile('.local/' + group + '-plans.json', JSON.stringify(plans, null, 2) + '\n')
  console.log({
    active,
    stage: p.stage,
    passed: r.passed,
    proofs: r.proofs.length,
    compared: history.compared,
    changed: history.changed,
  })
} finally {
  await browser.close()
}

import { proposalResult } from './proposal-result.mjs'
// Exercises the browser and the enforcement endpoints against an isolated fixture.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
const pilot = process.argv.includes('--pilot')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const group = pilot ? 'center' : 'center-demo'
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
const capture = async (tag) => {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1120 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(380)
    const overflow = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll('.cc,.cc-line,.cc-track,.cc-top,.cc-bar,.cc-grid section'),
      ]
        .filter((t) => t.clientWidth && t.scrollWidth > t.clientWidth + 2)
        .map((t) => [t.className, t.clientWidth, t.scrollWidth]),
    )
    await page.screenshot({
      path: '.local/screens/' + group + '-' + tag + '-' + width + '.png',
      fullPage: true,
    })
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
const key = '.local/center-id.txt'
const board = () => request('center/overview')
const read = async () => (await board()).plans.find((p) => p.id === readFileSync(key, 'utf8'))
const ref = (p) => ({ id: p.id, revision: p.revision })
const rules = async () => (await page.request.get(base + '/api/rules/state?space=haohu')).json()
const focus = async (p) => {
  await label('配置方案').selectOption(p.id)
  await panel.getByText(p.body.value.title, { exact: true }).first().waitFor()
}
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(base + '/#center')
  await label('业务需求').waitFor()
  const initial = await state()
  assert.equal(initial.access.mode, pilot ? 'local_implicit' : 'demo')
  if (!pilot) {
    if (await button('新建方案').isVisible()) await button('新建方案').click()
    await button('新增对象和规则').click()
    assert.match(await label('业务需求').inputValue(), /Supplier/)
    await capture('compose')
    const configured = !!(await board()).provider
    await page.locator('.cc-top p').filter({ hasText: '类对象' }).waitFor()
    assert.equal(await button('发送').isEnabled(), true)
    if (!configured) {
      await label('业务需求').fill('查询本体的对象和属性')
      await fire('converse', '发送')
      await panel.getByText(/仅查询，未修改/).waitFor()
      await button('结束查询').click()
    }
    if (configured && process.argv.includes('--model')) {
      await fire('converse', '发送')
      if (await button('模拟验证').count()) await fire('preview', '模拟验证')
      await fire('submit', '提交审核')
      const submitted = await label('配置方案').inputValue()
      await capture('simulation')
      await login('reviewer')
      await label('审核意见').fill('核对示例供应商对象与规则正反例')
      await fire('review', '审核通过')
      await login('owner')
      await label('配置方案').selectOption(submitted)
      await fire('publish', '发布整套配置')
      await panel.getByText(/配置已生效/).waitFor()
      assert.equal((await state()).space.model_rev, initial.space.model_rev + 1)
      await capture('published')
      const [record] = (await board()).plans
      assert.equal(record.stage, 'published')
      assert.ok(record.body.value.types.some((t) => t.key === 'Supplier'))
      assert.ok(record.body.value.rules.some((t) => t.expression.includes('Supplier.days')))
      console.log(
        JSON.stringify({
          model: record.body.report.modelRev,
          rule: record.body.report.ruleRev,
          passed: record.body.report.passed,
          receipt: record.body.receipts.at(-1),
        }),
      )
    }
  } else {
    assert.ok(initial.integration.online && initial.integration.name === '皓湖电商 · 本体隔离联调')
    assert.ok((await (await page.request.get(base + '/api/health')).json()).local)
    if (!existsSync(key)) {
      if (await button('新建方案').isVisible()) await button('新建方案').click()
      await label('业务需求').fill(
        '为皓湖电商配置退货物流、退款到账和成本分摊差异的异常补证，复用原有本体，绑定智脉原生工作流和 Agent 双入口。希望补证审核后自动续办并重算，按限定的订单范围给业务经办授权。',
      )
      await fire('converse', '发送')
      const [q] = (await board()).plans.filter((r) => r.stage === 'clarifying')
      assert.ok(q)
      await writeFile(key, q.id)
    }
    let p = await read()
    assert.ok(p)
    await label('配置方案').selectOption(p.id)
    if (p.stage === 'clarifying') {
      await label('业务需求').fill(
        '退货物流 O04 用 API，售后审核；退款到账 O09 用 PostgreSQL，财务审核；成本分摊 R12 用飞书多维表格，运营审核，未分摊金额不能超过10元。复用现有三条演练连接和凭证模板，按各节点默认范围重算。业务经办只看 D1010-L1、D1011-L1、D1012-L1、D1013-L1，仅用双入口。会话空闲30分钟后退出。其余权限保留。',
      )
      await fire('converse', '继续回答')
      p = await read()
    }
    const { value, receipts } = p.body
    assert.ok(receipts.length >= 2 && receipts.every((t) => t.tokens > 0))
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
      if (node === 'R12') assert.equal(t.thresholdFen, 1000)
    }
    if (p.stage === 'draft') {
      if (await button('模拟验证').count()) await fire('preview', '模拟验证')
      await fire('submit', '提交审核')
      p = await read()
    }
    const { report: r, base: prev } = p.body
    assert.ok(
      r.passed === 47 && r.total === 47 && r.proofs.length === 6 && r.modelRev === initial.space.model_rev,
    )
    assert.ok(r.routes.length === 3 && r.routes.every((t) => t.demo && !t.created))
    assert.ok(r.diff.every((t) => t.target === '组织' && t.field === '空闲时限' && t.after === '30 分钟'))
    if (p.stage === 'pending') {
      assert.equal(initial.access.version, prev.access)
      assert.equal((await rules()).active, prev.rules)
      await request('center/review', { ...ref(p), accept: true, note: '作者自审应拒绝' }, 403)
      await request('center/publish', ref(p), 409)
      await request('center/simulate', { id: p.id, revision: p.revision - 1 }, 409)
      await capture('pending')
      await login('reviewer')
      await focus(p)
      await request('center/publish', ref(p), 403)
      await label('审核意见').fill('演练复核通过。核对三节点双入口、十元上限、凭证验真和经办范围。')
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
    await writeFile('.local/center-plans.json', JSON.stringify(plans, null, 2) + '\n')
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
  console.log('PASS Configuration center passed at 360, 390, 768, 1024 and 1440 px')
} catch (e) {
  console.error('panel', (await panel.innerText({ timeout: 1200 }).catch(() => '')).slice(0, 250), errors)
  throw e
} finally {
  await browser.close()
}

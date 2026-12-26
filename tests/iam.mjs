import { navigate } from './navigation.mjs'
// Exercises the browser and the enforcement endpoints against an isolated fixture.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
const pilot = process.argv.includes('--pilot')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const group = pilot ? 'iam' : 'iam-demo'
const visitor = pilot ? 'D1011-L1' : 'D1010-L1'
const orders = !pilot ? ['D1007-L2', 'D1010-L1'] : ['D1010-L1', 'D1011-L1', 'D1012-L1', 'D1013-L1']
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1070 } })
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const panel = page.locator('.ac'),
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
        ...document.querySelectorAll('.ac,.ac-line,.ac-checks,.ac-item,.ac-preview,.ac-tabs,.ac section'),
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
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(base + '/#access')
  await button('成员映射').waitFor()
  const initial = await state()
  assert.equal(initial.access.mode, pilot ? 'local_implicit' : 'demo')
  if (pilot)
    assert.ok(
      initial.integration?.online &&
        initial.integration.name === '皓湖电商 · 本体隔离联调' &&
        !initial.runs.some((r) => ['running', 'waiting'].includes(r.state)),
    )
  let prior = await request('access/overview')
  if (prior.version)
    assert.ok(prior.history[0].reason.startsWith('身份演练'), 'Refusing to replace unrelated policy')
  console.log('Identity verified', initial.access.mode)
  const input = label('权限需求')
  const diff = panel.locator('.ac-diff')
  await input.fill(
    '业务经办只看 ' + orders[0] + '\n业务经办仅用 原生工作流\n业务经办禁止 查看凭证原件\n空闲15分钟后退出',
  )
  await button('生成权限草案').click()
  await diff.waitFor()
  assert.ok((await diff.innerText()).includes('15 分钟'))
  assert.equal((await request('access/overview')).version, prior.version)
  await capture('plan')
  await input.fill('')
  const issued = page.waitForResponse((r) => r.url().includes('/api/access/invite?'))
  await button('邀请 Agent').click()
  const { token } = await (await issued).json()
  const headers = { authorization: 'Bearer ' + token, origin: base }
  // A previous test run may have stopped after publishing the intermediate policy.
  const minutes = !pilot && prior.policy.minutes === 30 ? 240 : 30
  const data = {
    commands: [
      '授予 ' + initial.access.label + ' 业务经办',
      '业务经办只看 ' + orders.join('、'),
      '业务经办仅用 原生工作流',
      '业务经办禁止 查看凭证原件',
      '空闲' + minutes + '分钟后退出',
    ],
  }
  assert.equal(
    (await page.request.post(base + '/api/access/publish?space=haohu', { headers, data })).status(),
    403,
  )
  for (const code of [202, 403])
    assert.equal((await page.request.post(base + '/v1/access/plans', { headers, data })).status(), code)
  await diff.waitFor()
  assert.ok((await diff.innerText()).includes(minutes + ' 分钟'))
  assert.equal((await request('access/overview')).version, prior.version)
  await label('策略说明').fill('身份演练 · 审核 Agent 提交的限定订单提案')
  const accepted = page.waitForResponse((r) => r.url().includes('/api/access/publish?'))
  await button('发布访问策略').click()
  assert.ok((await accepted).ok())
  await panel.getByRole('status').waitFor()
  const reviewed = await request('access/overview')
  assert.equal(reviewed.version, prior.version + 1)
  assert.equal(reviewed.policy.minutes, minutes)
  const activeProfile = reviewed.policy.profiles.find((p) => p.key === 'operator')
  assert.deepEqual(activeProfile.entries, ['native'])
  assert.ok(!activeProfile.actions.includes('download'))
  assert.deepEqual(activeProfile.orders, orders)
  console.log('PASS local plan, Agent proposal, single use, explicit approval and scoped publication')
  prior = reviewed
  await button('登录与组织').click()
  await label('进入方式').selectOption('confirm')
  await label('进入方式').selectOption('automatic')
  await label('会话空闲时限').selectOption('60')
  await capture('login')
  await button('成员映射').click()
  await label('映射 operator').check()
  await label('映射 viewer').check()
  await capture('members')
  await button('菜单与操作').click()
  await button('编辑身份 operator').click()
  assert.ok(await label('操作 agent').isDisabled())
  if (!pilot) {
    await label('助手权限 查已发布资料').check()
    await label('助手权限 查已发布资料').uncheck()
    await label('助手权限 查记录和关联').check()
    assert.equal(await label('助手权限 发布已审核的关联').count(), 0)
  }
  await label('操作 download').uncheck()
  await label('操作 download').check()
  await button('编辑身份 viewer').click()
  await label('菜单 model').uncheck()
  await button('编辑身份 operator').click()
  await capture('permissions')
  await button('数据范围').click()
  await label('入口 agent').check()
  await label('订单范围').selectOption('orders')
  for (const k of orders) await label('订单 ' + k).check()
  await capture('scope')
  await button('编辑身份 viewer').click()
  await label('入口 agent').uncheck()
  await label('订单范围').selectOption('orders')
  await label('订单 ' + visitor).check()
  await label('策略说明').fill('身份演练 · 限定经办订单，访客仅核对一笔订单')
  const saved = page.waitForResponse((r) => r.url().includes('/api/access/publish?'))
  await button('发布访问策略').click()
  const record = await saved
  const savedData = await record.json()
  assert.ok(record.ok(), savedData.error)
  await panel.getByRole('status').waitFor()
  const current = await request('access/overview')
  assert.equal(current.version, prior.version + 1)
  await request(
    'access/publish',
    { previous: prior.version, reason: '禁止旧页覆盖', policy: current.policy },
    409,
  )
  await button('访问记录').click()
  await capture('history')
  await login('operator')
  const op = await state()
  assert.equal(op.access.current.key, 'operator')
  if (!pilot) {
    const desk = await request('workspace', { action: 'status' })
    assert.ok(desk.tools.includes('records') && !desk.tools.includes('knowledge'))
    assert.deepEqual(op.facts, [])
    assert.deepEqual(op.sources, [])
    assert.ok(op.links.every((link) => !link.basis))
    await request('workspace', { action: 'ask', question: '查已发布资料', cursor: desk.cursor }, 403)
  }
  assert.deepEqual(op.scenarios.map((x) => x.code).sort(), orders)
  assert.ok(op.runs.every((r) => orders.includes(r.scenario)))
  await request('center/jobs', {}, 403)
  await request('center/job-action', { id: randomUUID(), seq: '1', action: 'retry' }, 403)
  assert.equal((await page.request.get(base + '/api/center/job-stream?space=haohu')).status(), 403)
  assert.equal(await page.getByLabel('后台任务', { exact: true }).count(), 0)
  await request('org/overview', {}, 403)
  await request('access/overview', {}, 403)
  await request('access/plan', { previous: current.version, commands: ['自动登录'] }, 403)
  await request('access/invite', {}, 403)
  await request('ops/overview', {}, 403)
  await request('ops/replay', {}, 403)
  await request('dispatch/board', {}, 403)
  await request('workspaces', { id: 'denied', title: '禁止创建' }, 403)
  await request('native/prepare', { scenario: 'D1008-L1' }, 403)
  await request('runs', { entry: 'agent', scenario: 'D1008-L1', requestKey: randomUUID() }, 403)
  await request('vouchers/inspect', { id: randomUUID() }, 403)
  const raw = await page.request.get(base + '/api/vouchers/file?space=haohu&id=' + randomUUID())
  assert.equal(raw.status(), 403)
  assert.equal(await page.locator('nav [title="身份与数据权限"]').count(), 0)
  const proof = op.runs
    .filter((r) => r.actor === op.actor.id && r.entry === 'agent')
    .flatMap((r) => r.supplements)
    .find((t) => t.proof?.id)?.proof.id
  const file = base + '/api/vouchers/file?space=haohu&id=' + proof
  if (proof) assert.equal((await page.request.get(file)).status(), 200)
  await login('viewer')
  if (proof) {
    assert.equal((await page.request.get(file)).status(), 403)
    console.log('PASS authorized download and direct denial on the same Agent voucher')
  }
  const v = await state()
  assert.deepEqual(
    v.scenarios.map((t) => t.code),
    [visitor],
  )
  assert.ok(!v.runs.length && !v.history.length && !v.integration)
  const ids = new Set(Object.values(v.scenarios[0].object_ids))
  assert.ok(v.objects.length && v.objects.every((o) => ids.has(o.id)))
  assert.ok(
    v.facts.every((f) => ids.has(f.object_id)) && v.links.every((t) => ids.has(t.from_id) && ids.has(t.to_id)),
  )
  assert.ok(v.sources.every((t) => v.facts.some((f) => f.source_id === t.id)))
  assert.equal(await page.locator('nav [title="本体模型"]').count(), 0)
  await request('runs', { scenario: 'D1011-L1', entry: 'native' }, 403)
  await request('identity', { role: 'owner', profile: 'invented' }, 403)
  await login('owner')
  const other = 'access-lab'
  if (!initial.workspaces.some((t) => t.id === other)) {
    await navigate(page, '身份与数据权限')
    await button('登录与组织').click()
    await label('组织名称').fill('隔离演练组织')
    await label('组织标识').fill(other)
    const created = page.waitForResponse((r) => r.url().includes('/api/workspaces?'))
    await button('创建并进入').click()
    assert.ok((await created).ok())
    await page.waitForFunction((id) => document.querySelector('[aria-label="切换工作区"]')?.value === id, other)
  }
  const empty = await state(other)
  assert.equal(empty.space.id, other)
  assert.ok(!empty.integration && !empty.runs.length && !empty.scenarios.length && !empty.objects.length)
  assert.deepEqual(
    empty.access.choices.map((x) => x.key),
    ['owner'],
  )
  await request('identity', { profile: 'operator', role: 'owner' }, 403, other)
  assert.equal((await page.request.get(base + '/api/state?space=unknown-tenant')).status(), 403)
  await page.getByLabel('退出工作台').click()
  await page.getByRole('button', { name: '重新登录工作台' }).waitFor()
  assert.equal((await page.request.get(base + '/api/state?space=haohu')).status(), 401)
  await page.getByRole('button', { name: '重新登录工作台' }).click()
  await page.locator('.app[aria-busy=false]').waitFor()
  assert.equal((await state()).access.current.key, 'owner')
  assert.deepEqual(errors, [])
  await writeFile(
    '.local/' + group + '-settings.json',
    JSON.stringify(
      {
        mode: initial.access.mode,
        version: current.version,
        workspaces: 2,
        operator: orders,
        visitor: [visitor],
        views: 6,
        checkedActualVoucher: !!proof,
        agentProposal: true,
        widths: [360, 390, 768, 1024, 1440],
      },
      null,
      2,
    ) + '\n',
  )
  console.log('PASS', group, 'scope, isolation, mapping, sign-out, denial and five widths')
} catch (e) {
  await page.screenshot({ path: '.local/screens/' + group + '-failure.png' })
  throw e
} finally {
  await browser.close()
}

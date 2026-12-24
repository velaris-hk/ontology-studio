import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { routes } from './org-fixture.mjs'

const pilot = process.argv.includes('--pilot')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
p.setDefaultTimeout(9000)
const failures = []
p.on('pageerror', (e) => failures.push(e.message))
const prefix = pilot ? 'org' : 'org-demo'
const center = p.locator('.og')
const label = (name) => center.getByLabel(name, { exact: true })
const button = (name) => center.getByRole('button', { name, exact: true })
const api = async (verb, data = {}, status = 200) => {
  const result = await p.request.post(base + '/api/org/' + verb + '?space=haohu', {
    headers: { origin: base },
    data,
  })
  const out = await result.json()
  assert.equal(result.status(), status, out.error)
  return out
}
async function action(verb, fn) {
  const next = p.waitForResponse((r) => r.url().includes('/api/org/' + verb + '?'))
  const done = p.waitForResponse((r) => r.url().includes('/api/org/overview?'))
  await fn()
  const r = await next
  assert.ok(r.ok(), (await r.json()).error)
  await done
  await center
    .locator('[role="status"]')
    .filter({ hasNotText: /正在核对/ })
    .waitFor()
}
async function capture(name) {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 995 })
    await p.evaluate(() => window.scrollTo(0, 0))
    await p.waitForTimeout(310)
    const over = await p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll('.og,.og-cols,.og-row,.og-flow,.og-card,.og-checks,.og-tabs,.og-preview'),
      ]
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 2)
        .map((t) => [t.className, t.clientWidth, t.scrollWidth]),
    )
    await p.screenshot({ path: '.local/screens/' + prefix + '-' + name + '-' + width + '.png', fullPage: true })
    assert.deepEqual(over, [], name + '-' + width)
  }
}
async function publish(reason) {
  await label('发布说明').fill(reason)
  await action('publish', () => button('发布方案').click())
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(base + '/#organization')
  const state = await (await p.request.get(base + '/api/state?space=haohu')).json()
  assert.equal(!!state.integration, pilot)
  if (pilot) assert.ok(state.integration.online && state.integration.name === '皓湖电商 · 本体隔离联调')
  const first = await api('overview')
  if (first.version)
    assert.ok(
      first.versions[0].reason.startsWith('岗位演练'),
      'Do not overwrite unrelated organization settings',
    )
  await action('sync', () => button(pilot ? '从智脉同步' : '载入示例组织').click())
  const source = await api('overview')
  const directory = source.directory.snapshot
  assert.equal(directory.source, pilot ? 'zhimai' : 'demo')
  assert.equal(directory.positions.length, 4)
  assert.ok(directory.positions.every((t) => t.board && t.agent))
  assert.ok(!/agentId|companyId|principalId|@|adapterConfig|apiKey/.test(JSON.stringify(directory)))
  const operator = directory.members.find((x) => x.local)
  assert.ok(operator && operator.roles.length === 4 && operator.permissions.length)
  console.log(
    'Synchronized',
    directory.source,
    directory.tree.length,
    'nodes',
    directory.members.length,
    'users',
    operator.roles.length,
    'role grants',
    operator.permissions.length,
    'permissions',
  )
  for (const [name, roles] of [
    ['售后履约', ['care', 'logistics']],
    ['经营核算', ['finance', 'ops']],
  ]) {
    if (!source.config.units.some((t) => t.name === name)) {
      await label('新部门名称').fill(name)
      await button('添加部门').click()
      await center.locator('.og-unit').first().click()
    }
    for (const key of roles) {
      await button('编辑岗位 ' + key).click()
      await label('所属部门').selectOption({ label: name })
    }
  }
  await button('编辑岗位 finance').click()
  await label('岗位显示名').fill('结算与成本复核')
  await label('转派工单').uncheck()
  await label('转派工单').check()
  await button('用户权限').click()
  await label('成员部门').selectOption({ label: '售后履约' })
  await capture('users')
  await button('场景职责').click()
  for (const r of routes) {
    await button('配置 ' + r.node).click()
    await button(r.entry === 'agent' ? 'Agent' : '两个入口').click()
    await label('审核岗位').selectOption(r.reviewer)
    await label('处理岗位').selectOption(r.handler)
    await label('升级岗位').selectOption(r.escalation)
  }
  await publish('岗位演练 · 三个场景和物流 Agent 专属分派')
  const next = await api('overview')
  assert.equal(next.version, first.version + 1)
  assert.equal(next.config.units.length, 2)
  assert.equal(next.config.routes.length, routes.length)
  for (const r of routes) assert.ok(next.config.routes.some((x) => Object.keys(r).every((k) => r[k] === x[k])))
  await api(
    'publish',
    {
      revision: source.directory.revision,
      previous: first.version,
      config: next.config,
      reason: '禁止过期覆盖',
    },
    409,
  )
  await button('配置 O04').click()
  await button('Agent').click()
  await capture('scenes')
  await button('组织与岗位').click()
  await button('编辑岗位 finance').click()
  await capture('posts')
  await button('同步与版本').click()
  if (pilot) {
    const original = source.directory.minutes
    const temp = original === 60 ? 15 : 60
    await action('schedule', () => label('同步频率').selectOption(String(temp)))
    assert.equal((await api('overview')).directory.minutes, temp)
    await action('schedule', () => label('同步频率').selectOption(String(original)))
  }
  await capture('history')
  const switcher = p.getByLabel('切换演练身份')
  await switcher.selectOption('reviewer')
  await center.waitFor({ state: 'detached' })
  await api('overview', {}, 403)
  await api('sync', {}, 403)
  await api('publish', {}, 403)
  assert.deepEqual(failures, [])
  const audit = {
    version: next.version,
    revision: next.directory.revision,
    source: directory.source,
    tree: directory.tree.length,
    members: directory.members.length,
    grants: operator.roles.length,
    permissions: operator.permissions.length,
    positions: directory.positions.length,
    routes,
    at: new Date(),
  }
  await writeFile('.local/' + prefix + '-settings.json', JSON.stringify(audit, null, 2))
  console.log('PASS', prefix, 'four scope settings, roles, users, conflicts, restricted access, five widths')
} catch (e) {
  console.log(await center.locator('[role=alert]').allTextContents(), failures)
  await p.screenshot({ path: '.local/screens/' + prefix + '-failure.png' })
  throw e
} finally {
  await browser.close()
}

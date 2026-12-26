import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { navigate } from './navigation.mjs'
const pilot = process.argv.includes('--pilot')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(9500)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const nav = page.locator('nav[aria-label="工作台"]')
const current = () => nav.locator('[aria-current=page]').getAttribute('title')
const btn = (name) => nav.getByRole('button', { name, exact: true })
const screen = async (name) => {
  if (name.startsWith('home-')) await page.locator('.cc-top p').filter({ hasText: '类对象' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
  await page.screenshot({ path: '.local/screens/workspace-' + name + '.png', animations: 'disabled' })
}
try {
  await mkdir('.local/screens', { recursive: true })
  const ready = page.waitForResponse((r) => r.url().includes('center/overview?'))
  await page.goto(base + '/')
  assert.ok((await ready).ok())
  const input = page.getByLabel('业务需求', { exact: true })
  await input.waitFor()
  assert.equal(await current(), '业务工作台')
  assert.equal((await page.locator('.cc-recent button').count()) <= 3, true)
  assert.equal(await page.getByLabel('回放案卷数').isVisible(), false)
  assert.deepEqual(await nav.locator('.nav-parent').locator('span').allTextContents(), [
    '日常工作',
    '数据与规则',
    '数据与运维',
    '组织与平台',
  ])
  assert.equal(await nav.locator('.nav-parent[aria-expanded=true]').count(), 1)
  assert.equal(await btn('日常工作').getAttribute('aria-expanded'), 'true')
  await screen('home-1440')
  await btn('数据与规则').click()
  assert.equal(await btn('日常工作').getAttribute('aria-expanded'), 'false')
  assert.ok(await btn('关系设计').isVisible())
  await screen('menu-1440')
  await btn('数据与规则').click()
  assert.equal(await nav.locator('.nav-parent[aria-expanded=true]').count(), 0)
  await input.fill('保留我的修改')
  page.once('dialog', (dialog) => dialog.dismiss())
  await navigate(page, '记录与关联')
  assert.equal(await input.inputValue(), '保留我的修改')
  await input.fill('')
  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: '搜索功能' }).getByRole('textbox')
  await search.fill('不存在的工具')
  await page.getByText('没有匹配的功能').waitFor()
  await search.fill('验真')
  await search.press('Enter')
  await page.locator('.fs-center').waitFor()
  await btn('核验数据源').waitFor()
  assert.equal(await current(), '核验数据源')
  assert.equal(await btn('数据与运维').getAttribute('aria-expanded'), 'true')
  await navigate(page, '业务工作台')
  await input.waitFor()
  await btn('折叠导航').click()
  await navigate(page, '待办审核')
  await page.locator('.inbox').waitFor()
  await btn('展开导航').click()
  for (const width of [1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 820 })
    await navigate(page, '业务工作台')
    await input.waitFor()
    await screen('home-' + width)
    if (width < 940) {
      await page.getByLabel('导航菜单', { exact: true }).click()
      await btn('组织与平台').click()
      await screen('menu-' + width)
      await page.keyboard.press('Escape')
      await nav.waitFor({ state: 'hidden' })
    }
    await navigate(page, '待办审核')
    await page.locator('.inbox').waitFor()
    if (width < 940) assert.equal(await nav.isVisible(), false)
    await screen('inbox-' + width)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [key, name] of [
    ['graph', '记录与关联'],
    ['access', '身份与数据权限'],
    ['ops', '同步与异常'],
    ['center', '业务工作台'],
  ]) {
    await page.goto(base + '/#' + key)
    await nav.locator('button[aria-current=page][title="' + name + '"]').waitFor()
    assert.equal(await nav.locator('.nav-parent[aria-expanded=true]').count(), 1)
    if (key === 'ops' && pilot) {
      const group = page.getByRole('group', { name: '同步连接分页' })
      await page.locator('.op-stream').first().waitFor()
      if (await group.isVisible()) {
        assert.equal(await page.locator('.op-stream').count(), 8)
        await group.getByLabel('同步连接下一页').click()
        assert.match(await group.innerText(), /9–/)
        await group.getByRole('searchbox').fill('O09')
        assert.equal(await page.locator('.op-stream:not([data-node=O09])').count(), 0)
      }
    }
  }
  if (pilot) {
    await navigate(page, '业务办理')
    await page.getByLabel('显示全部订单').check()
    const pager = page.getByRole('group', { name: '近期案件分页' })
    await pager.waitFor()
    assert.equal(await page.locator('.cases button.pick').count(), 6)
    await pager.getByLabel('近期案件下一页').click()
    assert.match(await pager.innerText(), /7–/)
    await pager.getByRole('searchbox').fill('Agent')
    assert.ok((await page.locator('.cases button.pick').count()) > 0)
    for (const text of await page.locator('.cases button.pick').allInnerTexts()) assert.match(text, /Agent/)
    await navigate(page, '变更记录')
    await page.getByLabel('变更记录下一页').click()
    assert.match(await page.getByRole('group', { name: '变更记录分页' }).innerText(), /13–/)
  }
  if (!pilot) {
    await input.waitFor()
    await page.getByLabel('切换演练身份').selectOption('reviewer')
    await page.getByText('暂无待审核的方案', { exact: true }).waitFor()
    assert.equal(await input.count(), 0)
    await page.getByLabel('切换演练身份').selectOption('viewer')
    await nav.locator('[aria-current=page][title="记录与关联"]').waitFor()
    assert.equal(
      await nav.locator('[title="业务工作台"],[title="待办审核"],[title="身份与数据权限"]').count(),
      0,
    )
    await page.goto(base + '/#center')
    assert.equal(await current(), '记录与关联')
    await page.keyboard.press('Control+k')
    await search.fill('审核')
    await page.getByText('没有匹配的功能').waitFor()
    await page.keyboard.press('Escape')
    const denied = await page.request.post(base + '/api/center/tasks?space=haohu', {
      headers: { origin: base },
      data: {},
    })
    assert.equal(denied.status(), 403)
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS AI home, two-level navigation, keyboard, dirty state, role scope, deep links, folded sidebar and six widths',
  )
} finally {
  await browser.close()
}

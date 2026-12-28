// Real browser, bundled client and disposable database. No translation overlay.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'

const port = Number(process.env.STUDIO_PORT || 39852)
assert.notEqual(port, 39850)
const origin = 'http://127.0.0.1:' + port
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1440, height: 1020 }, locale: 'zh-CN' })
const errors = []
p.setDefaultTimeout(9000)
p.on('pageerror', (e) => errors.push(e.message))
const top = p.locator('.top .language-switch')
const workspace = p.locator('.top .ws select')
const fc = p.locator('dialog.fc')
const button = (root, name) => root.getByRole('button', { name, exact: true })
const press = (name) => button(fc, name).click()
const see = (text) => fc.getByText(text, { exact: false }).first().waitFor()
const screen = async (name) => {
  await p.mouse.move(1, 1)
  await p.screenshot({ path: '.local/screens/' + name + '.png', animations: 'disabled' })
}

async function checkEnglish(root) {
  assert.equal(await p.locator('html').getAttribute('lang'), 'en')
  assert.equal(await p.title(), 'Ontology Studio · Velaris')
  const labels = await root.evaluate((el) => {
    const text = []
    for (const node of [el, ...el.querySelectorAll('*')]) {
      if (!node.getClientRects().length) continue
      for (const key of ['title', 'placeholder', 'aria-label', 'aria-description', 'alt'])
        if (node.hasAttribute(key)) text.push(node.getAttribute(key))
      // Other workspaces can have arbitrary names. Only the active one is visible.
      if (node.matches('.top .ws select, .wsChip[translate=no]')) continue
      if (node.tagName === 'SELECT') text.push(...Array.from(node.options, (o) => o.text))
      if (node.matches('input:not([type=hidden]), textarea')) text.push(node.value)
      for (const child of node.childNodes)
        if (child.nodeType === Node.TEXT_NODE) text.push(child.textContent)
    }
    return text.filter((label) => /\p{Script=Han}/u.test(label))
  })
  assert.deepEqual([...new Set(labels)], [])
}

try {
  await p.goto(origin + '/#center')
  await button(p.locator('.top'), '切换到英文').click()
  await workspace.selectOption('+')
  const dialog = p.locator('dialog[open]')
  await button(dialog, 'New workspace').waitFor()
  await checkEnglish(dialog)
  const space = 'lang-' + randomUUID().slice(0, 8)
  await dialog.locator('[name=title]').fill('Atlas Works')
  await dialog.locator('[name=id]').fill(space)
  await dialog.locator('[name=sandboxReview]').check()
  await dialog.locator('.language-switch').click()
  assert.equal(await dialog.locator('[name=title]').inputValue(), 'Atlas Works')
  await button(dialog, '切换到英文').click()
  await button(dialog, 'New workspace').click()
  await p.waitForFunction((id) => document.querySelector('.top .ws select')?.value === id, space)
  await p.reload()
  await button(p.locator('.top'), 'Switch to Chinese').waitFor()
  if ((await workspace.inputValue()) !== space) await workspace.selectOption(space)
  const launch = p.locator('.launch')
  await button(launch, 'Generate preview').waitFor()
  await checkEnglish(p.locator('.app'))
  await p.keyboard.press('Control+k')
  const search = p.locator('dialog[open] input[type=search], dialog[open] input[aria-label="Search tools"]').first()
  await search.fill('Rules')
  await button(p.locator('dialog[open]'), 'Rules').waitFor()
  await checkEnglish(p.locator('dialog[open]'))
  await p.keyboard.press('Escape')
  await button(launch, 'Install package').click()
  await checkEnglish(launch)
  await button(launch, 'Workflows').click()
  await see('Include sample data')
  await checkEnglish(fc)
  await press('AI planner')
  const input = fc.getByLabel('Workflow request', { exact: true })
  const request = 'Keep my draft / 保留原始输入'
  await press('Start from scratch')
  assert.match(await input.inputValue(), /Machine/)
  await checkEnglish(fc)
  await input.fill(request)
  await press('Switch to Chinese')
  assert.equal(await fc.getByLabel('编排需求', { exact: true }).inputValue(), request)
  await press('切换到英文')
  assert.equal(await input.inputValue(), request)
  await input.fill('')
  await checkEnglish(fc)
  await press('Canvas')
  await fc.getByLabel('Workflow package', { exact: true }).selectOption('changqing')
  await press('Link coverage')
  await press('Save workflow')
  await see('Draft saved')
  await press('Test')
  await see('Test complete')
  await press('Dismiss')
  const data = await p.request.post(origin + '/api/compositions?space=' + space, {
    headers: { origin }, data: { action: 'status' },
  })
  assert.equal(data.status(), 200)
  const draft = (await data.json()).editions[0]
  assert.equal(draft.trial.steps.length, 6)
  assert.equal(draft.trial.steps.flatMap((s) => s.warnings).length, 0)
  await checkEnglish(fc)
  await screen('workflow-en')
  await press('Switch to Chinese')
  await see('试跑结果')
  await screen('workflow-zh-CN')
  await press('切换到英文')
  await checkEnglish(fc)
  for (const width of [768, 390, 360]) {
    await p.setViewportSize({ width, height: 850 })
    assert.ok(await fc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Workflow width ' + width)
    await checkEnglish(fc)
    await press('Switch to Chinese')
    await press('切换到英文')
  }
  await p.setViewportSize({ width: 1440, height: 920 })
  for (const name of ['Marketplace', 'Operations', 'Enterprise runtime', 'Service levels']) {
    await press(name)
    await p.waitForLoadState('networkidle')
    await checkEnglish(fc)
  }
  await press('Close workflows')
  for (const route of ['graph', 'model', 'canvas', 'modeling', 'rules', 'inbox', 'review', 'organization', 'access', 'platform', 'audit', 'sources']) {
    await p.goto(origin + '/#' + route)
    await p.waitForFunction((key) => location.hash === '#' + key, route)
    await p.waitForLoadState('networkidle')
    assert.equal(new URL(p.url()).hash, '#' + route)
    assert.equal(await workspace.inputValue(), space)
    await checkEnglish(p.locator('.app'))
  }
  await top.click()
  await p.reload()
  await button(p.locator('.top'), '切换到英文').waitFor()
  await p.goto(origin + '/?lang=en#center')
  await button(p.locator('.top'), 'Switch to Chinese').waitFor()
  await top.click()
  assert.equal(new URL(p.url()).searchParams.get('lang'), 'zh-CN')
  assert.equal(new URL(p.url()).hash, '#center')
  assert.deepEqual(errors, [])
  console.log('PASS English workspace, dialog and draft retention, six-node trial, responsive switch and URL preferences')
} finally {
  await browser.close()
}

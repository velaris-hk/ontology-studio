// Read-only browser run. No new case, saved draft or review.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const feed = process.argv.includes('--feeds')
const policy = feed || process.argv.includes('--policy')
const proof = policy || process.argv.includes('--vouchers')
const prefix = feed ? '.local/feeds-' : policy ? '.local/policy-' : proof ? '.local/voucher-' : '.local/'
const { checks } = JSON.parse(await readFile(prefix + 'recovery-all.json'))
const url = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, locale: 'zh-CN' })
const issues = []
page.on('pageerror', (e) => issues.push(e.message))
page.setDefaultTimeout(9000)
const button = (name) => page.getByRole('button', { name, exact: true })
const label = (name) => page.getByLabel(name, { exact: true })
const scene = (name) => page.locator('.rp-scenes button').filter({ hasText: name }).click()
const shot = async (name, fullPage = false) => {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(320)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
  await page.screenshot({
    path:
      '.local/screens/' +
      (feed ? 'v9-report-' : policy ? 'v8-report-' : proof ? 'voucher-report-' : 'report-') +
      name +
      '.png',
    fullPage,
  })
}
try {
  for (const r of checks) {
    await page.goto(url + '/?case=' + r.caseId + '#runs')
    await page.locator('.meta').filter({ hasText: r.caseId }).waitFor()
    const rc = page.locator('.rp-case')
    await rc.getByText(/已续办并签收/).waitFor()
    assert.ok(['O04', 'O09', 'R12', 'chain'].includes(r.node))
    const before = await rc.locator('.rc-amounts').innerText()
    if (r.node === 'O09') assert.match(before, /179\.99/)
    if (['R12', 'chain'].includes(r.node)) {
      assert.match(before, /75\.00/)
      assert.match(before, /27\.00/)
    }
    assert.equal(await rc.locator('.rt-route').count(), r.recalculations.length)
    await page.locator('.math summary').click()
    await shot(r.entry + '-' + r.node)
    if (r.node === 'chain') {
      for (const x of await rc.locator('.rc-list > summary').all()) await x.click()
      if (proof) {
        const reports = rc.locator('.vc-report')
        assert.equal(await reports.count(), 3)
        for (const report of await reports.all()) {
          await report.getByRole('button', { name: '预览原件' }).click()
        }
        await page.waitForFunction(
          () =>
            Array.from(document.querySelectorAll('.vc-preview img')).filter((x) => x.naturalWidth > 0)
              .length === 2,
        )
        await rc.getByRole('table', { name: '原工作表内容' }).waitFor()
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.waitForTimeout(400)
        for (const [n, report] of (await reports.all()).entries()) {
          await report.screenshot({
            path:
              '.local/screens/' +
              (feed ? 'v9-' : policy ? 'v8-' : 'voucher-') +
              r.entry +
              '-' +
              ['O04', 'O09', 'R12'][n] +
              '.png',
          })
        }
      }
      await shot(r.entry + '-timeline', true)
      await page.setViewportSize({ width: 390, height: 844 })
      await shot(r.entry + '-mobile', true)
      if (proof) {
        assert.ok(
          await rc
            .locator('.vc-table tbody th')
            .evaluateAll((items) => items.every((t) => t.getBoundingClientRect().width > 180)),
        )
        await page.setViewportSize({ width: 390, height: 2110 })
        await rc
          .locator('.vc-report')
          .last()
          .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
        await rc
          .locator('.vc-report')
          .last()
          .screenshot({
            path: '.local/screens/' + (feed ? 'v9-' : policy ? 'v8-' : 'voucher-') + r.entry + '-mobile.png',
          })
        for (const width of [360, 768, 1024, 1280, 1460]) {
          await page.setViewportSize({ width, height: 950 })
          assert.ok(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth + 1 &&
                [...document.querySelectorAll('.vc-report')].every((t) => t.scrollWidth <= t.clientWidth + 1),
            ),
          )
        }
      }
      await page.setViewportSize({ width: 1440, height: 1100 })
    }
  }
  assert.equal(checks.filter((t) => t.node === 'chain').length, 2)
  for (const post of ['finance', 'care', 'logistics', 'ops']) {
    await label('切换演练身份').selectOption(post)
    await page.waitForFunction((v) => document.querySelector('[aria-label="切换演练身份"]').value === v, post)
    await page.locator('.app[aria-busy=false]').waitFor()
    const state = await (await page.request.get(url + '/api/state?space=haohu')).json()
    assert.equal(state.actor.post, post)
    if (policy) {
      assert.ok(state.runs.every((r) => r.proofIssues.every((t) => t.review_post === post)))
      const forbidden = await page.request.post(url + '/api/vouchers/catalog?space=haohu', {
        headers: { origin: url },
        data: { node: 'R12' },
      })
      assert.equal(forbidden.status(), 403)
    }
    assert.ok(
      state.runs.every(
        (r) => r.recovery.plan.reviewer === post && r.supplements.every((s) => s.review_post === post),
      ),
    )
    assert.ok(!state.sources.some((s) => s.audience === 'finance'))
    assert.equal((await page.request.get(url + '/api/rules/state?space=haohu')).status(), 403)
  }
  await label('切换演练身份').selectOption('owner')
  await page.locator('header strong').filter({ hasText: '建模管理员' }).first().waitFor()
  await page.goto(url + '/#bindings')
  await scene('成本分摊')
  assert.equal(await label('审核岗位').inputValue(), 'finance')
  if (proof) assert.ok(await label('要求原件验真').isChecked())
  await shot('policy', true)
  if (policy) {
    await button('查看验真配置').click()
    const dialog = page.getByRole('dialog', { name: '凭证验真配置' })
    for (const width of [360, 390, 768, 1024, 1280, 1460]) {
      await page.setViewportSize({ width, height: width < 500 ? 814 : 980 })
      for (const [i, title] of [
        '凭证模板',
        '字段映射',
        '原案比对',
        '验真来源',
        '异常处理',
        '试识别',
      ].entries()) {
        await dialog.getByRole('button', { name: title, exact: true }).click()
        await dialog.getByRole('heading', { name: title, exact: true }).waitFor()
        const overflow = await dialog.evaluate((el) =>
          [el, ...el.querySelectorAll('.vs-body,.vs-work,.vs-nav,footer')]
            .filter((t) => t.scrollWidth > t.clientWidth + 1)
            .map((t) => [t.className, t.scrollWidth, t.clientWidth]),
        )
        assert.deepEqual(overflow, [], title + ' @ ' + width + ' ' + JSON.stringify(overflow))
        if (width === 390 || width === 1024)
          await dialog.screenshot({
            path: '.local/screens/' + (feed ? 'feedconfig-' : 'config-') + width + '-' + i + '.png',
          })
      }
    }
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    console.log('PASS 36 verification tabs at six widths')
  }
  await button('基于此版修改').click()
  if (proof) {
    await label('要求原件验真').uncheck()
    assert.ok(await label('必交凭证名称').isEnabled())
    await label('要求原件验真').check()
    assert.ok(await label('必交凭证名称').isDisabled())
  }
  if (policy) {
    await button('配置凭证验真').click()
    const dialog = page.getByRole('dialog', { name: '凭证验真配置' })
    const title = label('模板名称')
    assert.equal(await title.inputValue(), '月度分摊清单')
    await dialog.getByText('当前配置已通过试识别', { exact: true }).waitFor()
    const waiting = page.waitForResponse(
      (r) =>
        r.url().includes('/api/vouchers/trial-state?') &&
        r.request().postDataJSON()?.plan?.policy?.name === '仅修改未保存',
    )
    await title.fill('仅修改未保存')
    const response = await waiting
    assert.equal(response.status(), 200)
    assert.equal((await response.json()).trial, null)
    assert.equal(await dialog.getByText('当前配置已通过试识别', { exact: true }).count(), 0)
    await title.fill('月度分摊清单')
    await dialog.getByText('当前配置已通过试识别', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: '关闭凭证配置' }).click()
    console.log('PASS restricted access and trial invalidation for unpublished changes')
  }
  await scene('退货物流')
  await page.locator('.rt-nodes button').filter({ hasText: 'O05' }).click()
  await label('映射 ReturnParcel.matched').selectOption('ReturnParcel.received')
  await label('未通过时动作').selectOption('need')
  await label('审核岗位').selectOption('care')
  await label('必交凭证名称').fill('入库单号、签收流水')
  await button('R10 商品毛利').click()
  await button('原生工作流').click()
  await button('查看规则与样本').click()
  await button('配置智脉绑定').click()
  assert.equal(await label('审核岗位').inputValue(), 'care')
  assert.equal(await label('必交凭证名称').inputValue(), '入库单号、签收流水')
  assert.equal(await button('R10 商品毛利').getAttribute('aria-pressed'), 'false')
  assert.equal(await button('原生工作流').getAttribute('aria-pressed'), 'false')
  assert.equal(await label('条件字段 1').inputValue(), 'ReturnParcel.received')
  await shot('draft', true)
  assert.deepEqual(issues, [])
  console.log(
    'PASS 8 original case links with initial values, two timelines, mobile rendering and unsaved O05 Agent-only draft',
  )
} catch (e) {
  console.log(issues)
  await page.screenshot({
    path:
      '.local/screens/' +
      (feed ? 'v9-error' : policy ? 'v8-error' : proof ? 'voucher-error' : 'report-error') +
      '.png',
    fullPage: true,
  })
  throw e
} finally {
  await browser.close()
}

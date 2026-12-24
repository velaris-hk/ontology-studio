// Only for the local Haohu synthetic lab. All approval notes explicitly identify simulated actors.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
const proof = process.argv.includes('--vouchers')
const series = proof ? 'voucher-plan-' : 'plan-'
const url = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ viewport: { width: 1460, height: 1080 }, locale: 'zh-CN' })
page.setDefaultTimeout(9000)
const btn = (name) => page.getByRole('button', { name, exact: true })
const label = (name) => page.getByLabel(name, { exact: true })
const wait = (t) => page.getByText(t, { exact: true }).first().waitFor()
const scene = async (name) => page.locator('.rp-scenes button').filter({ hasText: name }).click()
const shot = async (name) => {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(280)
  await page.screenshot({ path: '.local/screens/' + series + name + '.png', fullPage: true })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
}
const issues = []
page.on('pageerror', (e) => issues.push(e.message))
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(url + '/#bindings')
  await page.locator('.rp-scenes').waitFor()
  const get = async (path = 'rules/state') =>
    (await page.request.get(url + '/api/' + path + '?space=haohu')).json()
  const info = await get('state'),
    h = await get('health')
  assert.ok(
    h.local && h.plugin && info.integration.online && info.integration.name === '皓湖电商 · 本体隔离联调',
  )
  assert.equal(info.scenarios.length, 7)
  assert.ok(info.runs.every((t) => t.source_mode === 'synthetic'))
  const { version: v, active } = await get()
  assert.ok(v.state === 'published' && v.rev === active, '保留已有草稿和待审规则')
  if (
    (proof && !v.program.some((t) => t.binding?.recovery?.verification)) ||
    (!proof && !v.program.some((t) => t.binding?.recovery))
  ) {
    if (proof) {
      assert.ok(
        v.rev === 3 &&
          v.publish_note === '仅供 0.6 版皓湖本机合成三节点补证演练。' &&
          v.program.filter((t) => t.binding?.recovery).length === 3,
      )
      await btn('基于此版修改').click()
      for (const s of ['退货物流', '退款到账', '成本分摊']) {
        await scene(s)
        await label('要求原件验真').check()
        assert.ok(await label('必交凭证名称').isDisabled())
      }
    } else {
      assert.ok(
        v.program.length === 9 &&
          v.program.at(-1).binding.node === 'O09' &&
          v.publish_note.includes('合成退款补证联调'),
        '仅在自动化 R2 样例上操作',
      )
      await btn('基于此版修改').click()
      await scene('退款到账')
      await btn('配置补证与重算').click()
      await label('审核岗位').selectOption('finance')
      await label('审核岗位').selectOption('care')
      await label('必交凭证名称').fill('支付回执号、对账批次')
      await btn('R02 退款冲减').click()
      await btn('R02 退款冲减').click()
      await shot('receipt')
      await scene('退货物流')
      await label('必交凭证名称').fill('退回运单号、揽收扫描单')
      await btn('R10 商品毛利').click()
      await btn('R10 商品毛利').click()
      await shot('parcel')
      await scene('成本分摊')
      await btn('添加条件').click()
      await label('条件字段 2').selectOption('Allocation.variable')
      await label('比较方式 2').selectOption('gte')
      await label('条件值 2').fill('9000')
      await btn('查看规则与样本').click()
      await btn('配置智脉绑定').click()
      assert.equal(await label('条件值 2').inputValue(), '9000')
    }
    await shot('edit')
    await btn('模拟全部规则').click()
    await wait('47 / 47 通过')
    const pending = (await get()).version
    assert.equal(pending.report.total, 47)
    assert.ok(pending.report.rows.every((r) => r.pass))
    assert.deepEqual(
      pending.program
        .filter((t) => t.binding?.recovery)
        .map((t) => [t.binding.node, t.binding.recovery.reviewer, t.binding.recovery.targets]),
      [
        ['O09', 'care', ['R02', 'R10', 'R12']],
        ['O04', 'logistics', ['R10', 'R12']],
        ['R12', 'finance', ['R12']],
      ],
    )
    if (proof)
      assert.ok(
        pending.program
          .filter((t) => t.binding?.recovery)
          .every((t) => t.binding.recovery.verification === 'required'),
      )
    await label('送审说明').fill(
      proof ? '本机演练，启用三节点合成原件验真和分岗复核。' : '本机合成演练，按物流、售后与财务三个岗位复核。',
    )
    await btn('提交人工审核').click()
    await wait('请切换至资料审核员，核对表达式和模拟结果。')
    await label('切换演练身份').selectOption('reviewer')
    await btn('审核通过').waitFor()
    for (const s of ['退货物流', '退款到账', '成本分摊']) {
      await scene(s)
      assert.ok(await label('审核岗位').isDisabled())
      if (proof)
        assert.ok((await label('要求原件验真').isChecked()) && (await label('要求原件验真').isDisabled()))
    }
    await label('审核意见').fill(
      proof
        ? '本机自动化复核，三类合成原件验真、审批岗位和重算范围，47 项模拟通过。'
        : '本机自动化复核 · 三类补证、岗位、条件与重算范围及 47 项模拟，无真实授权。',
    )
    await shot('review')
    await btn('审核通过').click()
    await wait('审核已通过，等待建模管理员发布。')
    await label('切换演练身份').selectOption('owner')
    await label('发布说明').fill(
      proof ? '仅供 0.7 版皓湖本机合成凭证验真演练。' : '仅供 0.6 版皓湖本机合成三节点补证演练。',
    )
    await btn('发布规则').click()
    await page.locator('.rs-header strong').filter({ hasText: '已发布' }).waitFor()
  }
  const { version: now, active: live } = await get()
  assert.ok(
    now.rev === live &&
      now.publish_note.includes(proof ? '合成凭证验真演练' : '合成三节点补证演练') &&
      now.report.passed === 47,
  )
  await writeFile(
    proof ? '.local/voucher-plans.json' : '.local/plans.json',
    JSON.stringify(
      {
        workflow: info.integration.version,
        model: now.model_rev,
        rev: live,
        report: now.report,
        policies: now.program.filter((t) => t.binding?.recovery),
        review: now.review_note,
        publish: now.publish_note,
      },
      null,
      2,
    ) + '\n',
  )
  for (const w of [1460, 1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width: w, height: 960 })
    await scene('退款到账')
    await scene('成本分摊')
    await shot(w)
  }
  assert.deepEqual(issues, [])
  console.log('PASS published R' + live, now.report.total, 'simulations and six widths')
} catch (e) {
  console.log(issues, (await page.locator('body').innerText()).slice(0, 820))
  await page.screenshot({ path: '.local/screens/' + series + 'error.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}

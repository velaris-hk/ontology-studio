// Synthetic receipts only. Never act on arbitrary pending material or real organizations.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile, copyFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
const url = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT || 39850)
const ref = JSON.parse(await readFile('.local/dual.json'))
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1460, height: 1070 }, locale: 'zh-CN' })
p.setDefaultTimeout(10000)
const errors = []
p.on('pageerror', (err) => errors.push(err.message))
const button = (name) => p.getByRole('button', { name, exact: true })
const panel = p.locator('.rc')
const get = async (path = 'state') => (await p.request.get(url + '/api/' + path + '?space=haohu')).json()
const post = async (path, data, code) => {
  const res = await p.request.post(url + '/api/supplements/' + path + '?space=haohu', {
    headers: { origin: url },
    data,
  })
  const out = await res.json()
  assert.equal(res.status(), code, path + ' ' + (out.error ?? ''))
  return out
}
const role = async (name) => {
  if ((await get()).actor.role === name) return
  await p.getByLabel('切换演练身份').selectOption(name)
  await p.waitForFunction((n) => document.querySelector('[aria-label="切换演练身份"]').value === n, name)
  await p.locator('.app[aria-busy=false]').waitFor()
}
const perform = async (name, path) => {
  const response = p.waitForResponse(
    (r) => r.url().includes('/api/supplements/' + path) && r.request().method() === 'POST',
    { timeout: 145000 },
  )
  await button(name).click()
  const res = await response
  const body = await res.json()
  assert.ok(res.ok(), body.error)
  await p.locator('.app[aria-busy=false]').waitFor({ timeout: 15000 })
  return { input: res.request().postDataJSON(), body }
}
const shot = async (name) => {
  await p.evaluate(() => window.scrollTo(0, 0))
  await p.waitForTimeout(320)
  await p.screenshot({ path: '.local/screens/recheck-' + name + '.png', fullPage: true })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
}
try {
  await p.goto(url + '/#runs')
  await p.getByLabel('选择联调订单').waitFor()
  const info = await get()
  assert.ok(
    (await get('health')).local &&
      info.integration.online &&
      info.integration.name === '皓湖电商 · 本体隔离联调',
  )
  const rules = await get('rules/state')
  assert.ok(rules.version.rev === rules.active && rules.version.publish_note.includes('合成退款补证联调'))
  const cases = ref.cases.filter((r) => r.scenario === 'D1010-L1')
  assert.equal(cases.length, 2)
  if (
    cases.every((t) => t.status === '待补证' && info.runs.find((r) => r.case_id === t.caseId)?.attempt === 0)
  ) {
    await copyFile('.local/dual.json', '.local/recheck-before.json')
    await copyFile('.local/rule-acceptance.json', '.local/recheck-calls-before.json')
  }
  await p.getByLabel('选择联调订单').selectOption('D1010-L1')
  for (const row of cases) {
    const current = async () => (await get()).runs.find((t) => t.case_id === row.caseId)
    let r = await current()
    assert.ok(r && r.source_mode === 'synthetic' && r.rule_rev === rules.active && r.entry === row.entry)
    await role('owner')
    await p
      .locator('button.pick')
      .filter({ hasText: row.entry === 'agent' ? 'Agent' : '智脉原生' })
      .first()
      .click()
    await p.locator('.meta').filter({ hasText: r.case_id }).waitFor()
    assert.equal(r.original.paidBack, 17999)
    const start = r.id
    assert.ok(
      r.supplements.every((t) => t.voucher.startsWith('LAB-') && t.evidence.startsWith('本机合成渠道对账单')),
    )
    for (let n = r.supplements.filter((s) => s.state !== 'pending').length; n < 3; n++) {
      r = await current()
      assert.ok(
        r.resumable && r.state === 'need' && r.external_rev === row.remoteRev && r.current_step === 'O09',
      )
      assert.equal(r.summary, null)
      assert.ok(!r.steps.some((t) => t.step === 'R02'))
      const context = { id: r.id, caseId: r.case_id, rev: r.external_rev, attempt: r.attempt }
      await role('owner')
      let q = r.supplements.find((t) => t.state === 'pending')
      if (!q) {
        await button('填入合成样例').click()
        if (n < 2) await panel.getByLabel('实退金额（元）').fill(n === 0 ? '123.45' : '179.98')
        if (n === 2) await shot('form-' + r.entry)
        const { input, body } = await perform('提交补证', 'submit')
        assert.equal(body.state, 'pending')
        const replay = await post('submit', input, 200)
        assert.ok(replay.replay && replay.id === body.id)
        await post('submit', { ...input, payment: 'OTHER', requestKey: randomUUID() }, 400)
        await post('submit', { ...input, requestKey: randomUUID() }, 409)
        q = (await current()).supplements.at(-1)
      }
      assert.ok(q.paid_back === [12345, 17998, 18000][n])
      const vote = { ...context, proposal: q.id, accept: true, note: '本机合成凭证复核' }
      await post('review', vote, 403)
      await role('reviewer')
      await post('review', { ...vote, caseId: cases.find((t) => t.entry !== row.entry).caseId }, 409)
      await panel
        .getByLabel('补证审核意见')
        .fill(n === 0 ? '合成演练驳回，凭证依据不足' : '自动化合成复核，已核对原案与更正回执')
      if (n === 2) await shot('review-' + r.entry)
      const { input } = await perform(n === 0 ? '驳回补证' : '复核并自动续办', 'review')
      r = await current()
      console.log(
        r.entry,
        r.case_id,
        r.state,
        'attempt',
        r.attempt,
        'rev',
        r.external_rev,
        r.error,
        r.summary?.contribution,
      )
      assert.equal(r.case_id, row.caseId)
      assert.equal(r.id, start)
      assert.equal(r.attempt, n)
      assert.equal(r.state, n === 2 ? 'accepted' : 'need')
      assert.equal(r.supplements.at(-1).state, n === 0 ? 'rejected' : 'approved')
      await post('review', input, 409)
      if (n === 1) {
        assert.equal(r.calls.filter((t) => t.attempt === 1 && t.outcome === 'need').length, 2)
        assert.equal(r.external_rev, row.remoteRev)
        await shot('still-' + r.entry)
      }
    }
    assert.equal(r.state, 'accepted')
    assert.equal(r.summary.contribution, 25000)
    await p.locator('.rs-trace > summary').click()
    await shot('done-' + r.entry)
    if (r.entry === 'agent') {
      await p.setViewportSize({ width: 390, height: 844 })
      await shot('mobile')
      await p.setViewportSize({ width: 1460, height: 1070 })
    }
  }
  assert.deepEqual(errors, [])
  console.log('PASS two original cases, rejected evidence, still different, corrected, no resubmission')
} catch (e) {
  console.log(errors, (await p.locator('body').innerText()).slice(0, 830))
  await p.screenshot({ path: '.local/screens/recheck-error.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}

// Verify that every signed receipt has the same scoped reference in the UI after a new login.
import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { impact, impactPrefix, edition } from './impact-fixture.mjs'
const { checks } = JSON.parse(
  await readFile(
    impact
      ? '.local/' + impactPrefix + 'recovery-verified.json'
      : process.argv.includes('--revised')
        ? '.local/edition27-recovery-verified.json'
        : process.argv.includes('--governance')
          ? '.local/governance27-recovery-verified.json'
          : '.local/knowledge26-recovery-verified.json',
  ),
)
assert.equal(checks.length, 6)
const origin = 'http://127.0.0.1:39850'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1400, height: 980 } })
  p.setDefaultTimeout(18000)
  const state = async () => (await p.request.get(origin + '/api/state?space=haohu')).json()
  const host = await state()
  assert.equal(host.integration.name, '皓湖电商 · 本体隔离联调')
  assert.equal(host.access.mode, 'local_implicit')
  const op = await p.request.post(origin + '/api/identity?space=haohu', {
    headers: { origin },
    data: { role: 'owner', profile: 'operator' },
  })
  assert.ok(op.ok())
  const profile = await state()
  assert.equal(profile.access.current.key, 'operator')
  for (const receipt of checks) {
    const run = profile.runs.find((r) => r.id === receipt.id)
    assert.equal(run.guidance.length, 1)
    const [lesson] = run.guidance
    assert.equal(lesson.id, receipt.knowledge.id)
    assert.equal(lesson.revision, receipt.knowledge.revision)
    assert.equal(
      lesson.edition,
      impact
        ? edition(receipt.node, receipt.knowledge.arm)
        : process.argv.includes('--revised') && receipt.node === 'R12'
          ? 2
          : 1,
    )
    if ('adopted' in receipt) assert.equal(lesson.adopted, receipt.adopted)
    await p.goto(origin + '/?case=' + receipt.caseId + '#runs')
    await p.locator('.meta').filter({ hasText: receipt.caseId }).waitFor()
    const card = p.locator('.ws-run-note')
    await card.locator('summary').filter({ hasText: lesson.title }).click()
    await card.getByText(lesson.guidance, { exact: true }).waitFor()
    if (receipt.knowledge.arm) {
      assert.equal(lesson.arm, receipt.knowledge.arm)
      assert.ok((await card.innerText()).includes(lesson.arm === 'control' ? '原版组' : '新版组'))
    }
    assert.match(await card.innerText(), new RegExp(receipt.scenario))
    console.log('PASS case guidance', receipt.entry, receipt.node, lesson.title)
  }
} finally {
  await browser.close()
}

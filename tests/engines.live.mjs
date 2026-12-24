// Recheck an existing exercise. No new model calls, approvals or data syncs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { threshold } from '../src/studio-catalog.ts'
import { foundry } from '../integrations/engines/foundry.ts'
import { read, query } from '../integrations/engines/lifecycle.ts'
import { reconcile } from '../integrations/engines/verify.ts'
import { projection } from '../integrations/engines/snapshot.ts'
import { checkModel } from '../integrations/engines/nvidia.ts'

const origin = 'http://127.0.0.1:39850'
const first = await fetch(origin + '/api/state?space=haohu', { redirect: 'error' })
const state = await first.json()
assert.equal(state.access.mode, 'local_implicit')
assert.equal(state.access.current.key, 'owner')
assert.equal(state.integration.online, true)
const cookie = first.headers.get('set-cookie').split(';')[0]
async function call(input, expected = 200, action = 'center/engines') {
  const response = await fetch(origin + '/api/' + action + '?space=haohu', {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(input),
    redirect: 'error',
  })
  assert.equal(response.status, expected)
  return response.json()
}
const panel = await call({ action: 'status' })
const { helix, receipts, preview } = panel
assert.ok(helix.ready && panel.nvidia)
assert.equal(helix.feed.status, 'CONNECTOR_SYNC_STATUS_SUCCEEDED')
assert.equal(receipts.semantic.columns, 10)
assert.equal(receipts.verify.rows, 8)
assert.equal(receipts.verify.workflows, 2)
assert.equal(receipts.verify.load, helix.state.latest.id)
const rule = await (await fetch(origin + '/api/rules/state?space=haohu', { headers: { cookie } })).json()
const limit = threshold(
  rule.version.program.find((r) => r.binding?.node === 'R12' && r.binding.pass === 'resume').expression,
)
const snap = projection(state.runs, state.space.model_rev, Number(preview.tag.split(' ')[1].slice(1)), limit)
assert.equal(snap.key, preview.stamp)
const key = (k) => readFileSync('.local/' + k + '.key', 'utf8').trim()
for (const k of ['nv-gateway', 'foundry19']) assert.ok(!JSON.stringify(panel).includes(key(k)))
const connect = await foundry(key('foundry19'))()
assert.equal(connect.ontologyId, helix.ontology)
const nv = await fetch('http://127.0.0.1:39896/api/model/export', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-auto-ontology-gateway-token': key('nv-gateway') },
  body: JSON.stringify({ databases: [receipts.semantic.database] }),
  redirect: 'error',
})
assert.ok(nv.ok)
assert.equal(checkModel(snap, await nv.text(), receipts.semantic.database).columns, 10)
for (const entry of ['native', 'agent']) {
  const [data] = await read(
    connect,
    receipts.verify.load,
    [{ query: query(entry) }],
    undefined,
    entry === 'agent',
  )
  assert.equal(reconcile(snap, entry, data).length, 4)
}
const mcp = await fetch('http://127.0.0.1:39894/mcp', {
  method: 'POST',
  headers: {
    authorization: 'Bearer ' + key('foundry19'),
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
    'MCP-Protocol-Version': '2025-06-18',
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  redirect: 'error',
})
assert.ok(mcp.ok)
const body = await mcp.text()
const tools = JSON.parse(body.startsWith('event') ? body.split('data:')[1] : body).result.tools
assert.ok(tools.length > 0)
assert.equal(helix.question.status, 'answered')
assert.ok(helix.question.citations > 0 && helix.question.queries > 0)
assert.equal(helix.automation.lastRun.status, 'succeeded')
await call({ action: 'verify', stamp: '0'.repeat(64), target: receipts.verify.load }, 409)
await call({ action: 'status', url: 'http://not-used.invalid' }, 400)
const restricted =
  state.access.choices.find((t) => t.key === 'reviewer') ??
  state.access.choices.find((t) => t.key !== 'owner' && !t.post)
assert.ok(restricted)
await call({ role: restricted.role, profile: restricted.key }, 200, 'identity')
await call({ action: 'status' }, 403)
await call({ action: 'sync', stamp: preview.stamp }, 403)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  const page = await browser.newPage()
  await page.goto(origin + '/#center')
  await page.getByRole('button', { name: '本体引擎' }).click()
  const panel = page.locator('.engine-panel')
  await panel.getByText('两条入口已核对').waitFor({ timeout: 10000 })
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 860 })
    for (const name of ['皓湖演练', '原生工具']) {
      await panel.getByRole('button', { name, exact: true }).click()
      assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    }
  }
  const links = await panel.locator('a').evaluateAll((els) => els.map((el) => el.href))
  assert.ok(links.length >= 21)
  for (const link of links) assert.match(link, /^http:\/\/127\.0\.0\.1:3989[37]\//)
  console.log(
    'engine verification',
    JSON.stringify({
      entries: 2,
      rows: 8,
      attributes: 10,
      links: links.length,
      mcpTools: tools.length,
      screenWidths: 4,
      denied: 2,
    }),
  )
} finally {
  await browser.close()
}

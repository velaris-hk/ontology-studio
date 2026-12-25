// Read-only checks against explicitly bound, synthetic workspaces. No model calls.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { inventory, openTarget } from '../src/foundry-targets.ts'
import { read, query } from '../integrations/engines/lifecycle.ts'
import { reconcile } from '../integrations/engines/verify.ts'

const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const plans = JSON.parse(await readFile('.local/foundry23-plans.json'))
const { companyId: issuer, name } = JSON.parse(await readFile('.local/connection.json'))
assert.equal(name, '皓湖电商 · 本体隔离联调')
const boards = []
for (const space of ['haohu', 'blank23']) {
  const req = await fetch(base + '/api/state?space=' + space)
  const info = await req.json()
  assert.equal(info.access.mode, 'local_implicit')
  const headers = {
    cookie: req.headers.get('set-cookie').split(';')[0],
    origin: base,
    'content-type': 'application/json',
  }
  const post = (body) =>
    fetch(base + '/api/center/foundry?space=' + space, { method: 'POST', headers, body: JSON.stringify(body) })
  const b = await (await post({ seq: 0, command: { action: 'status' } })).json()
  assert.ok(b.published && b.published === b.release.id && !b.changed && !b.pending)
  assert.equal(b.state.load.id, b.release.load)
  assert.ok(b.state.load.current && b.state.load.status === 'ready')
  const grant = (await inventory(space, issuer)).find((t) => t.name === b.bound)
  assert.ok(grant && grant.origin === 'http://127.0.0.1:39894')
  const h = await openTarget(grant)
  boards.push({ b, h, post })
  if (space === 'haohu') {
    assert.equal(b.published, plans.foundryRelease)
    for (const entry of ['native', 'agent']) {
      const [data] = await read(h, b.release.load, [{ query: query(entry) }], undefined, entry === 'agent')
      assert.equal(reconcile(plans.baseline, entry, data).length, 4)
      console.log(entry, 'PASS graph join, amounts and contribution')
    }
  } else {
    assert.equal(info.space.model_rev, 0)
    assert.equal(info.runs.length, 0)
    assert.deepEqual(b.state.version.types.slice().sort(), ['Depot', 'StockItem'])
    for (const mcp of [false, true]) {
      const result = await read(
        h,
        b.release.load,
        ['StockItem', 'Depot'].map((type) => ({ query: { start: { type }, return: { count: {} } } })),
        undefined,
        mcp,
      )
      assert.deepEqual(
        result.map((x) => x.result.count),
        [2, 2],
      )
    }
    console.log('PASS independent inventory graph, API and MCP')
  }
}
for (const [i, { b, h, post }] of boards.entries()) {
  const other = boards[1 - i]
  assert.notEqual(h.workspaceId, other.h.workspaceId)
  assert.notEqual(b.revision, other.b.revision)
  assert.ok(!b.catalog.sets.some((t) => other.b.catalog.sets.some((s) => s.id === t.id)))
  assert.equal(
    (
      await post({
        seq: b.seq,
        revision: b.revision,
        command: { action: 'bind', target: other.b.options[0].key },
      })
    ).status,
    403,
  )
  assert.equal(
    (await post({ seq: b.seq, revision: other.b.revision, command: { action: 'reset' } })).status,
    409,
  )
  await assert.rejects(h.graph('/loads/' + other.b.release.load), /404|403/)
}
console.log('PASS cross-workspace binding, revision and load rejection')

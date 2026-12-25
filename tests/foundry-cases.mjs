// Freeze the synthetic exercise and release before launching the six new Zhimai runs.
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { threshold } from '../src/studio-catalog.ts'
import { projection } from '../integrations/engines/snapshot.ts'
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const response = await fetch(origin + '/api/state?space=haohu', { redirect: 'error' })
const s = await response.json()
assert.equal(s.access.mode, 'local_implicit')
assert.equal(s.integration.name, '皓湖电商 · 本体隔离联调')
const headers = {
  origin,
  cookie: response.headers.get('set-cookie').split(';')[0],
  'content-type': 'application/json',
}
const rule = await (await fetch(origin + '/api/rules/state?space=haohu', { headers })).json()
const board = await (
  await fetch(origin + '/api/center/foundry?space=haohu', {
    method: 'POST',
    headers,
    body: JSON.stringify({ seq: 0, command: { action: 'status' } }),
  })
).json()
assert.ok(
  board.published && board.published === board.release?.id && !board.changed && board.state.load.current,
)
const previous = JSON.parse(await readFile('.local/jobs22-plans.json'))
assert.equal(previous.rev, rule.active)
const limit = threshold(
  rule.version.program.find((r) => r.binding?.node === 'R12' && r.binding.pass === 'resume').expression,
)
const baseline = projection(s.runs, s.space.model_rev, rule.active, limit)
await writeFile(
  '.local/foundry23-plans.json',
  JSON.stringify({ ...previous, foundryRelease: board.published, baseline }),
  { flag: 'wx', mode: 0o600 },
)
console.log('Pinned isolated pilot and published graph')

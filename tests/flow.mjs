import { reviewFixture } from './reviewer.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
let cookie = ''
async function api(path = '/api/state', body) {
  const r = await fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
  })
  cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie
  const data = await r.json()
  assert.equal(r.ok, true, JSON.stringify(data.error))
  return data
}
const { integration, scenarios, objects, facts } = await api()
console.log(integration?.version, scenarios.length, objects.length, facts.length)
assert.equal(integration?.online, true)
for (const sc of scenarios.filter((t) => !['D1011-L1', 'D1012-L1', 'D1013-L1'].includes(t.code))) {
  const request = { entry: process.env.ENTRY || 'board', scenario: sc.code, requestKey: randomUUID() }
  const out = await api('/api/runs', request)
  const retry = await api('/api/runs', request)
  assert.equal(retry.id, out.id)
  assert.equal(retry.replay, true)
  const run = await reviewFixture(api, out)
  if (run.entry === 'agent') {
    for (const t of run.steps) {
      if (t.action === 'confirm') assert.equal(t.actor_ref, 'local-board')
      else assert.ok(t.heartbeat_id && t.actor_ref === integration.team[t.role].id)
    }
  }
  console.log(
    sc.code,
    run.case_id,
    run.state,
    run.current_step,
    run.steps.map((s) => s.step).join(' '),
    run.error,
    run.summary?.contribution,
  )
  assert.equal(
    run.state,
    { 'D1007-L2': 'accepted', 'D1008-L1': 'accepted', 'D1009-L1': 'manual', 'D1010-L1': 'need' }[sc.code],
  )
  if (run.state === 'accepted') {
    assert.equal(run.summary.gross, 34000)
    assert.equal(run.summary.contribution, 25000)
    assert.equal(run.handoff.decision, 'accept')
  } else {
    assert.equal(run.summary, null)
    assert.equal(run.handoff.decision, null)
    if (run.state === 'need') assert.equal(run.current_step, 'O09')
  }
}

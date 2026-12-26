import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
// Each execution uses an isolated, reviewed read-only flow over the six original case receipts.
export async function exercise({ api, s, t, e, role, metrics, useModel, list, ref, verify, delivery }) {
  const control = (x, code = 200) => api(s, 'governance', x, code)
  const snapshot = async (target = s) =>
    (await api(target, 'governance', { action: 'status' })).items.find((i) => i.flow === e.id)
  const run = async (edition) => {
    const x = await api(s, 'compositions', { action: 'run', ...ref(edition), request: randomUUID() })
    verify(s, edition, x)
    return x
  }
  let r = await snapshot()
  if (!r) {
    verify(s, e, e.trial)
    if (useModel) assert.match(e.planning.engine, /gemini/i)
    await run(e)
    const v = (await metrics(s)).find((x) => x.id === e.id)
    const trial = await api(s, 'tuning', {
      action: 'trial',
      model: useModel,
      id: e.id,
      evidence: v.evidence,
      rollout: { percent: 25, minimum: 1, warnings: 20, minutes: 15, ms: 25000 },
    })
    r = await snapshot()
    assert.equal(trial.id, r.id)
    assert.equal(r.state, 'pending')
    assert.equal((await list()).filter((x) => x.active)[0].version, 1)
  }
  if (useModel) assert.match(r.engine, /gemini/i)
  assert.ok(!(await snapshot(t)))
  await api(t, 'governance', { action: 'inspect', id: r.id, revision: r.revision }, 404)
  for (let i = 0; i < 12; i++) {
    r = await snapshot()
    if (['rolled', 'finished'].includes(r.state)) break
    assert.notEqual(r.state, 'blocked', r.note)
    if (r.intent) {
      const decision = {
        action: 'review',
        id: r.id,
        revision: r.revision,
        evidence: r.evidence,
        approve: true,
        reason: '隔离演练，确认两个版本及异常回滚条件',
      }
      await control(decision, 403)
      await role(s, 'reviewer')
      try {
        await control(decision)
      } finally {
        await role(s, 'owner')
      }
      continue
    }
    for (let tick = 0; tick < 60 && !r.checked; tick++) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      r = await snapshot()
      assert.ok(['canary', 'full'].includes(r.state), r.note)
    }
    assert.ok(r.checked)
    const current = (await list()).find((x) => x.active)
    for (let j = 0; !r.ready && j < 5; j++) {
      const out = await run(current)
      assert.equal(out.rollout, r.id)
      r = await snapshot()
    }
    assert.ok(r.ready)
    assert.ok(r.metrics.every((v) => !v.incidents))
    console.log(
      'PASS',
      r.percent + '%',
      r.engine,
      r.current.map((m) => 'V' + m.edition + ' × ' + m.n).join(', '),
    )
    await control({
      action: 'propose',
      intent: r.state === 'full' && delivery ? 'rollback' : r.action,
      id: r.id,
      revision: r.revision,
    })
  }
  assert.equal(r.state, delivery ? 'rolled' : 'finished')
  assert.ok(r.metrics.filter((m) => m.source === 'probe').every((m) => m.n >= 3))
  const [base, next] = r.metrics.filter((m) => m.source === 'traffic')
  assert.ok(base.n >= 4 && next.n >= 3)
  const active = (await list()).find((x) => x.active)
  assert.equal(active.version, delivery ? 1 : 2)
  await run(active)
  console.log(
    'PASS',
    s,
    r.state,
    'V' + active.version,
    r.change,
    'traffic',
    base.n,
    next.n,
    'incidents',
    base.incidents,
    next.incidents,
  )
}

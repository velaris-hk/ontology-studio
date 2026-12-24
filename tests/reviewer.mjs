import assert from 'node:assert/strict'
// Explicit, synthetic-only test operator. Never imported by the service.
export async function reviewFixture(api, out) {
  let r
  for (let n = 0; n <= 8; n++) {
    r = (await api()).runs.find((x) => x.id === out.id)
    assert.equal(r.source_mode, 'synthetic')
    if (r.state !== 'waiting') return r
    assert.ok(r.pending?.code)
    const body = {
      id: r.id,
      caseId: r.case_id,
      rev: r.external_rev,
      action: 'confirm',
      reason: '测试人员确认已核对合成演练依据 ' + r.pending.code,
    }
    console.log(r.scenario, 'board confirm', r.pending.code)
    out = await api('/api/confirm', body)
  }
  throw Error('unexpected gate loop')
}

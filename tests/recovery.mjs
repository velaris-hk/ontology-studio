// Only a provisioned Studio loopback instance with the single synthetic organization.
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { available, call } from '../integrations/zhimai/client.ts'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
let cookie = ''
async function api(path = '/api/state', body, expected = 200) {
  const res = await fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
  })
  cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
  const value = await res.json()
  assert.equal(res.status, expected, value.error || path)
  return value
}
import { readFile, writeFile } from 'node:fs/promises'
const ref = '.local/pending-test.json'
const { integration: c, runs } = await api()
assert.ok(c.online && c.name === '皓湖电商 · 本体隔离联调' && (await available(c)))
const scenario = 'D1008-L1'
if (process.argv.includes('--resume')) {
  const saved = JSON.parse(await readFile(ref, 'utf8'))
  const run = runs.find((r) => r.id === saved.id)
  assert.equal(run.entry, 'board')
  assert.equal(run.state, 'waiting')
  assert.equal(run.pending.code, 'O02')
  assert.equal(saved.caseId, run.case_id)
  assert.equal(saved.rev, run.external_rev)
  const reason = '测试人员核对合成资料后在智脉看板完成裁定'
  const sync = { ...saved, reason, action: 'sync' }
  const remote = await call(c, 'detail', { caseId: saved.caseId })
  if (remote.case.rev === saved.rev) {
    await api('/api/confirm', { ...sync, rev: saved.rev + 1 }, 409)
    await api('/api/confirm', sync, 409)
    assert.equal((await api()).runs.find((r) => r.id === saved.id).state, 'waiting')
    await call(c, 'confirm', {
      caseId: saved.caseId,
      expectedRev: saved.rev,
      idempotencyKey: randomUUID(),
      decision: run.pending.decision,
      proof: reason,
    })
  }
  const out = await api('/api/confirm', sync)
  const r = (await api()).runs.find((row) => row.id === out.id)
  assert.equal(r.state, 'waiting', r.error)
  assert.equal(r.pending.code, 'O03')
  assert.equal(r.error, null)
  assert.equal(r.steps.filter((t) => t.step === 'O02' && t.action === 'confirm').length, 1)
  await api('/api/confirm', sync, 409)
  const stop = { ...sync, action: 'stop', rev: r.external_rev, reason: '验证停单后不得重复签发合成凭证' }
  const ended = await api('/api/confirm', stop)
  assert.equal(ended.state, 'stopped')
  await api('/api/confirm', stop, 409)
  const stopped = await call(c, 'detail', { caseId: saved.caseId })
  assert.equal(stopped.case.state, 'stopped')
  assert.ok(!stopped.case.delivery)
  console.log('恢复同一案卷、拒绝提前同步与过期版本、原生裁定回读、停单与防重均通过', r.case_id)
} else {
  const start = await api('/api/runs', { scenario, requestKey: randomUUID(), entry: 'board' })
  const r = (await api()).runs.find((row) => row.id === start.id)
  assert.equal(r.state, 'waiting')
  assert.equal(r.source_mode, 'synthetic')
  const saved = { id: r.id, caseId: r.case_id, rev: r.external_rev }
  await writeFile(ref, JSON.stringify(saved), { mode: 0o600 })
  await api('/api/runs', { scenario, requestKey: randomUUID(), entry: 'agent' }, 409)
  console.log('已保存待审批合成案件并验证同单互斥', r.case_id)
}

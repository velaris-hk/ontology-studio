// Only a provisioned Studio loopback instance with the single synthetic organization.
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { sessions, roster } from '../integrations/zhimai/runtime.ts'
import { available, request } from '../integrations/zhimai/client.ts'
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
const { integration: c, runs } = await api()
assert.equal(c.name, '皓湖电商 · 本体隔离联调')
assert.match(c.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
assert(c.online && (await available(c)))
assert.ok(!runs.some((r) => ['running', 'waiting'].includes(r.state)), '跳过临时停权测试，请先完成演练')
const scenario = 'D1010-L1'
const run = { entry: 'agent', scenario, requestKey: randomUUID() }
for (const role of ['viewer', 'reviewer']) {
  await api('/api/identity', { role })
  for (const path of ['/api/native/prepare', '/api/runs', '/api/confirm']) await api(path, run, 403)
  if (role === 'viewer') {
    const v = await api()
    assert.deepEqual(v.runs, [])
    assert.equal(v.integration, null)
  }
}
await api('/api/identity', { role: 'owner' })
console.log('两种受限身份均无法发起、准备关联码或确认')
const t = await api('/api/native/prepare', { scenario })
await api('/api/runs', { ...run, entry: 'native', ticket: randomUUID() }, 403)
await api('/api/runs', { ...run, entry: 'native', ticket: t.token, scenario: 'D1009-L1' }, 403)
await api('/api/runs', { ...run, entry: 'native', ticket: t.token }, 409)
console.log('未知、跨单、未在智脉建案的关联码均被拒绝')
const active = async () => (await roster(c)).find((m) => m.role === 'logistics').agent
assert.ok(await active())
const manage = (action) =>
  request(c, 'plugins/zhimai.plugin-org/actions/identity-manage', { roleKey: 'logistics', action })
try {
  await manage('pause')
  assert.equal(await active(), false)
  await api('/api/runs', run, 403)
  console.log('仓配身份停用后禁止建案')
} finally {
  await manage('resume')
}
assert.ok(await active())
const team = sessions(c)
try {
  await assert.rejects(
    team.invoke('care', 'start', { scene: 'return', version: c.version, idempotencyKey: randomUUID() }),
    (e) => e.status === 403 && /岗位工具拒绝了 care/.test(e.message),
  )
  assert.ok(team.ids('care').runId)
  console.log('客服岗位不能调用仓配建案工具')
} finally {
  team.close()
}
assert.equal((await api()).runs.length, runs.length)
console.log('全部权限检查通过，未新增本体案件，仓配身份已恢复')

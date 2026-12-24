// Explicitly scoped to the idle Haohu lab. This test publishes two local versions.
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { routes } from './org-fixture.mjs'

const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const path = (verb) => origin + '/api/' + verb + '?space=haohu'
async function session() {
  const initial = await fetch(path('state'))
  const cookie = initial.headers.get('set-cookie').split(';')[0]
  const state = await initial.json()
  assert.equal(state.integration.name, '皓湖电商 · 本体隔离联调')
  assert.ok(
    state.integration.online && !state.runs.some((r) => ['running', 'waiting', 'need'].includes(r.state)),
  )
  return async (verb, data = {}, expected = 200) => {
    const r = await fetch(path(verb), {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
    const result = await r.json()
    assert.equal(r.status, expected, result.error || verb)
    return result
  }
}
const admin = await session(),
  user = await session()
const role = { role: 'reviewer', post: 'logistics' }
const original = await admin('org/overview')
assert.ok(original.versions[0].reason.startsWith('岗位演练') && original.directory.minutes === 0)
assert.equal(original.directory.snapshot.members.length, 1)
assert.equal(original.config.routes.length, routes.length)
for (const r of routes)
  assert.ok(original.config.routes.some((t) => Object.keys(r).every((k) => t[k] === r[k])))
assert.ok((await admin('dispatch/board')).tickets.every((t) => t.status === 'closed'))
const publish = (config, previous, reason) =>
  admin('org/publish', {
    config,
    previous,
    revision: original.directory.revision,
    reason: '岗位演练 · ' + reason,
  })
const restricted = structuredClone(original.config)
restricted.people[0].denied = ['logistics']
for (const route of restricted.routes) if (route.handler === 'logistics') route.handler = 'care'
await user('identity', role)
await user('dispatch/board')
const suspended = await publish(restricted, original.version, '临时取消仓配岗位，验证已登录会话')
let restored
try {
  await user('dispatch/board', {}, 403)
  await user('identity', role, 403)
  await user(
    'supplements/review',
    {
      id: randomUUID(),
      caseId: randomUUID(),
      proposal: randomUUID(),
      rev: 1,
      attempt: 0,
      accept: false,
      note: '仅测试岗位权限',
    },
    403,
  )
} finally {
  restored = await publish(original.config, suspended.version, '恢复仓配授权与原分派')
}
await user('dispatch/board')
const now = await admin('org/overview')
assert.deepEqual(now.config, original.config)
assert.deepEqual(now.directory.snapshot, original.directory.snapshot)
const result = {
  before: original.version,
  restricted: suspended.version,
  restored: restored.version,
  denied: ['dispatch/board', 'identity', 'supplements/review'],
  originalRestored: true,
}
await writeFile('.local/org-revocation.json', JSON.stringify(result, null, 2) + '\n')
console.log('PASS local role revocation, session checks and restoration', result)

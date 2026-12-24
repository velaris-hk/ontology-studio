import { readFile } from 'node:fs/promises'
const { id, key, space, purpose } = JSON.parse(
  await readFile(new URL('../.local/apps/analyst.json', import.meta.url), 'utf8'),
)
const base = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const context = { purpose, consumerRef: id + '/order-7' }
async function call(method, body) {
  const result = await fetch(base + '/v1/' + method + '?space=' + encodeURIComponent(space), {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: 'Bearer ' + id + '.' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ ...context, ...body }),
  })
  if (!result.ok) throw Error('本体服务拒绝请求 HTTP ' + result.status)
  return result.json()
}
const result = await call('resolve', {
  object: { type: 'OrderLine', namespace: 'demo-shop', key: 'D1007-L2' },
  modelRelease: 'v1',
  paths: ['request'],
})
const binding = { bindingId: result.bindingId, snapshotId: result.snapshotId }
const evidenceId = result.facts[0].evidence[0].evidenceId
await call('bindings/check', binding)
const evidence = await call('evidence/open', { ...binding, evidenceId })
console.log(result.facts[0].value, evidence.excerpt)

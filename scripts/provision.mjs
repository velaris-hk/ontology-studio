// Set up only the dedicated, local, synthetic Paperclip instance created by local.py.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setupRoles } from './roles.mjs'
import assert from 'node:assert/strict'
const host = resolve(process.argv[2]),
  base = process.env.ZHIMAI_ORIGIN
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base))
const pid = Number(readFileSync('.local/paperclip.pid', 'utf8'))
assert(pid > 1)
process.kill(pid, 0)
const plugin = 'zhimai.plugin-org',
  name = '皓湖电商 · 本体隔离联调'
const folder = join(host, 'packages/plugins/plugin-zhimai-org')
async function request(path, body) {
  const r = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { origin: base, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(35000),
  })
  const result = await r.json()
  if (!r.ok) throw Error(path + ' HTTP ' + r.status + ' ' + JSON.stringify(result).slice(0, 500))
  return result
}
const health = await request('health')
assert(health.deploymentMode === 'local_trusted' && health.deploymentExposure === 'private')
const companies = await request('companies')
assert(
  Array.isArray(companies) && companies.every((c) => c.name === name),
  'Will not modify a non-sandbox Paperclip',
)
const company =
  companies[0] ?? (await request('companies', { name, description: '仅用于隔离验证，全部数据均为合成记录。' }))
const companyId = company.id
console.log('local test company', companyId)
const list = await request('plugins')
let found = list.find((p) => p.pluginKey === plugin || p.packageName === '@zhimai/plugin-org')
if (!found) found = await request('plugins/install', { packageName: folder, isLocalPath: true })
console.log('org plugin', found.status)
for (let n = 0; n < 25 && found?.status !== 'ready'; n++) {
  await new Promise((r) => setTimeout(r, 350))
  found = (await request('plugins')).find(
    (p) => p.pluginKey === plugin || p.packageName === '@zhimai/plugin-org',
  )
}
assert.equal(found?.status, 'ready')
const data = async (key, params = {}) =>
  (await request('plugins/' + plugin + '/data/' + key, { companyId, params })).data
const action = async (key, params = {}) =>
  request('plugins/' + plugin + '/actions/' + key, { companyId, params })
const governance = await data('governance')
if (!governance.admins.some((a) => a.status === 'active' && a.userId === 'local-board'))
  await action('admin-bootstrap')
const { loadHaohuCatalogPack } = await import(pathToFileURL(join(folder, 'src/packs/haohu-loader.ts')).href)
const catalog = loadHaohuCatalogPack(resolve(process.env.HAOHU_CATALOG || '../皓湖电商运营/catalog.json'))
const plan = catalog.plans.find((p) => p.scene === 'return')
assert.equal(plan.steps.length, 14)
let flows = await data('flows', { scene: 'return' })
if (!flows.definitions.some((d) => d.version === catalog.version))
  await action('flow-install', { version: catalog.version, plans: [plan] })
flows = await data('flows', { scene: 'return' })
assert(flows.definitions.some((d) => d.version === catalog.version && d.enabled))
const actors = await setupRoles({
  catalogFile: resolve(process.env.HAOHU_CATALOG || '../皓湖电商运营/catalog.json'),
  company,
  request,
  data,
  action,
  plan,
  origin: base,
})
writeFileSync(
  '.local/connection.json',
  JSON.stringify(
    {
      companyId,
      name,
      ...actors,
      version: catalog.version,
      commit: health.commit,
      origin: base,
      steps: plan.steps.map(({ code, role, mode, name }) => ({ code, role, mode, name })),
    },
    null,
    2,
  ),
)
console.log('Installed return', catalog.version)

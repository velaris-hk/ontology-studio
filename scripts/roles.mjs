import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export async function setupRoles({ catalogFile, company, request, data, action, plan, origin }) {
  const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'))
  const baseline = resolve('../.org-pilot/flow-roles.json')
  const pilot = existsSync(baseline) ? JSON.parse(readFileSync(baseline, 'utf8')) : null
  const roles = [...new Set(plan.steps.map((s) => s.role))]
  assert.deepEqual(roles, ['logistics', 'care', 'finance', 'ops'])
  const agents = await request('companies/' + company.id + '/agents')
  const current = await data('governance')
  const team = {}
  for (const role of roles) {
    const title = catalog.roles[role].name
    if (pilot)
      assert(pilot.roles[role]?.installed === true && pilot.roles[role].agentId, '试点岗位未安装 ' + role)
    const name = title + ' · 本体联调'
    let agent = agents.find((a) => a.name === name)
    if (!agent) {
      agent = await request('companies/' + company.id + '/agents', {
        name,
        role: 'general',
        title,
        adapterType: 'process',
        adapterConfig: {
          command: process.execPath,
          args: [resolve('integrations/zhimai/agent.mjs'), role, origin],
          cwd: process.cwd(),
          timeoutSec: 100,
          graceSec: 3,
        },
        runtimeConfig: {
          heartbeat: { enabled: false, wakeOnDemand: true, intervalSec: 0, maxConcurrentRuns: 3 },
        },
      })
    }
    assert(agent.id && agent.companyId === company.id && agent.adapterType === 'process')
    const identity = current.identities.find((i) => i.roleKey === role)
    if (!identity) await action('identity-register', { roleKey: role, displayName: title, agentId: agent.id })
    else assert(identity.agentId === agent.id, '已有不同岗位绑定，停止初始化')
    // A withdrawn assignment must not be restored by an ordinary restart.
    if (!identity && !current.memberRoles.some((m) => m.userId === 'local-board' && m.roleKey === role))
      await action('member-role-set', { userId: 'local-board', roleKey: role, action: 'grant' })
    team[role] = { title, id: agent.id }
  }
  const route = 'companies/' + company.id + '/tools'
  const slug = 'plugin-' + Buffer.from('zhimai.plugin-org').toString('hex') + '-default'
  const list = await request(route + '/connections')
  const conn = (Array.isArray(list) ? list : list.connections).find(
    (r) => r.transport === 'plugin' && r.config?.sourceTemplateKey === slug,
  )
  const recordFile = '.local/access.json'
  let access = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null
  if (!access || access.company !== company.id) {
    const res =
      conn ?? (await request(route + '/apps/connect', { galleryKey: slug, connectionMethodKey: 'default' }))
    const id = res.connectionId ?? res.id
    assert(id)
    await request(route + '/apps/' + id + '/finish', {
      enabledCatalogEntryIds: [],
      askFirstCatalogEntryIds: [],
      access: { agentIds: Object.values(team).map((a) => a.id) },
    })
    access = { company: company.id, id }
    const { writeFileSync } = await import('node:fs')
    writeFileSync(recordFile, JSON.stringify(access), { mode: 0o600 })
  }
  const granted = '.local/grants-' + company.id + '.json'
  if (!existsSync(granted)) {
    const policies = await request(route + '/policies')
    const permissions = []
    const { writeFileSync } = await import('node:fs')
    for (const [role, agent] of Object.entries(team)) {
      const tools = [
        'submit',
        ...(role === 'ops' ? ['deliver', 'read'] : role === 'logistics' ? ['start'] : []),
      ]
      for (const method of tools) {
        const name = '演练 / ' + role + ' / ' + method
        const selectors = { agentId: agent.id, toolName: 'zhimai.plugin-org:zhimai_flow_' + method }
        const old = (Array.isArray(policies) ? policies : policies.policies).find((p) => p.name === name)
        const policy = old ?? (await request(route + '/policies', { name, policyType: 'allow', selectors }))
        assert.equal(policy.selectors.agentId, agent.id)
        assert.equal(policy.selectors.toolName, selectors.toolName)
        permissions.push(policy.id)
      }
    }
    writeFileSync(granted, JSON.stringify(permissions), { mode: 0o600 })
  }
  const result = await data('governance')
  console.log('role bindings', result.identities.length, 'board grants', result.memberRoles.length)
  return { prefix: company.issuePrefix, team, roleSource: pilot ? 'pilot' : 'catalog', connectionId: access.id }
}

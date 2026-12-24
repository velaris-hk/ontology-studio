// Run only against a dedicated, single-owner local Foundry install.
import fs from 'node:fs'
import { foundry } from '../integrations/engines/foundry.ts'

process.umask(0o077)
const token = fs.readFileSync('.local/foundry19.key', 'utf8').trim()
const config = '.local/engines.json'
const request = async (path, data, method) => {
  const res = await fetch('http://127.0.0.1:39894/v1/' + path, {
    method: method || (data ? 'POST' : 'GET'),
    redirect: 'error',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw Error('Local Helix request failed (' + res.status + '): ' + path.split('/').pop())
  return res.json()
}
const w = (await request('workspaces')).workspaces.find((t) => t.slug === 'my-workspace')
if (!w) throw Error('Open the local site first and initialize My workspace')
const name = 'Velaris Haohu',
  slug = 'velaris-haohu'
const find = async (kind, params) =>
  (await request(kind + '?' + new URLSearchParams(params)))[kind].find((t) => t.slug === slug)
const root = 'workspaces/' + w.id + '/foundry/'
if (!fs.existsSync(config)) {
  let project = await find('projects', { workspaceId: w.id })
  if (!project) {
    await request('projects', { workspaceId: w.id, slug, displayName: name })
    project = await find('projects', { workspaceId: w.id })
  }
  let tenant = await find('tenants', { projectId: project.id })
  if (!tenant) {
    await request('tenants', { projectId: project.id, slug, name })
    tenant = await find('tenants', { projectId: project.id })
  }
  if (!(await request(root + 'ontologies')).ontologies.some((t) => t.tenantId === tenant.id && t.name === name))
    await request(root + 'ontologies', { name, tenantId: tenant.id, clientToken: 'velaris-ontology-haohu-19' })
}
const h = await foundry(token)()
const binding = { workspace: h.workspaceId, ontology: h.ontologyId, space: 'haohu' }
if (fs.existsSync(config)) {
  const saved = JSON.parse(fs.readFileSync(config, 'utf8'))
  if (Object.keys(binding).some((k) => saved[k] !== binding[k])) throw Error('Workspace binding has changed')
} else fs.writeFileSync(config, JSON.stringify(binding), { flag: 'wx' })
if (process.argv.includes('--gemini')) {
  const info = await h.ai()
  if (!info.model && !info.checking) {
    const apiKey = fs.readFileSync('.local/api97-gemini.key', 'utf8').trim()
    if (!apiKey) throw Error('Missing Gemini credential')
    const models = Object.fromEntries(
      ['draft', 'ask', 'extract', 'verify'].map((role) => [role, { name: 'gemini-4-hydrogen', free: {} }]),
    )
    await request(
      root + 'ai',
      {
        provider: {
          openaiCompatible: {
            baseUrl: 'http://velaris-budget19:8080/v1',
            api: 'FOUNDRY_AI_COMPAT_API_CHAT_COMPLETIONS',
            maxCallsInFlight: 2,
          },
        },
        models,
        apiKey,
      },
      'PUT',
    )
  }
}
const provider = await h.ai()
console.log(
  'Studio linked to the Haohu exercise.',
  provider.checking ? 'Model checks running.' : provider.model || 'Configure Settings → AI models.',
)

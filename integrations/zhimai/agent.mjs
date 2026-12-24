// Process adapter. A spontaneous assignment without a Studio job has nothing to dispatch.
import { existsSync, readFileSync, unlinkSync, writeFileSync, renameSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
const [role, origin] = process.argv.slice(2)
const {
  PAPERCLIP_API_KEY: token,
  PAPERCLIP_RUN_ID: runId,
  PAPERCLIP_COMPANY_ID: companyId,
  PAPERCLIP_AGENT_ID: agentId,
} = process.env
assert(/^[0-9a-f-]{36}$/.test(runId))
const dir = '.local/jobs/' + runId
for (let n = 0; n < 80 && !existsSync(dir + '/accept'); n++) await sleep(50)
if (!existsSync(dir + '/accept')) process.exit(0)
const config = JSON.parse(readFileSync('.local/connection.json', 'utf8'))
const respond = (key, answer) => {
  const file = dir + '/' + key + '.json'
  writeFileSync(file + '.tmp', JSON.stringify(answer), { mode: 0o600 })
  renameSync(file + '.tmp', file)
}
if (
  !token ||
  !agentId ||
  !companyId ||
  companyId !== config.companyId ||
  agentId !== config.team[role].id ||
  config.origin !== origin ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)
) {
  respond('ready', { error: 'runtime-context', token: !!token, agent: !!agentId, company: !!companyId })
  process.exit(1)
}
respond('ready', { role, runId, agentId })
let touched = Date.now()
for (let seq = 1; seq <= 40; seq++) {
  const file = dir + '/' + seq + '.request'
  while (!existsSync(file)) {
    if (existsSync(dir + '/stop') || Date.now() - touched > 70000) process.exit(0)
    await sleep(45)
  }
  const { method, parameters } = JSON.parse(readFileSync(file, 'utf8'))
  if (method === 'rule' || method === 'ticket') {
    unlinkSync(file)
    const { token: grant, origin: studio, ...context } = parameters
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(studio))
    assert(context.agentId === agentId && context.heartbeat === runId && context.role === role)
    const [path, scheme] = method === 'ticket' ? ['/v1/tickets/act', 'Ticket'] : ['/v1/rules/evaluate', 'Rule']
    const reply = await fetch(studio + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: scheme + ' ' + grant,
      },
      body: JSON.stringify(context),
      redirect: 'error',
      signal: AbortSignal.timeout(26000),
    })
    const result = await reply.json()
    respond(String(seq), { status: reply.status, result })
    touched = Date.now()
    continue
  }
  assert(['start', 'submit', 'deliver', 'read'].includes(method))
  unlinkSync(file)
  const r = await fetch(origin + '/api/plugins/tools/execute', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({
      tool: 'zhimai.plugin-org:zhimai_flow_' + method,
      parameters,
      runContext: { companyId, agentId, runId },
    }),
    signal: AbortSignal.timeout(40000),
    redirect: 'error',
  })
  const result = await r.json()
  respond(String(seq), { status: r.status, result })
  touched = Date.now()
}

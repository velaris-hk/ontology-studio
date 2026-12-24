import type { TicketGrant } from '../../src/ticket-gateway.ts'
import type { Grant } from '../../src/rule-gateway.ts'
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import { request, detail, type Connection } from './client.ts'
export type Entry = 'board' | 'agent' | 'native'
const permit = z.object({
  identities: z.array(z.object({ roleKey: z.string(), agentId: z.string().nullish(), status: z.string() })),
  memberRoles: z.array(z.object({ userId: z.string(), roleKey: z.string(), status: z.string().optional() })),
})
export async function roster(c: Connection) {
  const raw = await request(c, 'plugins/zhimai.plugin-org/data/governance', {})
  const permissions = permit.parse(raw.data)
  return Object.entries(c.team).map(([role, { id, title }]) => {
    const bindings = permissions.identities.filter((i) => i.agentId === id && i.status === 'active')
    const agent = bindings.length === 1 && bindings[0].roleKey === role
    const board = permissions.memberRoles.some(
      (m) => m.userId === 'local-board' && m.roleKey === role && (!m.status || m.status === 'active'),
    )
    return { role, id, title, agent, board }
  })
}
export async function allow(c: Connection, entry: Entry, role: string) {
  const member = (await roster(c)).find((m) => m.role === role)
  ensure(member && (entry === 'agent' ? member.agent : member.board), role + ' 岗位未授权或绑定已停用', 403)
  return member
}
async function receive(file: string, timeout: number) {
  const before = Date.now()
  while (!existsSync(file)) {
    if (Date.now() - before > timeout) throw Error('等待岗位进程超时')
    await wait(55)
  }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  unlinkSync(file)
  return data
}
type Session = { agentId: string; runId: string; dir: string; seq: number }
export function sessions(c: Connection) {
  const pool = new Map<string, Session>()
  async function start(role: string) {
    const agentId = (await allow(c, 'agent', role)).id
    const r = await fetch(c.origin + '/api/agents/' + agentId + '/heartbeat/invoke', {
      method: 'POST',
      headers: { origin: c.origin, 'content-type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: randomUUID() }),
      redirect: 'error',
      signal: AbortSignal.timeout(55000),
    })
    const raw = await r.json()
    if (!r.ok || !raw.id) {
      console.warn('heartbeat', r.status, raw.status, raw.error)
      throw Error('岗位启动失败')
    }
    const runId = z.uuid().parse(raw.id)
    ensure(raw.agentId === agentId && raw.companyId === c.companyId, '智脉岗位上下文不匹配', 403)
    const dir = '.local/jobs/' + runId
    mkdirSync('.local/jobs', { recursive: true, mode: 0o700 })
    mkdirSync(dir, { mode: 0o700 })
    const s = { runId, agentId, dir, seq: 0 }
    pool.set(role, s)
    writeFileSync(dir + '/accept', '1', { mode: 0o600 })
    const ready = await receive(dir + '/ready.json', 65000)
    if (ready.error) console.warn('未获得预期的运行上下文', ready)
    ensure(ready.runId === runId && ready.agentId === agentId && ready.role === role, '岗位进程身份不一致', 403)
    return s
  }
  async function invoke(role: string, action: string, params: Record<string, unknown>) {
    const s = pool.get(role) ?? (await start(role))
    await allow(c, 'agent', role)
    const method = action === 'detail' ? 'read' : ['start', 'deliver'].includes(action) ? action : 'submit'
    const parameters = method === 'submit' ? { ...params, action } : params
    const file = s.dir + '/' + ++s.seq
    writeFileSync(file + '.tmp', JSON.stringify({ method, parameters }), { mode: 0o600 })
    renameSync(file + '.tmp', file + '.request')
    const { result: envelope, status } = await receive(file + '.json', 48000)
    const result = envelope.result ?? envelope
    if (status !== 200 || result.error || result.isError) {
      console.warn(
        'tool rejected',
        role,
        action,
        status,
        String(result.reasonCode ?? result.error ?? '').slice(0, 160),
      )
      ensure(false, '智脉岗位工具拒绝了 ' + role + ' / ' + action, 403)
    }
    const json =
      result.structuredContent ?? result.data ?? result.content?.[0]?.text ?? result.content ?? result
    const v = detail.safeParse(typeof json === 'string' ? JSON.parse(json) : json)
    if (!v.success) {
      console.warn('tool format', Object.keys(result), v.error.issues.slice(0, 2))
      throw Error('工具响应格式不符')
    }
    ensure(
      v.data.case.companyId === c.companyId &&
        v.data.case.definitionVersion === c.version &&
        (!params.caseId || params.caseId === v.data.case.id),
      '工具案件不匹配',
    )
    return v.data
  }
  return {
    invoke,
    async invokeStudio(role: string, parameters: Grant | TicketGrant) {
      const s = pool.get(role)
      ensure(
        s && s.runId === parameters.heartbeat && s.agentId === parameters.agentId,
        '调用缺少岗位上下文',
        403,
      )
      const file = s.dir + '/' + ++s.seq
      writeFileSync(
        file + '.tmp',
        JSON.stringify({ method: 'ticket' in parameters ? 'ticket' : 'rule', parameters }),
        { mode: 0o600 },
      )
      renameSync(file + '.tmp', file + '.request')
      const { result, status } = await receive(file + '.json', 32000)
      ensure(status === 200 && result.id, result.error ?? '岗位调用失败', status || 403)
      return z.uuid().parse(result.id)
    },
    begin: async (role: string) => {
      if (!pool.has(role)) await start(role)
    },
    ids: (role: string) => pool.get(role),
    close: () => {
      for (const s of pool.values()) writeFileSync(s.dir + '/stop', '1')
    },
  }
}

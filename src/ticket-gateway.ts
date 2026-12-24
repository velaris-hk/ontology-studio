import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Connection } from '../integrations/zhimai/client.ts'
import { allow, sessions } from '../integrations/zhimai/runtime.ts'
import { ensure } from './shared.ts'
import type { Move } from './notice-schema.ts'
import type { DispatchRole } from '../examples/dispatch.ts'

type Context = {
  ticket: string
  revision: number
  action: Move['action']
  agentId: string
  role: DispatchRole
  heartbeat: string
}
export type TicketGrant = Context & { token: string; origin: string }
const pending = new Map<string, { expires: number; context: Context; apply: () => Promise<{ id: string }> }>()

// Only the existing role process can redeem the one-use grant. The server retains the note and transfer target.
export async function consumeTicket(auth: string | undefined, body: unknown) {
  const token = auth?.match(/^Ticket ([a-f0-9-]{36})$/)?.[1]
  const item = token && pending.get(token)
  ensure(item && item.expires > Date.now(), '工单调用未授权或已过期', 403)
  pending.delete(token!)
  ensure(isDeepStrictEqual(body, item.context), '岗位进程与工单不匹配', 403)
  return item.apply()
}

export async function viaAgent(
  c: Connection,
  role: DispatchRole,
  x: Move,
  apply: (actor: string, heartbeat: string) => Promise<{ id: string }>,
) {
  const team = sessions(c),
    token = randomUUID()
  try {
    await team.begin(role)
    const session = team.ids(role)!
    const context: Context = {
      ticket: x.ticket,
      revision: x.revision,
      action: x.action,
      role,
      agentId: session.agentId,
      heartbeat: session.runId,
    }
    pending.set(token, {
      context,
      expires: Date.now() + 25000,
      apply: async () => {
        const member = await allow(c, 'agent', role)
        ensure(member.id === context.agentId, '岗位绑定已变化', 403)
        return apply(member.id, context.heartbeat)
      },
    })
    const origin = 'http://127.0.0.1:' + Number(process.env.PORT ?? 39850)
    const id = await team.invokeStudio(role, { ...context, token, origin })
    ensure(id === x.ticket, '工单回执不一致')
    return { id, heartbeat: context.heartbeat }
  } finally {
    pending.delete(token)
    team.close()
  }
}

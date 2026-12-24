import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ensure } from './shared.ts'
import type { evaluate } from './rulebook.ts'

export type Outcome = ReturnType<typeof evaluate> & { effect?: string }
type Answer = { id: string; verdict: Outcome }
const claims = z.strictObject({
  caseId: z.uuid(),
  step: z.string(),
  role: z.string(),
  agentId: z.string(),
  heartbeat: z.uuid().nullable(),
  ruleKey: z.string().optional(),
  attempt: z.number().int().nonnegative().optional(),
})
type Claim = z.infer<typeof claims>
export type Grant = Claim & { token: string; origin: string }
const pending = new Map<string, { expires: number; claim: Claim; call: () => Promise<Answer> }>()

// Only a running connector can issue a one-use call. Neither the operator nor the Agent supplies facts or code.
export async function consume(auth: string | undefined, body: unknown) {
  const token = auth?.match(/^Rule ([0-9a-f-]{36})$/)?.[1]
  const item = token && pending.get(token)
  ensure(token && item && item.expires > Date.now(), '规则调用未授权或已过期', 403)
  pending.delete(token)
  const x = claims.parse(body)
  ensure(
    Object.keys(item.claim).every((k) => x[k as keyof Claim] === item.claim[k as keyof Claim]),
    '案件、步骤或岗位进程不匹配',
    403,
  )
  const result = await item.call()
  return { id: result.id, outcome: result.verdict.outcome }
}
export async function invokeRule(
  claim: Claim,
  compute: () => Promise<Answer>,
  viaAgent?: (g: Grant) => Promise<string>,
) {
  const token = randomUUID()
  const origin = 'http://127.0.0.1:' + Number(process.env.PORT ?? 39850)
  let answer: Answer | undefined
  pending.set(token, {
    claim,
    expires: Date.now() + 25000,
    call: async () => {
      const result = await compute()
      answer = result
      return result
    },
  })
  try {
    let id: string
    if (viaAgent) id = await viaAgent({ ...claim, origin, token })
    else {
      const r = await fetch(origin + '/v1/rules/evaluate', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(26000),
        headers: { 'Content-Type': 'application/json', authorization: 'Rule ' + token },
        body: JSON.stringify(claim),
      })
      const data = await r.json()
      ensure(r.ok, data.error ?? '本体规则服务拒绝调用', r.status)
      id = data.id
    }
    ensure(answer && answer.id === id, '规则回执与本次请求不一致')
    return answer.verdict
  } finally {
    pending.delete(token)
  }
}

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { DB } from './db.ts'
import { ensure } from './shared.ts'

export const serviceRules = z.strictObject({
  slots: z.int().min(1).max(32),
  queue: z.int().min(1).max(500),
  waitSeconds: z.int().min(1).max(3600),
  durationSeconds: z.int().min(1).max(7200),
  success: z.number().min(80).max(100).multipleOf(0.01),
  tokenMicros: z.int().min(0).max(100000),
  callMicros: z.int().min(0).max(100000000),
  dailyYuan: z.int().min(0).max(10000000),
})
export type ServiceRules = z.infer<typeof serviceRules>
export const defaults: ServiceRules = {
  slots: 2,
  queue: 40,
  waitSeconds: 60,
  durationSeconds: 180,
  success: 99,
  tokenMicros: 0,
  callMicros: 0,
  dailyYuan: 0,
}
export type Rate = { revision: number; rules: ServiceRules }
export async function rate(db: DB, s: string, issuer: string): Promise<Rate> {
  const [row] = await db<
    Rate[]
  >`select revision,rules from runtime_policies where space=${s} and issuer=${issuer} and state='approved' order by revision desc limit 1`
  return row ?? { revision: 0, rules: defaults }
}
export async function queueRoom(tx: DB, s: string, issuer: string) {
  // Callers hold the workspace lock across the check and enqueue.
  const { rules } = await rate(tx, s, issuer)
  const [r] =
    await tx`select count(*)::int n from flow_tasks where space=${s} and issuer=${issuer} and state='queued'`
  ensure(r.n < rules.queue, '企业排队名额已满，请稍后再试', 429)
  await tx`insert into runtime_lanes(space,issuer) values(${s},${issuer}) on conflict do nothing`
}

type Context = Rate & { db: DB; space: string; issuer: string; trace: string; id: string }
const context = new AsyncLocalStorage<Context>()
type Kind = 'request' | 'model' | 'step' | 'module' | 'inspection'
type Details = { tokens?: number; evidence?: string; failed?: boolean }
export async function startTrace<T>(
  db: DB,
  space: string,
  issuer: string,
  kind: 'request' | 'inspection',
  label: string,
  work: () => Promise<T>,
  trace: string = randomUUID(),
) {
  const policy = await rate(db, space, issuer)
  return record({ db, space, issuer, trace, id: '', ...policy }, kind, label, work)
}
export function inAttempt<T>(
  db: DB,
  j: { space: string; issuer: string; trace_id: string; attempt_id: string; pricing: Rate },
  work: () => Promise<T>,
) {
  return context.run(
    { db, space: j.space, issuer: j.issuer, trace: j.trace_id, id: j.attempt_id, ...j.pricing },
    work,
  )
}
export async function span<T>(kind: Kind, label: string, work: (details: Details) => Promise<T>) {
  const ctx = context.getStore()
  return ctx ? record(ctx, kind, label, work) : work({})
}
// Never record request bodies, URLs, remote errors, model responses or user-provided labels.
async function record<T>(ctx: Context, kind: Kind, label: string, work: (details: Details) => Promise<T>) {
  const { db, space, issuer, trace, revision, rules } = ctx,
    id = randomUUID()
  await db`insert into runtime_spans(space,issuer,trace_id,id,parent,kind,label,state,revision)
 values(${space},${issuer},${trace},${id},${ctx.id || null},${kind},${label.slice(0, 96)},'running',${revision})`
  const d: Details = {}
  let ok = false
  try {
    const result = await context.run({ ...ctx, id }, () => work(d))
    ok =
      !d.failed &&
      !(
        result &&
        typeof result === 'object' &&
        (('state' in result && ['failed', 'error', 'blocked'].includes(String(result.state))) ||
          ('error' in result && !!result.error))
      )
    return result
  } finally {
    const count =
      d.tokens && Number.isSafeInteger(d.tokens) && d.tokens > 0 && d.tokens <= 100000000 ? d.tokens : null
    const cost =
      kind === 'model' && count && rules.tokenMicros
        ? count * rules.tokenMicros
        : kind === 'module' && rules.callMicros
          ? rules.callMicros
          : null
    await db`update runtime_spans set state=${ok ? 'ok' : 'failed'},ms=greatest(0,extract(epoch from clock_timestamp()-started)*1000)::int,
   tokens=${count},micros=${cost},evidence=${d.evidence ?? null}
   where space=${space} and issuer=${issuer} and id=${id} and state='running'`.catch(() =>
      console.error('runtime span still open', id),
    )
  }
}

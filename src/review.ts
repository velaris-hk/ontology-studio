import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { call, type Connection } from '../integrations/zhimai/client.ts'
import { allow } from '../integrations/zhimai/runtime.ts'
import { mapping } from '../integrations/zhimai/pilot.ts'
import { audit, type Pool } from './db.ts'
import { ensure, type Actor, type Facts } from './shared.ts'
import { uuid } from './catalog.ts'
import { boundValues, renew, type Proof } from './bindings.ts'

export const resumeSchema = z.strictObject({
  id: uuid,
  rev: z.number().int().positive(),
  caseId: uuid,
  action: z.enum(['confirm', 'sync', 'stop']),
  reason: z.string().trim().min(5).max(160),
})
type Resume = z.infer<typeof resumeSchema>
export type Prior = { proof: Proof; actor: Actor; role: string }
export async function resumeRun(
  db: Pool,
  c: Connection,
  s: string,
  a: Actor,
  x: Resume,
  proofs: Prior[],
  recheck: () => Promise<void>,
) {
  const [r] =
    await db`select * from runs where id=${x.id} and space=${s} and state='running' and external_rev=${x.rev} and case_id=${x.caseId}`
  ensure(r && r.pending && r.company === c.companyId && r.version === c.version, '裁定对象已变化')
  const p = r.pending
  await allow(c, 'native', p.role)
  const previous: Record<string, Facts> = {}
  const rows =
    await db`select t.ordinal,t.step,t.role,t.action,t.binding_id,b.snapshot,b.purpose,b.consumer,b.actor,
      jsonb_object_agg(f.property,f.val) as vals
    from run_steps t join bindings b on b.space=t.space and b.id=t.binding_id
    join bound_evidence be on be.space=b.space and be.binding_id=b.id
    join evidence e on e.space=b.space and e.id=be.evidence_id
    join facts f on f.space=b.space and f.id=e.fact_id
    where t.space=${s} and t.run_id=${x.id} group by t.ordinal,t.step,t.role,t.action,t.binding_id,b.snapshot,b.purpose,b.consumer,b.actor order by t.ordinal`
  ensure(
    rows.length &&
      rows.at(-1)?.action === 'awaiting' &&
      rows.at(-1)?.step === p.code &&
      rows.at(-1)?.ordinal === rows.length,
    '案件凭据不完整',
  )
  for (const t of rows) {
    ensure(t.consumer === r.case_id, '凭据不属于当前案件')
    if (t.action === 'rule_need') continue
    const [kind, , keys] = mapping[t.step]
    if (r.attempt && x.action !== 'stop') {
      const actor: Actor = { id: t.actor, role: 'service', space: s }
      const fresh = await db.begin((tx) => renew(tx, s, actor, t.binding_id, t.consumer, t.purpose))
      const proof = {
        bindingId: fresh.bindingId,
        snapshotId: fresh.snapshotId,
        purpose: t.purpose,
        consumerRef: t.consumer,
      }
      const values = await db.begin((tx) => boundValues(tx, s, actor, proof))
      previous[t.step] = Object.fromEntries(
        Object.entries(keys).map(([key, name]) => [name, values[kind + '.' + key]]),
      )
      proofs.push({ actor, role: t.role, proof })
      continue
    }
    previous[t.step] = Object.fromEntries(Object.entries(keys).map(([key, name]) => [name, t.vals[key]]))
    proofs.push({
      role: t.role,
      actor: { id: t.actor, role: 'service', space: s },
      proof: { bindingId: t.binding_id, snapshotId: t.snapshot, purpose: t.purpose, consumerRef: t.consumer },
    })
  }
  const current = await call(c, 'detail', { caseId: x.caseId })
  const stopping = x.action === 'stop'
  if (!stopping) await recheck()
  let next = current
  if (x.action === 'sync') {
    const last = current.steps.filter((t) => t.kind === 'confirmed').at(-1)
    ensure(
      current.case.rev > x.rev &&
        last?.stepCode === p.code &&
        last?.sanitizedSummary === p.code + ' 人工核验：' + p.decision,
      '未找到一致的智脉人工裁定，请在原生案卷核对',
    )
    const branch =
      p.code === 'O02'
        ? ({ 仅退款: 'O08', 退货退款: 'O03', 转人工: null } as Record<string, string | null>)[p.decision]
        : c.steps[c.steps.findIndex((i) => i.code === p.code) + 1]?.code
    ensure((current.currentStep?.code ?? null) === branch, '原生案件已越过待核验步骤，请人工核对')
  } else {
    ensure(
      current.case.rev === x.rev && current.case.state === 'review' && current.currentStep?.code === p.code,
      '智脉案卷已变化，请核对原生记录',
    )
    next = await call(c, stopping ? 'stop' : 'confirm', {
      caseId: x.caseId,
      expectedRev: x.rev,
      idempotencyKey: randomUUID(),
      ...(stopping ? {} : { decision: p.decision, proof: x.reason }),
    })
  }
  await db.begin(async (tx) => {
    await tx`update runs set pending=null,external_rev=${next.case.rev},current_step=${next.currentStep?.code ?? null},
      state=${stopping ? 'stopped' : 'running'},changed_at=now() where space=${s} and id=${r.id}`
    await tx`update run_steps set action=${stopping ? 'stop' : 'confirm'},decision=${stopping ? '停止' : p.decision},actor_ref='local-board',
      heartbeat_id=null,grant_checked_at=now(),remote_rev=${next.case.rev},next_step=${next.currentStep?.code ?? null},state=${next.case.state},recorded_at=clock_timestamp()
      where space=${s} and run_id=${r.id} and ordinal=${rows.length}`
    await audit(tx, s, a.id, stopping ? '停止办理' : '人工核验', r.scenario, {
      id: r.id,
      step: p.code,
      via: x.action,
      reason: x.reason,
    })
  })
  return { previous, next, ordinal: rows.length, stopping }
}

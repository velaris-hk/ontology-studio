import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { z } from 'zod'
import type { Connection } from '../integrations/zhimai/client.ts'
import type { DB } from './db.ts'
import { uuid } from './catalog.ts'
import { ensure } from './shared.ts'
export const context = z.strictObject({
  id: uuid,
  caseId: uuid,
  rev: z.number().int().positive(),
  attempt: z.number().int().nonnegative(),
})

type Context = z.infer<typeof context>

export async function target(db: DB, s: string, c: Connection, x: Context) {
  const [r] =
    await db`select * from runs where space=${s} and id=${x.id} and case_id=${x.caseId} and company=${c.companyId}
    and version=${c.version} and state='need' and current_step=coalesce(recovery->>'node','O09') and resumable and external_rev=${x.rev} and attempt=${x.attempt}`
  ensure(
    r && s === pilotSpace && r.source_mode === 'synthetic' && ['agent', 'native'].includes(r.entry),
    '案件已处理或不在可补证节点',
  )
  return r
}
export async function original(db: DB, s: string, id: string, node: string) {
  const [o] = await db`select t.binding_id, obj.code, jsonb_object_agg(f.property,f.val) as vals
    from run_steps t join bound_evidence be on be.space=t.space and be.binding_id=t.binding_id
    join evidence e on e.space=be.space and e.id=be.evidence_id join facts f on f.space=e.space and f.id=e.fact_id join objects obj on obj.space=f.space and obj.id=f.object_id
    where t.space=${s} and t.run_id=${id} and t.step=${node} and t.action='rule_need' group by t.binding_id,t.ordinal,obj.code order by t.ordinal limit 1`
  ensure(o, '缺少原案取证')
  return o
}

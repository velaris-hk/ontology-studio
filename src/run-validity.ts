import type { DB } from './db.ts'

// Shared by run display and enterprise knowledge. The outer query aliases runs as r.
export const invalidRun = (db: DB) => db`exists(
    select 1 from (select space,run_id,binding_id from run_steps union all select space,run_id,binding_id from rule_calls) t join bindings b on b.space=t.space and b.id=t.binding_id
    join bound_evidence be on be.space=b.space and be.binding_id=b.id
    join evidence e on e.space=b.space and e.id=be.evidence_id
    join sources u on u.space=b.space and u.id=e.source_id
    join facts f on f.space=b.space and f.id=e.fact_id
    where t.space=r.space and t.run_id=r.id and (f.superseded_by is not null or u.state<>'published'
       or u.policy_rev<>be.policy_rev or u.valid_until<=now())
  )`

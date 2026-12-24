import { boundValues } from './bindings.ts'
import { audit, type DB } from './db.ts'
import { lock } from './catalog.ts'
import { evaluate, type Spec } from './rulebook.ts'
import type { Prior } from './review.ts'
import { ensure, type Model, type Facts } from './shared.ts'
import { returns } from '../examples/return-rules.ts'
import { targetNames } from '../examples/recovery.ts'

// Reconcile only successful submissions. A provisional amount from a held step is never a dependency.
export async function recompute(
  tx: DB,
  x: {
    space: string
    id: string
    rev: number
    model: Model
    attempt: number
    proofs: Prior[]
    program: Spec[]
  },
) {
  const { space: s, id, rev, attempt } = x
  await lock(tx, s)
  const calls = await tx`select c.*,u.action from rule_calls c left join run_steps u
 on u.space=c.space and u.run_id=c.run_id and u.attempt=c.attempt and u.binding_id=c.binding_id and u.step=c.step
 where c.space=${s} and c.run_id=${id} and c.rule_rev=${rev} and c.rule_key=c.step and c.step in ('R02','R10','R12') order by c.attempt`
  const current = (code: string) =>
    calls.find((t) => t.step === code && t.action === (code === 'R02' ? 'draft' : 'supply'))
  const gross = current('R10')?.result,
    contribution = current('R12')?.result
  ensure(
    Number.isSafeInteger(gross) && Number.isSafeInteger(contribution) && current('R12')?.attempt === attempt,
    '缺少已核验的毛利或经营贡献',
  )
  const policies =
    await tx`select distinct p.node,p.id,p.plan from run_steps t join bindings b on b.space=t.space and b.id=t.binding_id
 join receipt_supplements p on p.space=t.space and p.id=b.supplement_id and p.run_id=t.run_id and p.node=t.step
 where t.space=${s} and t.run_id=${id} and t.action in ('supply','confirm') and p.state='approved' and p.plan is not null`
  if (policies.length) {
    const facts: Facts = { 'Result.gross': gross }
    for (const p of x.proofs) Object.assign(facts, await boundValues(tx, s, p.actor, p.proof))
    for (const step of Object.keys(targetNames)) {
      const triggers = policies.filter((p) => p.plan.targets.includes(step)).map((p) => p.id)
      if (!triggers.length) continue
      const source = current(step),
        slot = returns.find((t) => t.step === step),
        rule = x.program.find((t) => t.step === step)
      ensure(source && slot && rule, '缺少已执行的重算节点')
      const inputs = Object.fromEntries(Object.keys(slot.samples[0].values).map((k) => [k, facts[k]]))
      const result = evaluate(x.model, rule, slot, inputs)
      ensure(
        result.value === source.result && result.outcome === source.outcome,
        '重算与原案规则不符，停止签收',
      )
      if (step === 'R10') facts['Result.gross'] = result.value
      const previous = calls.find((t) => t.step === step && t.action === 'rule_need')
      await tx`insert into recalculations(space,run_id,rule_rev,attempt,step,source_call,triggers,result,previous)
    values(${s},${id},${rev},${attempt},${step},${source.id},${tx.json(triggers)},${tx.json(result.value)},${previous ? tx.json(previous.result) : null})`
      await audit(tx, s, 'rule-engine', '补证下游重算', step, { id, rev, attempt, call: source.id })
    }
  }
  return { gross, contribution }
}

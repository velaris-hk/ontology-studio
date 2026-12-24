import { ready } from '../examples/recovery.ts'
import { mappedValues, matches, routedEffect, validateRoute } from './routing.ts'
import { boundValues } from './bindings.ts'
import type { Prior } from './review.ts'
import { returns } from '../examples/return-rules.ts'
import { ensure, type Model, type Facts } from './shared.ts'
import { activeRule, evaluate, type Spec } from './rulebook.ts'
import { audit, type Pool } from './db.ts'
import { lock } from './catalog.ts'
import { invokeRule, type Grant } from './rule-gateway.ts'

export const purpose = 'return.review'
type Call = {
  space: string
  runId: string
  caseId: string
  step: string
  ruleKey?: string
  attempt?: number
  role: string
  agentId: string
  heartbeat: string | null
  bindingId: string
  proofs: Prior[]
  model: Model
  modelRev: number
  ruleRev: number
  verifyRoles: () => Promise<void>
  agent?: (g: Grant) => Promise<string>
}

export async function applyRules(db: Pool, x: Call) {
  const { step, role, space, caseId, agentId, heartbeat, bindingId, runId } = x
  const slot = returns.find((t) => t.step === step)
  const ruleKey = x.ruleKey ?? step,
    attempt = x.attempt ?? 0
  const custom = step !== ruleKey
  ensure(slot || custom, '流程没有对应的规则配置')
  return invokeRule(
    { caseId, step, role, agentId, heartbeat, ruleKey, attempt },
    async () => {
      await x.verifyRoles()
      return db.begin(async (tx) => {
        const current = await lock(tx, space)
        ensure(current.model_rev === x.modelRev, '本体版本已变化')
        const live = await activeRule(tx, space, x.modelRev, attempt ? x.ruleRev : undefined)
        ensure(live.rev === x.ruleRev, '案件绑定的规则与生效版本不一致')
        const [row] =
          await tx`select r.entry,r.version,r.recovery from runs r join bindings b on b.space=r.space and b.consumer=r.case_id::text
        where r.space=${space} and r.id=${runId} and r.case_id=${caseId} and r.rule_rev=${x.ruleRev} and r.current_step=${step}
        and r.attempt=${attempt} and r.state='running' and b.id=${bindingId} and b.valid_until>clock_timestamp() and b.rev=${x.modelRev}`
        ensure(row && (row.entry === 'agent') === !!heartbeat, '案件步骤、授权或版本不匹配', 403)
        const rule = (live.program as Spec[]).find((t) => t.step === ruleKey)
        ensure(rule, '没有已发布的步骤规则')
        const route = rule.binding
        if (custom) {
          ensure(
            route && matches(route, row.entry, step) && route.role === role && route.flow === row.version,
            '规则未绑定当前流程、入口或岗位',
            403,
          )
          validateRoute(x.model, rule)
        } else ensure(!route, '内置规则不可重绑')
        const sources = route
          ? [...Object.values(route.map), ...(route.recovery?.fields ?? [])]
          : Object.keys(slot!.samples[0].values)
        const values: Facts = {}
        const latest = x.proofs.at(-1)
        ensure(
          latest?.proof.bindingId === bindingId &&
            latest.role === role &&
            latest.actor.id === 'zhimai/' + row.entry + '/' + role + '/' + agentId,
          '取证人与执行岗位不一致',
          403,
        )
        // Re-read every input inside this transaction. Revoked or replaced evidence must never authorize a call.
        for (const { actor, proof } of x.proofs) {
          ensure(proof.consumerRef === caseId && proof.purpose === purpose, '凭据不属于本次办理', 403)
          const fields = await boundValues(tx, space, actor, proof)
          for (const k of sources) {
            if (Object.hasOwn(fields, k)) values[k] = fields[k]
          }
        }
        if (sources.includes('Result.gross')) {
          const [gross] =
            await tx`select t.result from rule_calls t join run_steps u on u.space=t.space and u.run_id=t.run_id and u.step=t.step and u.attempt=t.attempt and u.binding_id=t.binding_id and u.action='supply'
             where t.space=${space} and t.run_id=${runId} and t.rule_rev=${x.ruleRev} and t.step='R10' and t.rule_key='R10' and t.attempt<=${attempt} and t.outcome='amount' order by t.attempt desc limit 1`
          ensure(gross && Number.isSafeInteger(gross.result), '缺少同一案件的毛利规则输出')
          values['Result.gross'] = gross.result
        }
        const result = evaluate(
          x.model,
          rule,
          route ? undefined : slot,
          route ? mappedValues(route, values) : values,
        )
        if (route?.recovery && !ready(route.recovery, values)) result.value = false
        const retry = attempt > 0 && (!route?.recovery || row.recovery?.node === step)
        const effect = route ? routedEffect(route, result.value === true, retry ? attempt : 0) : null
        const verdict = effect
          ? { ...result, effect, outcome: effect === 'need' ? 'need' : effect === 'block' ? 'block' : 'pass' }
          : result
        const [{ id }] =
          await tx`insert into rule_calls(space,run_id,rule_rev,step,actor_ref,role,heartbeat_id,binding_id,label,paths,result,outcome,rule_key,attempt,field_map,effect)
        values(${space},${runId},${live.rev},${step},${agentId},${role},${heartbeat},${bindingId},${rule.label},${tx.json(verdict.paths)},${tx.json(verdict.value)},${verdict.outcome},${ruleKey},${attempt},${route ? tx.json(route.map) : null},${effect}) returning id`
        await audit(tx, space, agentId, '执行规则', rule.label, {
          runId,
          rev: live.rev,
          step,
          entry: row.entry,
          outcome: verdict.outcome,
          ruleKey,
          attempt,
          effect: effect ?? verdict.outcome,
          call: id,
        })
        return { id: String(id), verdict }
      })
    },
    x.agent,
  )
}

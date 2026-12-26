import { originalPlan, requireDuty } from './org-access.ts'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { returns } from '../examples/return-rules.ts'
import { targetNames } from '../examples/recovery.ts'
import { mapping } from '../integrations/zhimai/pilot.ts'
import { call, reconcile, type Connection, type View } from '../integrations/zhimai/client.ts'
import { roster } from '../integrations/zhimai/runtime.ts'
import { audit, type Pool, type DB } from './db.ts'
import { lock, model } from './catalog.ts'
import { boundValues, renew } from './bindings.ts'
import { purpose } from './apply-rules.ts'
import { original } from './holds.ts'
import { configured } from './policy-engine.ts'
import { resolveSource } from './proof-config.ts'
import { fingerprint } from './recognition.ts'
import { activeRule, evaluate, type Spec } from './rulebook.ts'
import { matches, mappedValues, validateFlow } from './routing.ts'
import { ensure, Problem, type Facts, type Actor } from './shared.ts'
import { finishAlert } from './feed-events.ts'

export const reason = z
  .string()
  .trim()
  .min(5)
  .max(200)
  .regex(/^[^\p{C}]+$/u)
export const alertRef = z.strictObject({ alert: z.uuid(), rev: z.number().int().positive() })
const selection = alertRef.extend({
  batch: z.uuid(),
  reason,
  requestKey: z.uuid(),
  ids: z
    .array(z.uuid())
    .min(1)
    .max(25)
    .refine((ids) => new Set(ids).size === ids.length),
})
type Input = z.infer<typeof selection>
type Team = Awaited<ReturnType<typeof roster>>
type Evidence = { node: string; oldBatch: string; newBatch: string; digest: string }
type Computation = { step: string; before: number | boolean; after: number | boolean }
type Result = {
  id: string
  state: 'verified' | 'blocked'
  message: string
  targets: Computation[]
  sources: Evidence[]
  rule?: number
  remoteRev?: number
}
async function priorResult(tx: DB, s: string, actor: string, x: Input) {
  const [old] =
    await tx`select selection,results,author from proof_replays where space=${s} and id=${x.requestKey}`
  if (old) {
    ensure(old.author === actor && isDeepStrictEqual(old.selection, x), '请求编号已用于其他批次')
    return { id: x.requestKey, results: old.results, repeated: true }
  }
}

// Read back the original handoff, including the position grants. Never dispatch another refund or delivery.
async function replayOne(
  tx: DB,
  s: string,
  owner: string,
  id: string,
  feed: string,
  c: Connection,
  team: Team,
  remote?: View,
): Promise<Result> {
  const [r] =
    await tx`select * from runs where space=${s} and id=${id} and company=${c.companyId} and version=${c.version}
 and actor=${owner} and source_mode='synthetic' and entry in ('native','agent') for share`
  ensure(r, '原案组织、办理人或流程已变化')
  ensure(r.state === 'accepted', '原案尚未签收，请按原岗位完成补证与审核')
  ensure(
    remote &&
      remote.case.id === r.case_id &&
      remote.case.rev === r.external_rev &&
      remote.case.state === 'done' &&
      !remote.case.manualTransfer &&
      remote.case.delivery?.decision === 'accept',
    '智脉回执缺失或签收版本不符',
  )
  const m = await model(tx, s)
  const version = await activeRule(tx, s, m.rev, r.rule_rev)
  const program: Spec[] = version.program
  validateFlow(program, c)
  const docs =
    await tx`select p.id,p.plan,p.node,p.review_post,p.reviewer,p.author,p.materials,p.original_binding,
 v.filename,v.digest,v.content,v.lines,v.report,v.original_binding as original_id
 from receipt_supplements p join voucher_files v on v.space=p.space and v.run_id=p.run_id and v.id=p.file_id
 and v.node=p.node and v.author=p.author and v.case_rev=p.case_rev
 where p.space=${s} and p.run_id=${id} and p.state='approved'
 and exists(select 1 from run_steps t join bindings b on b.space=t.space and b.id=t.binding_id
 where t.space=p.space and t.run_id=p.run_id and t.step=p.node and b.supplement_id=p.id and t.action in ('confirm','supply'))
 order by p.attempt`
  const affected = docs.find((p) => p.plan?.policy?.source === feed)
  ensure(affected, '缺少已实际采用的凭证，请核对原案')
  const sources: Evidence[] = []
  for (const p of docs) {
    await requireDuty(tx, s, p.review_post, 'review', 'native', c.companyId)
    const linked = program.find((v) => matches(v.binding, r.entry, p.node) && v.binding?.recovery)
    ensure(
      linked &&
        isDeepStrictEqual(await originalPlan(tx, s, r, p.node, linked.binding?.recovery), p.plan) &&
        p.reviewer &&
        p.reviewer !== p.author &&
        p.author === owner &&
        p.review_post === p.plan.reviewer &&
        team.some((t) => t.role === p.review_post && t.board),
      '原审核岗位或发布方案不符',
    )
    const prior = await original(tx, s, id, p.node)
    ensure(
      prior.binding_id === p.original_binding &&
        prior.binding_id === p.original_id &&
        p.digest === fingerprint(p.content) &&
        p.digest === p.report.digest,
      '原案绑定或原件摘要不符',
    )
    const register = await resolveSource(tx, s, p.node, p.plan)
    ensure(!register.blocked, p.node + ' 来源不可用，须先恢复')
    const current = configured(
      { scenario: r.scenario, entry: r.entry, code: prior.code, vals: prior.vals, node: p.node, plan: p.plan },
      p.filename,
      p.content,
      p.lines,
      register,
    )
    ensure(
      current.verified &&
        isDeepStrictEqual(current.materials, p.materials) &&
        current.issuer === p.report.issuer,
      p.node + ' · ' + (current.checks.find((t) => !t.ok)?.note ?? '签发方或原件内容与审批记录不符'),
    )
    sources.push({
      node: p.node,
      oldBatch: p.report.batch?.id ?? '',
      newBatch: register.batch?.id ?? '',
      digest: p.digest,
    })
  }
  // Bindings expire. Reissue them only for the same consumer, evidence, role and policy revision.
  const steps = await tx`select distinct on(t.binding_id) t.step,t.role,t.binding_id,b.actor,b.supplement_id
 from run_steps t join bindings b on b.space=t.space and b.id=t.binding_id
 where t.space=${s} and t.run_id=${id} and t.action in ('supply','confirm','draft') order by t.binding_id,t.ordinal desc`
  const facts: Facts = {},
    state: Record<string, Facts> = {}
  for (const t of steps) {
    const role = team.find((q) => q.role === t.role)
    ensure(
      role &&
        (r.entry === 'agent' ? role.agent : role.board) &&
        t.actor ===
          'zhimai/' + r.entry + '/' + t.role + '/' + (r.entry === 'agent' ? role.id : 'local-board') &&
        c.steps.some((q) => q.code === t.step && q.role === t.role),
      '智脉岗位授权已变化',
    )
    if (t.supplement_id)
      ensure(
        docs.some((p) => p.id === t.supplement_id && p.node === t.step),
        '已采用的补证原件缺失',
      )
    const actor: Actor = { role: 'service', id: t.actor, space: s }
    const b = await renew(tx, s, actor, t.binding_id, r.case_id, purpose)
    const values = await boundValues(tx, s, actor, {
      bindingId: b.bindingId,
      snapshotId: b.snapshotId,
      consumerRef: r.case_id,
      purpose,
    })
    Object.assign(facts, values)
    const [kind, , fields] = mapping[t.step]
    state[t.step] = Object.fromEntries(Object.entries(fields).map(([k, v]) => [v, values[kind + '.' + k]]))
  }
  ensure(state.R10 && state.R12, '缺少财务交接材料')
  const receipt = reconcile(remote, state)
  ensure(
    receipt.R10 === r.summary?.R10 &&
      receipt.R12 === r.summary?.R12 &&
      receipt.gross === r.summary.gross &&
      receipt.contribution === r.summary.contribution,
    '原案与智脉交接凭据不一致',
  )
  facts['Result.gross'] = receipt.gross
  const route = program.find((t) => matches(t.binding, r.entry, affected.node) && t.binding?.recovery)
  ensure(
    route?.binding &&
      evaluate(m.definition, route, undefined, mappedValues(route.binding, facts)).value === true,
    '原规则复核未通过',
  )
  const calls =
    await tx`select d.step,d.result,d.outcome from rule_calls d join run_steps u on u.space=d.space and u.run_id=d.run_id
 and u.binding_id=d.binding_id and u.attempt=d.attempt and u.step=d.step
 where d.space=${s} and d.run_id=${id} and d.rule_rev=${r.rule_rev} and d.rule_key=d.step and
 ((d.step='R02' and u.action='draft') or (d.step in ('R10','R12') and u.action='supply'))`
  const targets: Computation[] = []
  for (const step of Object.keys(targetNames)) {
    if (!affected.plan.targets.includes(step)) continue
    const slot = returns.find((t) => t.step === step),
      rule = program.find((t) => t.step === step),
      before = calls.find((t) => t.step === step)
    ensure(slot && rule && before, '缺少已执行的下游规则')
    const inputs = Object.fromEntries(Object.keys(slot.samples[0].values).map((k) => [k, facts[k]]))
    const result = evaluate(m.definition, rule, slot, inputs)
    ensure(
      result.outcome === before.outcome &&
        result.value === before.result &&
        result.value === (step === 'R02' ? true : step === 'R10' ? receipt.gross : receipt.contribution),
      step + ' 重算与签收结果不符，需人工核对',
    )
    if (step === 'R10') facts['Result.gross'] = result.value
    targets.push({ step, before: before.result, after: result.value })
  }
  ensure(targets.length > 0 && targets.length === affected.plan.targets.length, '原方案没有可核对的重算范围')
  return {
    id,
    state: 'verified',
    message: '原件、岗位与智脉签收一致',
    sources,
    targets,
    rule: r.rule_rev,
    remoteRev: remote.case.rev,
  }
}

export async function replay(db: Pool, s: string, a: Actor, c: Connection, input: unknown) {
  // An authorized operator may replay an incident across submitters. Each receipt
  // still has to belong to its own original case author inside the transaction.
  ensure(a.role === 'owner' && !a.post, '仅管理员可以重验组织内的签收记录', 403)
  const x = selection.parse(input)
  const previous = await priorResult(db, s, a.id, x)
  if (previous) return previous
  const ids =
    await db`select r.id,r.case_id,r.state,r.actor from proof_impacts i join runs r on r.space=i.space and r.id=i.run_id
 join proof_alerts e on e.space=i.space and e.id=i.alert join proof_feeds f on f.space=e.space and f.id=e.feed
 where i.space=${s} and i.alert=${x.alert} and i.state<>'verified' and r.id in ${db(x.ids)}
 and r.company=${c.companyId} and r.version=${c.version} and r.source_mode='synthetic'
 and e.closed_at is null and e.recovered_at is not null and e.rev=${x.rev} and f.current_batch=${x.batch}`
  ensure(ids.length === x.ids.length, '影响范围、批次或处理状态已变化，请刷新')
  const authors = new Map(ids.map((r) => [r.id, String(r.actor)]))
  const views = new Map<string, View>()
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.allSettled(
      ids.slice(i, i + 4).map(async (r) => {
        if (r.case_id && r.state === 'accepted') views.set(r.id, await call(c, 'detail', { caseId: r.case_id }))
      }),
    )
  }
  const team = await roster(c)
  return db.begin(async (tx) => {
    await lock(tx, s)
    const old = await priorResult(tx, s, a.id, x)
    if (old) return old
    const [event] =
      await tx`select f.id from proof_feeds f join proof_alerts e on e.feed=f.id and e.space=f.space
 where e.space=${s} and e.id=${x.alert} and e.rev=${x.rev} and e.closed_at is null and e.recovered_at is not null
 and f.current_batch=${x.batch} and f.enabled and f.fault is null and f.claim is null
 and f.last_success+make_interval(mins=>(f.config->>'maxAge')::int)>clock_timestamp() for update of f,e`
    ensure(event, '告警已更新、同步未完成或来源不可用')
    const tasks =
      await tx`select run_id from proof_impacts where space=${s} and alert=${x.alert} and run_id in ${tx(x.ids)} and state<>'verified' for update`
    ensure(tasks.length === x.ids.length, '案件范围已变化')
    const results: Result[] = []
    for (const id of x.ids) {
      try {
        results.push(
          await tx.savepoint((inner) =>
            replayOne(inner, s, authors.get(id)!, id, event.id, c, team, views.get(id)),
          ),
        )
      } catch (err) {
        results.push({
          id,
          state: 'blocked',
          targets: [],
          sources: [],
          message: err instanceof Problem ? err.message : '凭据或计算异常，请核对后重试',
        })
      }
    }
    await tx`insert into proof_replays(space,id,alert,feed,batch,author,reason,selection,results)
 values(${s},${x.requestKey},${x.alert},${event.id},${x.batch},${a.id},${x.reason},${tx.json(x)},${tx.json(results)})`
    for (const r of results)
      await tx`update proof_impacts set state=${r.state},detail=${tx.json(r)},replay=${x.requestKey},changed_at=clock_timestamp()
 where space=${s} and alert=${x.alert} and run_id=${r.id}`
    await tx`update proof_alerts set rev=rev+1,last_at=clock_timestamp() where space=${s} and id=${x.alert}`
    await finishAlert(tx, s, x.alert)
    await audit(tx, s, a.id, '批量重验与重算', event.id, {
      alert: x.alert,
      batch: x.batch,
      replay: x.requestKey,
      total: results.length,
      verified: results.filter((t) => t.state === 'verified').length,
    })
    return { id: x.requestKey, results, repeated: false }
  })
}

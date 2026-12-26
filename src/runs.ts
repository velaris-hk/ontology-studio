import { mapping, pilotSpace } from '../integrations/zhimai/pilot.ts'
import type { Access } from './access.ts'
import { pinKnowledge } from './knowledge-runs.ts'
import { invalidRun } from './run-validity.ts'
import { runtimeGraph } from './foundry-runtime.ts'
import { applyReviewer, authority, versionAt } from './org-access.ts'
import { recompute } from './recompute.ts'
import { startTrace, span } from './runtime-metrics.ts'
import { z } from 'zod'
import { audit, type Pool, type DB } from './db.ts'
import { ensure, Problem, text, type Actor } from './shared.ts'
import { applyRules, purpose } from './apply-rules.ts'
import { claimSupplement, target, type Decision } from './supplements.ts'
import { validateFlow, matches } from './routing.ts'
import { activeRule, type Spec } from './rulebook.ts'
import { uuid, model, lock } from './catalog.ts'
import { check, boundValues, type resolve } from './bindings.ts'
import { findNative } from './native.ts'
import { roster, sessions, allow, type Entry } from '../integrations/zhimai/runtime.ts'
import { available, call, type Connection } from '../integrations/zhimai/client.ts'
import { resumeRun, resumeSchema, type Prior } from './review.ts'
import { execute } from '../integrations/zhimai/flow.ts'

export const service: Actor = { id: 'zhimai-local', role: 'service', space: pilotSpace }
function subject(c: Connection, entry: Entry, role: string): Actor {
  const key = entry === 'agent' ? c.team[role].id : 'local-board'
  return { ...service, id: 'zhimai/' + entry + '/' + role + '/' + key }
}
export async function authorize(db: DB, s: string, input: Record<string, unknown>, c?: Connection | null) {
  const [run] =
    await db`select r.entry,r.current_step,r.company,r.version,sc.object_ids from runs r join scenarios sc on sc.space=r.space and sc.code=r.scenario
    where r.space=${s} and r.case_id=${uuid.parse(input.consumerRef)} and r.state='running'`
  ensure(run && s === service.space && input.purpose === purpose, '没有有效的案件授权', 403)
  const step = c?.steps.find((x) => x.code === run.current_step)
  ensure(c && step && run.company === c.companyId && run.version === c.version, '案件版本或当前步骤不匹配', 403)
  const [kind, , keys] = mapping[step.code]
  await allow(c, run.entry, step.role)
  if (input.object) {
    const obj = z.object({ type: text, key: text, namespace: text }).parse(input.object)
    ensure(
      obj.type === kind &&
        Array.isArray(input.paths) &&
        input.paths.length > 0 &&
        input.paths.every((k) => Object.hasOwn(keys, k)),
      '该岗位当前无需这些字段',
      403,
    )
    const [o] =
      await db`select id from objects where space=${s} and kind=${obj.type} and code=${obj.key} and namespace=${obj.namespace}`
    ensure(o && run.object_ids[obj.type] === o.id, '对象不属于该案件', 403)
  }
  return subject(c, run.entry, step.role)
}
export async function listRuns(db: DB, s: string, pinnedCase?: string) {
  const runs =
    await db`select r.*,${invalidRun(db)} as invalid from runs r where r.space=${s} and (r.case_id=${pinnedCase ?? null}::uuid or r.resumable or r.state in ('running','waiting') or
    r.id in (select recent.id from runs recent where recent.space=${s} order by recent.created_at desc limit 60))
    order by (r.state in ('running','waiting')) desc,r.created_at desc`
  const steps = runs.length
    ? await db`select t.*,b.object_id,b.paths,b.rev from run_steps t left join bindings b
    on b.space=t.space and b.id=t.binding_id where t.space=${s} and t.run_id in ${db(runs.map((r) => r.id))} order by ordinal`
    : []
  const calls = runs.length
    ? await db`select t.*,v.model_rev from rule_calls t join rule_versions v on t.space=v.space and t.rule_rev=v.rev
  where t.space=${s} and t.run_id in ${db(runs.map((r) => r.id))} order by t.created_at`
    : []
  const proposals = runs.length
    ? await db`select id,run_id,attempt,case_rev,node,plan,review_post,materials,payment,refund,voucher,paid_back::float8 as paid_back,payment_status,evidence,author,created_at,state,reviewer,review_note,reviewed_at
    ,(select f.report from voucher_files f where f.space=receipt_supplements.space and f.id=receipt_supplements.file_id) as proof
    from receipt_supplements where space=${s} and run_id in ${db(runs.map((t) => t.id))} order by created_at`
    : []
  const issues = runs.length
    ? await db`select * from proof_issues where space=${s} and run_id in ${db(runs.map((r) => r.id))} order by created_at desc`
    : []
  const checks = runs.length
    ? await db`select * from recalculations where space=${s} and run_id in ${db(runs.map((r) => r.id))} order by step`
    : []
  const originals = runs.length
    ? await db`select t.run_id,t.step,jsonb_object_agg(f.property,f.val) as vals
    from run_steps t join bound_evidence be on t.space=be.space and t.binding_id=be.binding_id
    join evidence e on e.space=be.space and e.id=be.evidence_id join facts f on f.space=e.space and f.id=e.fact_id
    where t.space=${s} and t.run_id in ${db(runs.map((t) => t.id))} and t.action='rule_need' group by t.run_id,t.step`
    : []
  return runs.map((r) => ({
    proofIssues: r.invalid ? [] : issues.filter((t) => t.run_id === r.id),
    supplements: r.invalid ? [] : proposals.filter((t) => t.run_id === r.id),
    original: r.invalid ? null : (originals.find((t) => t.run_id === r.id && t.step === 'O09')?.vals ?? null),
    calls: r.invalid ? [] : calls.filter((t) => t.run_id === r.id),
    ...r,
    id: r.id as string,
    scenario: r.scenario as string,
    entry: r.entry as string,
    recovery:
      r.invalid || !r.recovery
        ? null
        : {
            ...r.recovery,
            original: originals.find((t) => t.run_id === r.id && t.step === r.recovery.node)?.vals ?? {},
          },
    recalculations: r.invalid ? [] : checks.filter((t) => t.run_id === r.id),
    invalid: Boolean(r.invalid),
    summary: r.invalid ? null : r.summary,
    steps: steps.filter((t) => t.run_id === r.id),
  }))
}
type API = (q: object) => Promise<Awaited<ReturnType<typeof resolve>>>
export async function processRun(
  db: Pool,
  s: string,
  a: Actor,
  input: unknown,
  c: Connection | null,
  api: API,
  approval?: unknown,
  vote?: Decision,
  user?: Access,
) {
  ensure(
    c && s === pilotSpace && (vote ? a.role === 'reviewer' && vote.accept && !approval : a.role === 'owner'),
    '仅允许在专用工作区联调',
    403,
  )
  if (vote) {
    const old = await target(db, s, c, vote)
    input = { scenario: old.scenario, entry: old.entry, requestKey: old.request_key }
  }
  const resume = approval ? resumeSchema.parse(approval) : null
  if (resume) {
    const [old] =
      await db`select * from runs where space=${s} and id=${resume.id} and actor=${a.id} and case_id=${resume.caseId}
      and state='waiting' and external_rev=${resume.rev}`
    ensure(old, '此审批已处理或不属于当前会话')
    input = { scenario: old.scenario, entry: old.entry, requestKey: old.request_key }
  }
  const { scenario, requestKey, entry, ticket } = z
    .strictObject({
      scenario: text,
      requestKey: uuid,
      entry: z.enum(['board', 'agent', 'native']).default('board'),
      ticket: uuid.optional(),
    })
    .parse(input)
  ensure(vote || resume || (entry === 'native') === !!ticket, '请使用对应的原生联调码', 400)
  const prior = async () => {
    const [r] = await db`select * from runs where space=${s} and request_key=${requestKey}`
    if (r) ensure(r.actor === a.id && r.scenario === scenario && r.entry === entry, '请求编号已用于其他操作')
    return r
  }
  const prev = vote ? null : await prior()
  if (prev && !resume) return { id: prev.id, state: prev.state, replay: true }
  ensure(await available(c), '智脉测试实例不可达，或组织、版本不匹配', 503)
  const [example] = await db`select * from scenarios where space=${s} and code=${scenario}`
  ensure(example, '请选择预置的合成订单', 400)
  const m = await model(db, s)
  const objects: Record<string, string> = example.object_ids
  const graph = await db`select * from links where space=${s} and from_id in ${db(Object.values(objects))}`
  const [root] =
    await db`select code from objects where space=${s} and id=${objects.OrderLine} and kind='OrderLine'`
  ensure(root?.code === scenario, '订单行与案例不一致')
  for (const relation of m.definition.links) {
    const from = objects[relation.from],
      to = objects[relation.to]
    if (
      from &&
      to &&
      [
        'ships',
        'governs',
        'approves',
        'returns',
        'requests',
        'confirms',
        'reverses',
        'calculates',
        'allocates',
        'compares',
      ].includes(relation.key)
    ) {
      ensure(
        graph.some((e) => e.from_id === from && e.to_id === to && e.relation === relation.key),
        '缺少已确认的关系 ' + relation.label,
      )
    }
  }
  const current = vote ? await call(c, 'detail', { caseId: vote.caseId }) : null
  const renewal: { claim?: Awaited<ReturnType<typeof claimSupplement>> } = {}
  if (vote) {
    const grants = await roster(c)
    ensure(
      Object.keys(c.team).every((role) =>
        grants.some((g) => g.role === role && (entry === 'agent' ? g.agent : g.board)),
      ),
      '续办岗位未获授权',
      403,
    )
  }
  const graphRelease = !vote && !resume ? await runtimeGraph(db, s, c.companyId, entry) : null
  const native =
    !vote && !resume && entry === 'native' ? await findNative(db, c, s, a, scenario, ticket) : undefined
  if (!resume) await allow(c, entry, 'logistics')
  const [row] = await db.begin(async (tx) => {
    const space = await lock(tx, s)
    ensure(space.model_rev === m.rev, '本体已更新，请重新办理')
    if (vote && current) {
      renewal.claim = await claimSupplement(
        tx,
        s,
        c,
        a,
        vote,
        current,
        (role) => subject(c, entry, role),
        m.rev,
      )
      return [renewal.claim.row]
    }
    if (resume) {
      const claimed =
        await tx`update runs set state='running',error=null,changed_at=now() where id=${resume.id} and space=${s} and state='waiting' and external_rev=${resume.rev} returning id,rule_rev,attempt,org_version`
      ensure(claimed.length, '已有其他人处理该步骤')
      return claimed
    }
    const [publication] = await tx`select release_id from foundry_bindings where space=${s}`
    ensure((publication?.release_id ?? null) === graphRelease, '图谱发布版本已变更，请重试')
    const live = await activeRule(tx, s, m.rev)
    validateFlow(live.program, c)
    const org = await authority(tx, s)
    ensure(!org || org.company === c.companyId, '请先同步当前智脉组织，避免使用其他组织配置', 403)
    const rows =
      await tx`insert into runs(space,scenario,actor,company,version,request_key,state,entry,rule_rev,org_version,foundry_release)
      values(${s},${scenario},${a.id},${c.companyId},${c.version},${requestKey},'running',${entry},${live.rev},${org?.version || null},${graphRelease}) on conflict do nothing returning id,rule_rev,attempt,org_version`
    if (rows.length && user) await pinKnowledge(tx, s, user, { id: rows[0].id, scenario, entry })
    if (rows.length && ticket) {
      const [claimed] =
        await tx`update native_tickets set run_id=${rows[0].id} where space=${s} and token=${ticket} and run_id is null and valid_until>now() returning token`
      ensure(claimed, '此关联码已使用或失效')
    }
    return rows
  })
  if (!row) {
    const r = await prior()
    ensure(r, '该订单已有任务执行中')
    return { id: r.id, state: r.state, replay: true }
  }
  const id: string = row.id,
    proofs: Prior[] = []
  if (renewal.claim) proofs.push(...renewal.claim.proofs)
  const attempt = Number(row.attempt)
  const team = sessions(c)
  let currentRole = 'logistics'
  let checked = new Date()
  let ordinal = 0
  const verifyRoles = async () => {
    const live = await roster(c)
    ensure(
      proofs.every((p) => live.some((r) => r.role === p.role && (entry === 'agent' ? r.agent : r.board))),
      '上游岗位授权发生变化，停止办理',
      403,
    )
  }
  const recheck = async () => {
    await verifyRoles()
    await db.begin(async (tx) => {
      for (const p of proofs) await check(tx, s, p.actor, p.proof)
    })
  }
  try {
    return await startTrace(
      db,
      s,
      c.companyId,
      'request',
      entry,
      async () => {
        const old = resume ? await resumeRun(db, c, s, a, resume, proofs, recheck) : renewal.claim
        const program = (await activeRule(db, s, m.rev, row.rule_rev)).program as Spec[]
        validateFlow(program, c)
        if (old?.stopping) return { id, state: 'stopped' }
        ordinal = old?.ordinal ?? 0
        const organization = await versionAt(db, s, row.org_version, c.companyId)
        const result = await execute(c, requestKey, {
          native: old?.next ?? native,
          resumed: !!old,
          previous: old?.previous,
          rules(node) {
            const selected = program.filter((t) => matches(t.binding, entry, node))
            const policy = selected.find((t) => t.binding?.recovery)
            const keys = program.some((t) => t.step === node) ? [node] : []
            return {
              keys: [...keys, ...selected.map((t) => t.step)],
              recovery: policy
                ? {
                    key: policy.step,
                    label: policy.label,
                    node,
                    plan: applyReviewer(policy.binding!.recovery!, organization, node, entry),
                  }
                : undefined,
              resumable: selected.some((t) => t.binding?.pass === 'resume'),
            }
          },
          async evaluate(view, step, ruleKey) {
            ensure(step.bindingId && row.rule_rev, '缺少规则版本或取证绑定')
            const role = step.role
            if (entry === 'agent') await team.begin(role)
            const session = team.ids(role)
            return span('step', 'rule', () =>
              applyRules(db, {
                space: s,
                runId: id,
                caseId: view.case.id,
                step: step.code,
                ruleKey,
                attempt,
                role,
                agentId: session?.agentId ?? 'local-board',
                heartbeat: session?.runId ?? null,
                bindingId: step.bindingId!,
                proofs,
                model: m.definition,
                modelRev: m.rev,
                ruleRev: row.rule_rev,
                verifyRoles,
                agent: entry === 'agent' ? (g) => team.invokeStudio(role, g) : undefined,
              }),
            )
          },
          async amounts() {
            await verifyRoles()
            return span('step', 'recompute', () =>
              db.begin((tx) =>
                recompute(tx, {
                  space: s,
                  id,
                  rev: row.rule_rev,
                  model: m.definition,
                  attempt,
                  proofs,
                  program,
                }),
              ),
            )
          },
          async pause(v, step) {
            ensure(step.bindingId && step.decision, '缺少人工裁定依据')
            const pending = {
              role: step.role,
              code: step.code,
              decision: step.decision,
              issue: v.case.linkedIssueId ?? null,
            }
            await db.begin(async (tx) => {
              await tx`insert into run_steps(space,run_id,ordinal,step,role,action,decision,binding_id,state,remote_rev,next_step,grant_checked_at,attempt)
            values(${s},${id},${++ordinal},${step.code},${step.role},'awaiting',${step.decision!},${step.bindingId!},'review',${v.case.rev},${step.code},now(),${attempt})`
              await tx`update runs set pending=${tx.json(pending)},state='waiting',changed_at=now() where space=${s} and id=${id}`
              await audit(tx, s, a.id, '等待人工裁定', scenario, { step: step.code, id })
            })
          },
          async begin(role, gate) {
            currentRole = role
            await allow(c, entry, role)
            if (entry === 'agent' && !gate) await team.begin(role)
          },
          async dispatch(role, method, params) {
            if (method === 'detail' && entry !== 'agent') return call(c, method, params)
            await allow(c, entry, role)
            checked = new Date()
            if (entry === 'agent') {
              if (method === 'start')
                Object.assign(params, { createTrackingIssue: true, autoOrchestrate: false })
              return team.invoke(role, method, params)
            }
            return call(c, method, params)
          },
          async record(view, step) {
            const next = view.currentStep?.code ?? null
            await db.begin(async (tx) => {
              await tx`update runs set resumable=${!!step?.resumable},recovery=case when ${step?.action === 'rule_need'} and (recovery->>'node') is distinct from ${step?.code ?? null} then ${step?.recovery ? tx.json(step.recovery) : null}::jsonb else recovery end,case_id=${view.case.id},external_rev=${view.case.rev},current_step=${next},changed_at=now()
            where space=${s} and id=${id}`
              if (step)
                await tx`insert into run_steps(space,run_id,ordinal,step,role,action,decision,binding_id,state,remote_rev,next_step,actor_ref,heartbeat_id,grant_checked_at,attempt)
            values(${s},${id},${++ordinal},${step.code},${step.role},${step.action},${step.decision ?? null},${step.bindingId ?? null},
            ${view.case.state},${view.case.rev},${next},${team.ids(step.role)?.agentId ?? 'local-board'},${team.ids(step.role)?.runId ?? null},${checked},${attempt})`
              else await audit(tx, s, a.id, '发起智脉案件', scenario, { id, case: view.case.id })
            })
          },
          async read(view, kind, paths) {
            const target = example.object_ids[kind]
            ensure(target, '缺少关联对象 ' + kind)
            const [o] = await db`select * from objects where space=${s} and id=${target} and kind=${kind}`
            ensure(o, '案件对象不可用')
            const context = { consumerRef: view.case.id, purpose }
            const result = await api({
              ...context,
              object: { type: kind, namespace: o.namespace, key: o.code },
              paths,
              modelRelease: 'v' + m.rev,
            })
            if (kind === 'OrderLine')
              ensure(result.facts.find((f) => f.path === 'line')?.value === scenario, '订单资料与案件不一致')
            proofs.push({
              proof: { ...context, bindingId: result.bindingId, snapshotId: result.snapshotId },
              actor: subject(c, entry, currentRole),
              role: currentRole,
            })
            const values = Object.fromEntries(result.facts.map((f) => [f.path, f.value]))
            if (vote && view.currentStep?.code === renewal.claim?.node) {
              const latest = proofs.at(-1)!
              const overlay = await db.begin(async (tx) => {
                await lock(tx, s)
                const [updated] =
                  await tx`update bindings b set supplement_id=${vote.proposal} from receipt_supplements p
              where b.space=${s} and b.id=${result.bindingId} and b.consumer=${view.case.id} and b.supplement_id is null
              and p.space=b.space and p.id=${vote.proposal} and p.run_id=${id} and p.node=${view.currentStep!.code} and p.attempt=${attempt} and p.state='approved' returning p.original_binding`
                ensure(updated, '缺少该案件本轮已审核的补证')
                const evidence = async (k: string) =>
                  tx`select evidence_id,policy_rev from bound_evidence where space=${s} and binding_id=${k} order by evidence_id`
                ensure(
                  JSON.stringify(await evidence(updated.original_binding)) ===
                    JSON.stringify(await evidence(result.bindingId)),
                  '原始材料依据已变化',
                )
                return boundValues(tx, s, latest.actor, latest.proof)
              })
              for (const k of paths) values[k] = overlay[kind + '.' + k]
            }
            return { bindingId: result.bindingId, values }
          },
          recheck,
        })
        if (result.status === 'waiting') return { id, state: 'waiting' }
        const { status, summary, ...handoff } = result
        await db.begin(async (tx) => {
          await tx`update runs set state=${status},summary=${summary ? tx.json(summary) : null},handoff=${tx.json(handoff)},changed_at=now()
        where space=${s} and id=${id}`
          await audit(tx, s, a.id, '智脉回读', scenario, { id, status })
        })
        return { id, state: status }
      },
      id,
    )
  } catch (e) {
    const canRetry =
      resume &&
      e instanceof Problem &&
      (e.message.startsWith('未找到一致') || e.message.startsWith('智脉案卷已变化'))
    const state = canRetry ? 'waiting' : e instanceof Problem ? 'blocked' : 'error'
    const message = e instanceof Problem ? e.message : '智脉回执未确认，请先核对案件和服务日志'
    if (state === 'error') console.error(id, e instanceof Error ? e.message : 'request error')
    await db.begin(async (tx) => {
      await tx`update runs set state=${state},error=${message},changed_at=now() where space=${s} and id=${id}`
      await audit(tx, s, a.id, '联调中止', scenario, { id, state })
    })
    if (canRetry) throw e
    return { id, state }
  } finally {
    team.close()
  }
}

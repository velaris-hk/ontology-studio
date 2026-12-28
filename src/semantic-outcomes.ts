import { z } from 'zod'
import type { Effect, Tracking } from '../examples/semantic-operations.ts'
import type { Change } from '../examples/semantic-trial.ts'
import type { Asset } from '../examples/semantics.ts'
import { can, includesOrder, type Profile } from '../examples/access.ts'
import { toolsFor } from '../examples/workspace.ts'
import type { Identity } from './knowledge-signals.ts'
import { scopedData, type Scope, type ConnectionDraft } from './workspace-data.ts'
import { currentCatalog } from './semantics.ts'
import { knowledge } from './knowledge.ts'
import { basis, type TrialRow } from './semantic-experiment.ts'
import { invalidRun } from './run-validity.ts'
import type { DB } from './db.ts'
import { ensure } from './shared.ts'
import type { Access } from './access.ts'

export const followAction = z.strictObject({
  action: z.literal('trackSemantic'),
  cursor: z.string().regex(/^[a-f0-9]{64}$/),
  id: z.uuid(),
  kind: z.enum(['link', 'run', 'cancel']),
  scenario: z.string().min(1).max(120).optional(),
})

function kinds(plan: Change, v: Scope) {
  const key = plan.target
  if (key.startsWith('type:') || key.startsWith('field:')) return [key.split(':')[1].split('.')[0]]
  const link = v.model.links.find((l) => 'link:' + l.key === key)
  if (link) return [link.from, link.to]
  const rule = v.model.rules?.find((r) => 'policy:' + r.key === key)
  return rule?.target ? [rule.target] : []
}
export async function reach(tx: DB, who: Identity, p: Profile, v: Scope, plan: Change) {
  const types = kinds(plan, v)
  const ids = [...plan.articles, ...(plan.target.startsWith('knowledge:') ? [plan.target.slice(10)] : [])]
  if (!types.length && !ids.length) return []
  const rows = await tx<{ code: string }[]>`select sc.code from scenarios sc where sc.space=${who.space} and
 ((cardinality(${types}::text[])>0 and sc.object_ids ?& ${types}::text[]) or exists(
 select 1 from enterprise_lessons k where k.space=sc.space and k.issuer=${who.issuer} and k.scenario=sc.code
 and k.id=any(${ids}::uuid[]) and k.state='published' and k.valid_until>now() and ${p.key}=any(k.audience))) order by sc.code`
  return rows.map((r) => r.code).filter((code) => includesOrder(p, code))
}
function principal(tx: DB, w: Identity) {
  return tx`o.space=${w.space} and o.issuer=${w.issuer} and o.policy=${w.policy} and o.member=${w.member} and o.profile=${w.profile}`
}
// Explicit consent is scoped to one observed query, one matching write and 30 minutes.
export async function tracking(
  tx: DB,
  w: Identity,
  p: Profile,
  v: Scope,
  assets: Asset[],
  id: string,
  cmd?: z.infer<typeof followAction>,
): Promise<Tracking | undefined> {
  const key = principal(tx, w)
  const [r] = await tx<
    (TrialRow & { follow_kind: 'run' | 'link' | null; follow_scenario?: string; armed: boolean })[]
  >`select t.*,o.follow_kind,o.follow_scenario,o.follow_until>now() as armed
 from term_observations o join semantic_trials t on (t.space,t.issuer,t.policy,t.id)=(o.space,o.issuer,o.policy,o.trial)
 where ${key} and o.id=${id} and o.run_id is null and o.change_id is null and o.observed_at>now()-interval '30 minutes'
 and t.state=case when o.alternative->>'rollout'='true' then 'promoted' else 'running' end`
  if (!r || basis(assets, r.plan) !== r.plan.basis) {
    ensure(!cmd, '查询或实验已失效，请重新提问', 409)
    return
  }
  const cases = can(p, 'agent') || can(p, 'native') ? await reach(tx, w, p, v, r.plan) : []
  const target = kinds(r.plan, v)
  const link =
    toolsFor(p).includes('suggest') &&
    v.model.links.some((l) =>
      r.plan.target.startsWith('link:')
        ? 'link:' + l.key === r.plan.target
        : target.includes(l.from) || target.includes(l.to),
    )
  if (!cases.length && !link) {
    ensure(!cmd, '当前身份未获此操作权限', 403)
    return
  }
  let selection: Tracking['selection'] =
    r.armed && r.follow_kind ? { kind: r.follow_kind, scenario: r.follow_scenario ?? undefined } : undefined
  if (cmd) {
    ensure(cmd.id === id, '提问已不在当前对话中，请刷新')
    if (cmd.kind === 'cancel') {
      await tx`update term_observations o set follow_kind=null,follow_until=null,follow_scenario=null,follow_version=null where ${key} and o.id=${id}`
      selection = undefined
    } else {
      ensure(
        cmd.kind === 'link' ? link && !cmd.scenario : cases.includes(cmd.scenario ?? ''),
        '请在授权范围内选择相关业务',
        403,
      )
      await tx`update term_observations o set follow_kind=null,follow_until=null,follow_scenario=null,follow_version=null
       where ${key} and o.follow_kind is not null and o.run_id is null and o.change_id is null`
      await tx`update term_observations o set follow_kind=${cmd.kind},follow_scenario=${cmd.scenario ?? null},
      follow_until=o.observed_at+interval '30 minutes',follow_version=${v.rev} where ${key} and o.id=${id}`
      selection = { kind: cmd.kind, scenario: cmd.scenario }
    }
  }
  return { id, link, cases, selection }
}
type Event =
  | { id: string; kind: 'run'; scenario: string; entry: string }
  | { id: string; kind: 'link'; draft: ConnectionDraft; scope: Scope }
export function semanticMember(u: Access) {
  return u.identity.user.local && ['demo', 'local_implicit'].includes(u.view.mode)
    ? u.actor.id
    : u.identity.user.key
}
// Called only inside the authenticated workflow or relationship write transaction.
export async function pinOutcome(tx: DB, s: string, u: Access, event: Event) {
  if (event.kind === 'run' && !['native', 'agent'].includes(event.entry)) return
  const w = {
    space: s,
    issuer: u.identity.issuer,
    policy: u.view.version,
    member: semanticMember(u),
    profile: u.view.current.key,
  }
  const key = principal(tx, w)
  const [o] = await tx<
    { id: string; plan: Change; follow_scenario: string }[]
  >`select o.id,t.plan,o.follow_scenario from term_observations o
 join semantic_trials t on (t.space,t.issuer,t.policy,t.id)=(o.space,o.issuer,o.policy,o.trial)
 join spaces w on w.id=o.space and w.model_rev=o.follow_version
 where ${key} and o.follow_kind=${event.kind} and o.run_id is null and o.change_id is null and o.follow_until>now()
 and t.state=case when o.alternative->>'rollout'='true' then 'promoted' else 'running' end for update of o`
  if (!o) return
  if (event.kind === 'run' && o.follow_scenario !== event.scenario) return
  // Recheck the match after consent. Glossary or lesson revisions do not bump the model revision.
  const p = u.view.current
  const v = event.kind === 'link' ? event.scope : await scopedData(tx, s, p, toolsFor(p).includes('knowledge'))
  const memory = await knowledge(tx, w, p, v, u.actor.id, '')
  const { assets } = await currentCatalog(tx, s, w.issuer, p, v, memory)
  if (basis(assets, o.plan) !== o.plan.basis) return
  if (event.kind === 'run') {
    if (
      !can(p, event.entry === 'agent' ? 'agent' : 'native') ||
      !(await reach(tx, w, p, v, o.plan)).includes(event.scenario)
    )
      return
    await tx`update term_observations o set run_id=${event.id} where ${key} and o.id=${o.id}`
  } else {
    const { draft, scope } = event
    const matches = o.plan.target.startsWith('link:')
      ? o.plan.target === 'link:' + draft.relation
      : [draft.fromId, draft.toId].some((id) =>
          kinds(o.plan, scope).includes(scope.records.get(id)?.kind ?? ''),
        )
    if (matches) await tx`update term_observations o set change_id=${event.id} where ${key} and o.id=${o.id}`
  }
}

export async function effects(
  tx: DB,
  w: Identity,
  trial: string | { start: Date; end: Date } | null,
): Promise<Effect[]> {
  const rows =
    await tx`select o.arm,o.alternative->>'rollout'='true' as rollout,r.entry,r.scenario,r.state,r.source_mode,
 r.case_id is not null and r.state='accepted' and r.handoff->>'decision'='accept' and r.handoff->>'lastState'='done' as signed,
 r.handoff->>'decision'='return' as returned,r.summary->>'contribution' as amount,${invalidRun(tx)} as invalid,
 exists(select 1 from receipt_supplements p where p.space=r.space and p.run_id=r.id and p.state='rejected') as rework,
 exists(select 1 from receipt_supplements p where p.space=r.space and p.run_id=r.id and p.state='approved' and
 exists(select 1 from jsonb_array_elements_text(p.plan->'targets') goal(step) where not exists(
 select 1 from recalculations c where c.space=p.space and c.run_id=p.run_id and c.rule_rev=r.rule_rev and c.step=goal.step and c.triggers ? p.id::text))) as incomplete,
 q.stage,q.relation,q.link_id,extract(epoch from coalesce(r.changed_at-r.created_at,q.changed_at-q.created_at))*1000 as elapsed
 from term_observations o left join runs r on r.space=o.space and r.id=o.run_id
 left join relationship_requests q on (q.space,q.issuer,q.id)=(o.space,o.issuer,o.change_id)
 where o.space=${w.space} and o.issuer=${w.issuer} and o.policy=${w.policy} and o.trial is not null
 ${
   typeof trial === 'string'
     ? tx`and o.trial=${trial}`
     : trial
       ? tx`and o.observed_at>=${trial.start} and o.observed_at<${trial.end}
 and coalesce(r.changed_at,q.changed_at)<${trial.end}`
       : tx``
 }
 and o.observed_at>=now()-interval '30 days' and (r.entry in ('native','agent') or q.id is not null)
 order by o.observed_at,o.id`
  const groups = new Map<string, Effect>()
  for (const r of rows) {
    const kind = r.stage ? 'link' : 'run',
      scenario = r.scenario ?? r.relation,
      entry = r.entry ?? 'graph'
    const group = r.rollout ? 'rollout' : r.arm,
      synthetic = r.source_mode === 'synthetic'
    const key = JSON.stringify([kind, scenario, entry, group, synthetic])
    const v: Effect = groups.get(key) ?? {
      kind,
      scenario,
      entry,
      group,
      synthetic,
      total: 0,
      closed: 0,
      rework: 0,
      failed: 0,
      elapsedMs: 0,
      contribution: 0,
      amountCount: 0,
    }
    groups.set(key, v)
    v.total++
    if (
      r.invalid ||
      r.incomplete ||
      r.stage === 'returned' ||
      r.returned ||
      ['error', 'manual', 'blocked'].includes(r.state)
    ) {
      v.failed++
      continue
    }
    if ((r.stage === 'published' && r.link_id) || r.signed) {
      v.closed++
      v.elapsedMs += Math.max(0, Math.round(Number(r.elapsed)))
      if (r.rework) v.rework++
      if (r.signed && r.amount != null && /^-?\d+$/.test(r.amount) && Number.isSafeInteger(+r.amount)) {
        v.contribution += Number(r.amount)
        v.amountCount++
      }
    }
  }
  return [...groups.values()]
}

import type { ImpactTrace } from './knowledge-impact.ts'
import type { DB } from './db.ts'
import { invalidRun } from './run-validity.ts'
import type { Metrics, Issue } from '../examples/governance.ts'
import type { Identity } from './knowledge-signals.ts'

export function emptyMetrics(): Metrics {
  return {
    uses: 0,
    recent: 0,
    native: 0,
    agent: 0,
    adopted: 0,
    declined: 0,
    eligible: 0,
    effective: 0,
    rework: 0,
    issues: 0,
    failed: 0,
    period: 0,
  }
}
export function total(list: Metrics[]) {
  const result = emptyMetrics()
  for (const item of list) for (const k of Object.keys(result) as (keyof Metrics)[]) result[k] += item[k]
  return result
}
export type Observation = {
  closed?: number
  steps?: string[]
  trial_id?: string | null
  arm?: 'control' | 'variant' | null
  phase?: number | null
  trace?: ImpactTrace
  lesson_id: string
  revision: number
  entry: 'native' | 'agent'
  recent: boolean
  adopted: boolean | null
  period?: boolean
  state: string
  invalid: boolean
  resolved: boolean
  rework: boolean
  issues: boolean
}
export function measure(rows: Observation[]) {
  const stats = emptyMetrics()
  for (const r of rows) {
    stats.uses++
    stats[r.entry]++
    if (r.recent) stats.recent++
    if (r.adopted === true) stats.adopted++
    if (r.adopted === false) {
      stats.declined++
      if (r.period) stats.period++
    }
    if (!['accepted', 'blocked', 'manual', 'error'].includes(r.state) || r.invalid) continue
    if (r.rework) stats.rework++
    if (r.issues) stats.issues++
    const success = r.state === 'accepted' && r.resolved
    if (!success) stats.failed++
    if (r.adopted === true) {
      stats.eligible++
      if (success) stats.effective++
    }
  }
  return stats
}
// A citation, an explicit decision and the verified outcome are separate observations.
export async function observations(tx: DB, who: Identity, ids: string[]) {
  if (!ids.length) return []
  return tx<Observation[]>`select u.lesson_id,u.revision,u.trial_id,u.arm,u.phase,r.entry,r.state,
    (extract(epoch from r.changed_at)*1000)::float8 as closed,
    array(select distinct c.step from recalculations c where (c.space,c.run_id,c.rule_rev)=(r.space,r.id,r.rule_rev)
      and exists(select 1 from receipt_supplements p where p.space=r.space and p.run_id=r.id and p.node=k.origin->>'node'
        and p.state='approved' and p.plan->'targets' ? c.step and c.triggers ? p.id::text) order by c.step) as steps,
    jsonb_build_object('key',r.id,'elapsedMs',extract(epoch from r.changed_at-r.created_at)*1000,
      'synthetic',r.source_mode='synthetic','ruleMatches',r.rule_rev::text=k.origin->>'rule',
      'contribution',r.summary->'contribution','checks',coalesce((
        select jsonb_agg(jsonb_build_object(
          'at',extract(epoch from p.created_at-r.created_at)*1000,
          'decisionAt',extract(epoch from p.reviewed_at-r.created_at)*1000,
          'rejected',p.state='rejected','reason',case when p.state='rejected' then coalesce(p.review_note,'') else '' end
        ) order by p.created_at,p.id)
        from receipt_supplements p where p.space=r.space and p.run_id=r.id
          and p.node=k.origin->>'node' and p.state in ('approved','rejected')
      ),'[]'::jsonb)) as trace,
    u.applied_at>=now()-interval '30 days' as recent,f.adopted,f.reason ~ '跨期|分摊月|所属期|账期|月份' as period,${invalidRun(tx)} as invalid,
    exists(select 1 from receipt_supplements p where p.space=r.space and p.run_id=r.id and p.node=k.origin->>'node' and p.state='rejected') as rework,
    exists(select 1 from proof_issues p where p.space=r.space and p.run_id=r.id and p.node=k.origin->>'node') as issues,
    (r.case_id is not null and r.handoff->>'decision'='accept' and r.handoff->>'lastState'='done'
     and r.summary->>'contribution' is not null and
     exists(select 1 from receipt_supplements p where p.space=r.space and p.run_id=r.id
       and p.node=k.origin->>'node' and p.state='approved' and jsonb_array_length(p.plan->'targets')>0
       and not exists(select 1 from jsonb_array_elements_text(p.plan->'targets') goal(step)
         where not exists(select 1 from recalculations c where c.space=p.space and c.run_id=p.run_id
          and c.rule_rev=r.rule_rev and c.step=goal.step and c.triggers ? p.id::text)))) as resolved
 from run_lessons u join runs r on (r.space,r.id)=(u.space,u.run_id)
 join enterprise_lessons k on (k.space,k.issuer,k.id)=(u.space,u.issuer,u.lesson_id)
 left join lesson_feedback f on (f.space,f.issuer,f.run_id,f.lesson_id)=(u.space,u.issuer,u.run_id,u.lesson_id)
 where u.space=${who.space} and u.issuer=${who.issuer} and u.lesson_id in ${tx(ids)}
 and r.scenario=k.scenario and r.entry in ('native','agent') order by u.lesson_id,u.revision,r.id`
}

export type Topic = {
  id: string
  title: string
  guidance: string
  scenario: string | null
  category: string
  audience: string[]
}
function normalize(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\s]/gu, '')
}
function similarity(a: string, b: string) {
  if (!a || !b) return 0
  if (a === b) return 1
  const pairs = (text: string) => new Set([...text].slice(1).map((_, i) => text.slice(i, i + 2)))
  const first = pairs(a),
    second = pairs(b)
  const common = [...first].filter((k) => second.has(k)).length
  return (2 * common) / (first.size + second.size || 1)
}
function limits(s: string) {
  const operators: Record<string, string> = {
    不超过: '<=',
    不得超过: '<=',
    至多: '<=',
    至少: '>=',
    不得低于: '>=',
    不低于: '>=',
    小于: '<',
    大于: '>',
    超过: '>',
    '≥': '>=',
    '≤': '<=',
  }
  return [
    ...s
      .normalize('NFKC')
      .matchAll(
        /(不超过|不得超过|至少|不得低于|不低于|至多|小于|大于|超过|>=|<=|≥|≤|>|<|=)?\s*(\d+(?:\.\d+)?)\s*(个工作日|工作日|小时|分钟|天|日|元|次|%|笔|件|分)/g,
      ),
  ].map((x) => ({
    unit: x[3].replace('个工作日', '工作日'),
    value: Number(x[2]),
    op: operators[x[1]] ?? x[1] ?? '',
  }))
}
// Similarity is a triage signal, never an instruction to replace one source with another.
export function compare(a: Topic, b: Topic): Issue | undefined {
  if (
    a.id === b.id ||
    a.scenario !== b.scenario ||
    a.category !== b.category ||
    !a.audience.some((p) => b.audience.includes(p))
  )
    return
  const left = normalize(a.guidance),
    right = normalize(b.guidance)
  const content = similarity(left, right),
    subject = similarity(normalize(a.title), normalize(b.title))
  if (content < 0.48 && subject < 0.6) return
  const first = limits(a.guidance),
    second = limits(b.guidance)
  const units = [...new Set(first.map((x) => x.unit))].filter((unit) => second.some((x) => x.unit === unit))
  const signature = (set: typeof first, unit: string) =>
    [...new Set(set.filter((x) => x.unit === unit).map((x) => x.op + x.value))].sort().join(',')
  const mismatch = units.some((unit) => signature(first, unit) !== signature(second, unit))
  const negative = (s: string) => /禁止|不得(?!超过|低于)|不可|严禁|无需|不能|不必|不允许|不需要/.test(s)
  if (mismatch || negative(left) !== negative(right))
    return {
      kind: 'conflict',
      peer: b.id,
      detail: '与《' + b.title + '》的' + (mismatch ? '数值或条件' : '要求') + '可能不一致，请核对两份依据。',
    }
  if (content >= 0.82 && (subject >= 0.3 || content >= 0.95))
    return {
      kind: 'duplicate',
      peer: b.id,
      detail:
        '与《' + b.title + '》的内容相似度约 ' + Math.round(content * 100) + '%，请确认是否需要分别保留。',
    }
}
export function deviations(m: Metrics): Issue[] {
  const issues: Issue[] = []
  if (m.failed || m.issues || m.rework) {
    const evidence = [
      m.failed && m.failed + ' 次未按预期办结',
      m.rework && m.rework + ' 次补证退回',
      m.issues && m.issues + ' 次凭证异常',
    ].filter(Boolean)
    issues.push({
      kind: 'deviation',
      detail: '本版关联案件中有 ' + evidence.join('、') + '。同一案件可能有多项异常。',
    })
  }
  if (m.declined)
    issues.push({
      kind: 'declined',
      detail:
        '有 ' +
        m.declined +
        ' 次明确未采纳。' +
        (m.period ? m.period + ' 次反馈提到月份或账期，请补充跨期核对方法。' : '请核对适用条件。'),
    })
  return issues
}
export function recommend(text: string, issues: Issue[], m: Metrics, check = '') {
  const has = (kind: Issue['kind']) => issues.some((i) => i.kind === kind)
  const steps = [
    has('drift') ? '补证退回时记录未通过的检查和改正用时，确认后再送审。' : '',
    has('conflict') ? '遇到不同口径时，先核对适用条件与生效日期，有分歧时交审核人确认。' : '',
    has('duplicate') ? '使用前核对适用范围，避免同一事项重复办理。' : '',
    has('expired') || has('expiring') ? '使用前请查验最新制度原文及生效日期。' : '',
    check ||
      (has('deviation') ? '提交前逐项核对原案编号、凭证和适用期间，退回后按意见补齐并复核重算结果。' : ''),
    m.period
      ? '跨期时请核对业务发生日期与费用归属月份，并记录分摊依据。'
      : has('declined')
        ? '如有不适用的情形，请记录原因并请审核人核对。'
        : '',
  ].filter((t) => t && !text.includes(t))
  const suffix = steps.join('')
  return suffix.length + text.length < 500 ? text + ' ' + suffix : text
}

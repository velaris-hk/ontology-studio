import { type DB } from './db.ts'
import { ensure, type Facts, type Model } from './shared.ts'
import { ready } from '../examples/recovery.ts'
import { mappedValues } from './routing.ts'
import { evaluate, type Spec } from './rulebook.ts'
import { fingerprint, type Discovery, type LocalSample } from './implementation.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import type { Intent } from './config-language.ts'

export type Trace = LocalSample & { visited?: string[]; observed?: string[]; rev?: number }
type Verdict = {
  label: string
  entry: string
  rev: number | null
  before: string[]
  after: string[]
  issue: string
}

// Reconstruct only the facts referenced by this run. Current scenario facts and approved
// corrections are not valid replacements for the original pre-supplement snapshot.
export async function historyCases(tx: DB, s: string, c: Connection, limit: number) {
  const list = await tx`with picked as (
   select id,entry,case_id,rule_rev,created_at from runs
   where space=${s} and company=${c.companyId} and version=${c.version} and state='accepted'
   and case_id is not null and entry in ('native','agent') and rule_rev is not null
   order by created_at desc,id desc limit ${limit}
 ), bound as (
   select t.run_id,t.binding_id from run_steps t join picked r on r.id=t.run_id where t.space=${s}
   union select q.run_id,q.binding_id from rule_calls q join picked r on r.id=q.run_id where q.space=${s}
 ), evidence_rows as (
   select b.run_id, x.consumer,o.kind||'.'||f.property as path,f.val,be.policy_rev,be.evidence_id,
   (u.state='published' and (u.valid_until is null or u.valid_until>now()) and u.policy_rev=be.policy_rev and f.superseded_by is null) ok
   from bound b join bindings x on x.space=${s} and x.id=b.binding_id
   join objects o on o.space=x.space and o.id=x.object_id
   join bound_evidence be on be.space=x.space and be.binding_id=x.id
   join evidence e on e.space=be.space and e.id=be.evidence_id
   join sources u on u.space=e.space and u.id=e.source_id
   join facts f on f.space=e.space and f.id=e.fact_id and f.object_id=x.object_id
 )
 select p.id,p.entry,p.rule_rev,
 (select jsonb_agg(jsonb_build_array(t.step,t.action) order by t.ordinal) from run_steps t where t.space=${s} and t.run_id=p.id) events,
 (select jsonb_agg(jsonb_build_array(path,val,evidence_id,policy_rev,ok and consumer=p.case_id::text) order by path,evidence_id)
    from evidence_rows e where e.run_id=p.id) snapshots
 from picked p order by p.created_at desc,p.id desc`
  return list.map((r) => {
    const facts: Facts = {}
    let issue = ''
    const visited = new Set<string>(),
      observed = new Set<string>()
    for (const [step, action] of r.events ?? []) {
      visited.add(step)
      if (action === 'rule_need') observed.add(step)
    }
    for (const [key, value, , , allowed] of r.snapshots ?? []) {
      if (!allowed) {
        issue = '原始依据已变更或授权失效'
        break
      }
      if (Object.hasOwn(facts, key) && facts[key] !== value) {
        issue = '原始快照存在冲突'
        break
      }
      facts[key] = value
    }
    const trace: Trace = {
      label: '案卷 ' + String(r.id).slice(0, 8),
      entry: r.entry,
      facts: issue ? {} : facts,
      issue,
      rev: r.rule_rev,
      visited: [...visited],
      observed: [...observed],
    }
    return { id: String(r.id), trace, stamp: fingerprint(r) }
  })
}
export function triggered(model: Model, program: Spec[], node: string, row: Trace) {
  const rule = program.find(
    (t) =>
      t.binding?.node === node && t.binding.pass === 'resume' && t.binding.entries.some((e) => e === row.entry),
  )
  if (!rule) return false
  const b = rule.binding!
  ensure(b.recovery && b.recovery.conditions.every((t) => Object.hasOwn(row.facts, t.field)), '缺少续办字段')
  return !evaluate(model, rule, undefined, mappedValues(b, row.facts)).value || !ready(b.recovery, row.facts)
}
export function compare(rows: Trace[], model: Model, old: Spec[], next: Spec[], intent: Intent) {
  const results: Verdict[] = []
  const nodes = ['O04', 'O09', 'R12'].filter((code) => intent.routes.some((r) => r.node === code))
  for (const row of rows) {
    const verdict: Verdict = {
      label: row.label,
      entry: row.entry,
      rev: row.rev ?? null,
      before: [],
      after: [],
      issue: row.issue,
    }
    results.push(verdict)
    if (row.issue) continue
    try {
      let count = 0
      for (const node of nodes) {
        if (row.visited) {
          if (!row.visited.includes(node)) continue
        } else if (node === 'O04') {
          const path = row.facts['Policy.path']
          if (path === '仅退款') continue
          ensure(path === '退货退款', '缺少退货路径')
        }
        const applicable = [...old, ...next].some(
          (t) =>
            t.binding?.node === node &&
            t.binding.pass === 'resume' &&
            t.binding.entries.some((e) => e === row.entry),
        )
        if (!applicable) continue
        count++
        if (row.observed ? row.observed.includes(node) : triggered(model, old, node, row))
          verdict.before.push(node)
        if (triggered(model, next, node, row)) verdict.after.push(node)
      }
      if (!count) verdict.issue = '该入口或路径未经过提案节点'
    } catch {
      verdict.issue = '路径、字段或数据类型不完整'
      verdict.before = []
      verdict.after = []
    }
  }
  const valid = results.filter((t) => !t.issue)
  const byNode = nodes.map((node) => {
    const before = valid.filter((t) => t.before.includes(node)).length
    const after = valid.filter((t) => t.after.includes(node)).length
    const added = valid.filter((t) => !t.before.includes(node) && t.after.includes(node)).length
    return { node, before, after, added, removed: before + added - after }
  })
  return {
    total: results.length,
    compared: valid.length,
    skipped: results.length - valid.length,
    changed: valid.filter((t) => t.before.join() !== t.after.join()).length,
    native: valid.filter((t) => t.entry === 'native').length,
    agent: valid.filter((t) => t.entry === 'agent').length,
    before: valid.reduce((n, t) => n + t.before.length, 0),
    after: valid.reduce((n, t) => n + t.after.length, 0),
    byNode,
    results,
  }
}
export type Replay = Awaited<ReturnType<typeof replayHistory>>
export async function replayHistory(
  tx: DB,
  s: string,
  c: Connection | null,
  source: { snapshot: Pick<Discovery, 'limit' | 'stamp'>; samples: LocalSample[] },
  model: Model,
  old: Spec[],
  next: Spec[],
  intent: Intent,
) {
  const bound = c && intent.routes.length ? await historyCases(tx, s, c, source.snapshot.limit) : []
  const history = compare(
    bound.map((i) => i.trace),
    model,
    old,
    next,
    intent,
  )
  const uploaded = compare(intent.routes.length ? source.samples : [], model, old, next, intent)
  if (intent.routes.length) {
    ensure(
      history.compared + uploaded.compared > 0,
      '缺少可用于这些节点的历史快照。请补充历史订单工作表后重新读取。',
    )
    ensure(
      !uploaded.skipped,
      '上传的历史行有 ' + uploaded.skipped + ' 条无法回放，请核对入口、路径、字段、金额单位和空值。',
    )
  }
  return {
    history,
    uploaded,
    stamp: fingerprint([source.snapshot.stamp, bound.map((t) => t.stamp), source.samples]),
  }
}

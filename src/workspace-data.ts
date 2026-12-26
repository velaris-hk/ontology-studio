import type { DB } from './db.ts'
import type { Profile } from '../examples/access.ts'
import { includesOrder } from '../examples/access.ts'
import { ensure, type Model, type Subject } from './shared.ts'
import { digest } from '../integrations/engines/snapshot.ts'

export type ConnectionDraft = { fromId: string; toId: string; relation: string; basis: string }
type Edge = { basis: string; from_id: string; to_id: string; relation: string; id: string }
type Evidence = {
  id: string
  object_id: string
  property: string
  val: string | boolean | number
  ref: string
  title: string
  locator: string
  excerpt: string
}
export type Scope = Awaited<ReturnType<typeof scopedData>>

// This shared view uses only the published, non-financial part of the business graph.
// Apply order membership to both ends before joins, counts, suggested changes and memory lookups.
export async function scopedData(tx: DB, s: string, p: Profile, withSources: boolean) {
  const [space] = await tx`select w.model_rev, r.definition from spaces w left join releases r
  on (r.space,r.rev)=(w.id,w.model_rev) where w.id=${s}`
  ensure(space, '工作区不可用', 404)
  const model: Model = space.definition ?? { types: [], links: [] }
  const scenarios = (await tx`select code,label,object_ids from scenarios where space=${s}`).filter((x) =>
    includesOrder(p, x.code),
  )
  const permitted = [
    ...new Set(scenarios.flatMap((x) => Object.values(x.object_ids as Record<string, string>))),
  ]
  const rows = await tx<Subject[]>`select id,code,kind,title,namespace from objects where space=${s}
   ${p.scope === 'all' ? tx`` : tx`and id=any(${permitted}::uuid[])`} order by title,code,id`
  const records = new Map(rows.map((r) => [r.id, r]))
  const subset = p.scope === 'orders'
  const edges = await tx<Edge[]>`select id,from_id,to_id,relation,basis from links where space=${s}
  ${subset ? tx`and from_id=any(${permitted}::uuid[]) and to_id=any(${permitted}::uuid[])` : tx``} order by id`
  const facts = withSources
    ? await tx<Evidence[]>`select e.id,f.object_id,f.property,f.val,u.ref,u.title,e.locator,e.excerpt
  from facts f join evidence e on e.space=f.space and e.fact_id=f.id
  join sources u on u.space=f.space and u.id=e.source_id
  where f.space=${s} and f.superseded_by is null and u.audience='business' and u.state='published'
  and (u.valid_until is null or u.valid_until>now())
  ${subset ? tx`and f.object_id=any(${permitted}::uuid[])` : tx``}
  order by u.changed_at desc,e.id`
    : []
  const type = (r: Subject) => model.types.find((t) => t.key === r.kind)
  const name = (r: Subject) => (r.title === r.code ? r.title : r.title + ' · ' + r.code)
  const label = (key: string) => model.links.find((x) => x.key === key)?.label ?? key
  const descriptions = new Map<string, string[]>()
  for (const row of scenarios)
    for (const id of Object.values(row.object_ids as Record<string, string>))
      descriptions.set(id, [...(descriptions.get(id) ?? []), row.code, row.label])
  return { rev: Number(space.model_rev), model, records, rows, edges, facts, type, label, name, descriptions }
}

export function assess(v: Scope, d: ConnectionDraft) {
  const left = v.records.get(d.fromId),
    right = v.records.get(d.toId)
  ensure(left && right, '请选择当前可见的两条记录', 403)
  const rule = v.model.links.find((l) => l.key === d.relation)
  ensure(
    left.id !== right.id && rule && rule.from === left.kind && rule.to === right.kind,
    '两条记录不符合这类关联的起止方向',
    400,
  )
  const related = v.edges.filter(
    (e) => e.from_id === left.id || e.to_id === right.id || e.to_id === left.id || e.from_id === right.id,
  )
  const exists = related.some((e) => e.from_id === left.id && e.to_id === right.id && e.relation === rule.key)
  const peers = related.filter((e) => e.from_id === left.id && e.relation === rule.key).length
  const stamp = digest(JSON.stringify([v.rev, left.id, right.id, rule.key, d.basis, related.map((e) => e.id)]))
  const impact = exists
    ? '这两条记录已有相同关联。'
    : '新增 1 条关联，涉及 2 条记录。这条记录已有同类关联 ' + peers + ' 条，保留原关联和所有字段值。'
  return { stamp, exists, from: v.name(left), to: v.name(right), label: rule.label, basis: d.basis, impact }
}

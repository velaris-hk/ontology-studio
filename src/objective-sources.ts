import { metrics, type Metric, type Reading, type Slice, type Step } from '../examples/objectives.ts'
import type { Governance } from '../examples/governance.ts'
import type { Scope } from './workspace-data.ts'
import { fingerprint } from './implementation.ts'
import { authority } from './org-access.ts'
import { routeFor } from '../examples/organization.ts'
import { ensure } from './shared.ts'
import type { DB } from './db.ts'
import type { Identity } from './knowledge-signals.ts'
import { observations } from './knowledge-analytics.ts'
import { impactRows } from './knowledge-impact.ts'
import { day } from './objective-measures.ts'

export const ownerStep: Step = { title: '复核执行结果并触发回读', name: '建模管理员', profile: 'owner' }
type Signed = ReturnType<typeof impactRows>
// A case can cite multiple procedures. Count each case once across the goal,
// retaining a rejection at any referenced node, and once per relevant segment.
export function aggregateCases(rows: Signed, metric: Metric) {
  const unique = new Map<string, Signed[number]>()
  for (const row of rows) {
    const prior = unique.get(row.trace.key)
    if (!prior || row.rework) unique.set(row.trace.key, row)
  }
  const cases = [...unique.values()],
    n = cases.length
  const native = cases.filter((x) => x.entry === 'native').length
  const average = n ? cases.reduce((a, x) => a + x.trace.contribution!, 0) / 100 / n : undefined
  const value = !n
    ? null
    : metric === 'rework'
      ? (cases.filter((x) => x.rework).length * 100) / n
      : metric === 'time'
        ? cases.reduce((a, x) => a + x.trace.elapsedMs, 0) / 60000 / n
        : average!
  return { n, native, agent: n - native, average, value }
}
export function graphReading(v: Scope, metric: Metric, scope = 'all', query = ''): Reading {
  const objects = new Set(v.facts.map((f) => f.object_id))
  const fields = new Set(v.facts.map((f) => f.object_id + '/' + f.property))
  const relations = new Set(v.edges.map((e) => e.from_id + '/' + e.relation))
  const segments: Slice[] = []
  const kinds = v.model.types.filter((k) => query.includes(k.label) || query.includes(k.key))
  if (/指定|仅|只(?:看|限|针对)/.test(query)) ensure(kinds.length, '请写明当前模型中的对象类型。')
  for (const kind of v.model.types) {
    if (scope && scope !== 'all' ? !scope.split(',').includes(kind.key) : kinds.length && !kinds.includes(kind))
      continue
    const records = v.rows.filter((row) => row.kind === kind.key)
    const cols =
      metric === 'links'
        ? v.model.links.filter((r) => r.from === kind.key)
        : metric === 'fields'
          ? kind.fields
          : [{ key: '' }]
    const n = records.length * cols.length
    if (!n) continue
    const missing = records.flatMap((row) =>
      cols
        .filter((c) =>
          metric === 'evidence'
            ? !objects.has(row.id)
            : !(metric === 'fields' ? fields : relations).has(row.id + '/' + c.key),
        )
        .map((c) => row.id + '/' + c.key),
    )
    segments.push({
      id: kind.key,
      name: kind.label,
      n,
      value: (100 * (n - missing.length)) / n,
      stamp: fingerprint([v.rev, records.map((r) => r.id), missing]),
      steps: [
        {
          profile: 'owner',
          name: '建模管理员',
          title: metric === 'links' ? '核对缺失关联并提交变更' : '补充依据并提交资料审核',
        },
      ],
    })
  }
  const n = segments.reduce((a, x) => a + x.n, 0)
  return {
    rev: v.rev,
    source: 'graph',
    segments,
    n,
    value: n ? segments.reduce((a, x) => a + x.n * x.value!, 0) / n : null,
  }
}
type Context = { tx: DB; who: Identity; v: Scope; g?: Governance }
export async function readMetric(
  { tx, who, v, g }: Context,
  metric: Metric,
  scope: string,
  asOf: number,
  start?: number,
  query?: string,
  after?: Map<string, { id: string; since: number }>,
) {
  if (metrics[metric].source === 'graph') return graphReading(v, metric, scope, query)
  const org = await authority(tx, who.space)
  const cfg = org?.company === who.issuer ? org.config : undefined
  const reports =
    g?.reports.filter(
      (r) => r.scenario && !r.findings.some((i) => i.kind === 'outdated' || i.kind === 'expired'),
    ) ?? []
  const names = reports.filter(
    (r) => query && (query.includes(r.scenario!) || query.includes(r.title.split(' · ')[0])),
  )
  const selected = reports
    .filter((r) => (scope ? scope.split(',').includes(r.id) : !names.length || names.includes(r)))
    .sort((a, b) => a.id.localeCompare(b.id))
  ensure(!scope || selected.length === scope.split(',').length, '知识范围或时效已变化，请重新核对目标。', 409)
  if (query && /(指定|仅|只(?:看|限|针对))/.test(query)) ensure(names.length, '请写明当前可用的场景名称。')
  const ids = selected.map((r) => r.id)
  const origins = ids.length
    ? await tx`select id,origin->>'node' as node from enterprise_lessons where space=${who.space} and issuer=${who.issuer} and id in ${tx(ids)}`
    : []
  const eligible = impactRows(await observations(tx, who, ids))
  const rows = eligible.filter((x) => x.closed! < asOf && x.closed! >= (start ?? asOf - 30 * day))
  const segments: Slice[] = []
  for (const r of selected) {
    const cases = rows.filter((x) => x.lesson_id === r.id)
    const follow = after?.get(r.id)
    const node = origins.find((x) => x.id === r.id)?.node
    const steps: Step[] = []
    for (const entry of ['native', 'agent'] as const) {
      const post = routeFor(cfg ?? undefined, node, entry)?.handler
      if (!post) continue
      const position = cfg?.posts.find((p) => p.key === post && p.enabled && p.duties.includes('handle'))
      ensure(
        position && org?.directory.positions.some((p) => p.key === post && p.active),
        '请核对当前组织的执行岗位。',
      )
      const unit = cfg?.units.find((u) => u.id === position.unit)
      steps.push({
        title: (entry === 'agent' ? 'Agent' : '原生工作流') + ' · 核对样本并反馈',
        entry,
        post,
        name: (unit ? unit.name + ' / ' : '') + position.title,
        scenario: r.scenario,
      })
    }
    segments.push({
      id: r.id,
      name: r.title.split(' · ')[0],
      ...aggregateCases(cases, metric),
      follow: follow
        ? {
            id: follow.id,
            ...aggregateCases(
              cases.filter((x) => x.closed! >= follow.since),
              metric,
            ),
          }
        : undefined,
      trial: r.trial?.id,
      brief: g?.operations.briefs.find((b) => b.id === r.id)?.key,
      steps: [...steps, ownerStep],
      stamp: fingerprint([
        org?.version,
        steps,
        r.revision,
        r.trial?.id,
        r.trial?.phase,
        cases.map((x) => [x.trace.key, x.rework, x.trace.elapsedMs, x.trace.contribution]),
      ]),
    })
  }
  return {
    rev: v.rev,
    source: eligible.some((x) => !x.trace.synthetic) ? ('live' as const) : ('synthetic' as const),
    segments,
    ...aggregateCases(rows, metric),
  }
}
export function readingStamp(r: Reading) {
  return fingerprint([r.source, r.rev, r.segments.map((x) => [x.id, x.stamp, x.name])])
}

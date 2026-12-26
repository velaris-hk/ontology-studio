import type { DB } from './db.ts'
import type { Candidate } from '../examples/knowledge.ts'
import type { Scope } from './workspace-data.ts'
import { fingerprint } from './implementation.ts'
import { invalidRun } from './run-validity.ts'

export type Origin = {
  type: Candidate['source']
  refs: string[]
  model?: number
  rule?: number
  node?: string
}
export type Signal = Candidate & { origin: Origin; slot: string }
export type Identity = { space: string; issuer: string; member: string; profile: string; policy: number }
export function signal(
  who: Identity,
  origin: Origin,
  slot: string,
  item: Omit<Candidate, 'key' | 'source'>,
): Signal {
  return { ...item, origin, slot, source: origin.type, key: fingerprint([who, origin, slot, item]) }
}

// Use confirmed, signed-off results only. Keep the two exact samples, even when newer cases arrive.
export async function receipts(tx: DB, space: string, refs: string[] = []) {
  return tx<
    {
      id: string
      scenario: string
      entry: string
      label: string
      node: string
      description: string
      name: string
      rule_rev: number
      model_rev: number
    }[]
  >`
 with samples as (
 select r.id, r.scenario, r.entry, sc.label, p.node, r.rule_rev, rv.model_rev,
   r.recovery->>'label' as description, p.plan->'policy'->>'name' as name,
   row_number() over(partition by r.scenario,p.node,r.entry order by r.changed_at desc,r.id) as n
 from runs r join scenarios sc on sc.space=r.space and sc.code=r.scenario
 join receipt_supplements p on p.space=r.space and p.run_id=r.id and p.state='approved'
 join rule_versions rv on rv.space=r.space and rv.rev=r.rule_rev
 join spaces w on w.id=r.space and w.model_rev=rv.model_rev
 where r.space=${space} and r.state='accepted' and r.case_id is not null and r.summary is not null
 and r.entry in ('native','agent') and r.rule_rev=(select max(rev) from rule_versions where space=${space} and state='published')
 and not ${invalidRun(tx)}
 and exists(select 1 from recalculations rc where rc.space=r.space and rc.run_id=r.id)
 ) select * from samples where n=1 or id=any(${refs}::uuid[]) order by n,scenario,node,entry`
}
type Samples = Awaited<ReturnType<typeof receipts>>[number][]
export function caseSignals(who: Identity, rows: Samples) {
  const pairs = new Map<string, Map<string, Samples[number]>>()
  for (const r of rows) {
    const key = JSON.stringify([r.scenario, r.node])
    if (!pairs.has(key)) pairs.set(key, new Map())
    const pair = pairs.get(key)!
    if (!pair.has(r.entry)) pair.set(r.entry, r)
  }
  return [...pairs.values()].flatMap((pair) => {
    const n = pair.get('native'),
      a = pair.get('agent')
    if (!n || !a || n.name !== a.name) return []
    const title = (n.name || n.label).slice(0, 64)
    return [
      signal(
        who,
        { type: 'case', refs: [n.id, a.id], node: n.node, model: n.model_rev, rule: n.rule_rev },
        'case:' + n.scenario + ':' + n.node,
        {
          category: 'exception',
          scenario: n.scenario,
          title: title + '的处理经验',
          evidence:
            n.scenario +
            ' · ' +
            n.label +
            ' · ' +
            n.node +
            ' · 原生工作流和 Agent 各 1 份已签收案件，均已审核补证并重算，规则版本 ' +
            n.rule_rev,
          guidance:
            '遇到“' +
            n.label +
            '”时，先核对' +
            title +
            '与原案是否一致。补证交由指定岗位审核，续办后核对重算结果。',
        },
      ),
    ]
  })
}

const activities = {
  knowledge: ['核对原始依据', '维护字段时先核对资料的有效期、原文位置与当前值，再提出变更。'],
  records: ['先查关联再维护', '维护记录前先查已有的关联，核对起点和终点，避免重复添加。'],
  quality: ['定期检查缺失关联', '按当前可见范围检查没有关联的记录，先核对业务依据，再补充缺失的关联。'],
} as const
export async function activity(tx: DB, who: Identity, action: string) {
  const { space, issuer, member, profile, policy } = who
  if (action === 'forget') {
    await tx`delete from workspace_patterns where space=${space} and issuer=${issuer} and member=${member} and profile=${profile}`
  } else if (Object.hasOwn(activities, action)) {
    await tx`insert into workspace_patterns(space,issuer,member,profile,policy,activity) values(${space},${issuer},${member},${profile},${policy},${action})
   on conflict (space,issuer,member,profile,policy,activity) do update set frequency=workspace_patterns.frequency+1,last_seen=now()`
  }
}
export async function discoveries(tx: DB, who: Identity, v: Scope, samples: Samples) {
  const { space, issuer, member, profile, policy } = who
  const habits = await tx<{ activity: keyof typeof activities }[]>`select activity from workspace_patterns
 where space=${space} and issuer=${issuer} and member=${member} and profile=${profile} and policy=${policy}
 and frequency>=3 and last_seen>now()-interval '90 days' order by last_seen desc`
  const history =
    await tx`select id,link_id from relationship_requests where space=${space} and issuer=${issuer} and stage='published' order by changed_at desc limit 24`
  const seen = new Set<string>()
  return [
    ...caseSignals(who, samples),
    ...habits.map((h) => {
      const [title, guidance] = activities[h.activity]
      return signal(who, { type: 'pattern', refs: [h.activity] }, 'habit:' + h.activity, {
        category: 'habit',
        title,
        guidance,
        evidence: '由重复操作归纳，需人工确认适用范围。不含个人提问原文。',
      })
    }),
    ...history.flatMap((row) => {
      const edge = v.edges.find((e) => e.id === row.link_id)
      if (!edge) return []
      const from = v.name(v.records.get(edge.from_id)!),
        to = v.name(v.records.get(edge.to_id)!)
      const relation = v.label(edge.relation)
      return [
        signal(who, { type: 'relationship', refs: [row.id, edge.id], model: v.rev }, 'link:' + edge.id, {
          category: 'decision',
          title: (from + '的' + relation).slice(0, 80),
          guidance: (from + ' 的“' + relation + '”已确认为 ' + to + '。再次调整前请核实最新的关联依据。').slice(
            0,
            500,
          ),
          evidence: ('已审核并发布的关联 · ' + edge.basis).slice(0, 300),
        }),
      ]
    }),
    ...v.facts
      .flatMap((f) => {
        const r = v.records.get(f.object_id)!
        const field = v.type(r)?.fields.find((t) => t.key === f.property)
        const key = r.kind + ':' + f.property
        if (!field || seen.has(key)) return []
        seen.add(key)
        const name = v.type(r)!.label + '的' + field.label
        return [
          signal(who, { type: 'field', refs: [f.id], model: v.rev }, 'field:' + key, {
            category: 'definition',
            title: (name + '如何填写').slice(0, 80),
            guidance: (
              name +
              '按《' +
              f.title +
              '》对应字段核对，' +
              (field.required ? '该字段必填。' : '没有可靠依据时可留空。')
            ).slice(0, 500),
            evidence: ('已发布资料 · ' + f.title + ' · ' + f.locator + ' · ' + f.excerpt).slice(0, 300),
          }),
        ]
      })
      .slice(0, 36),
    signal(who, { type: 'manual', refs: [] }, 'manual', {
      category: 'definition',
      title: '',
      guidance: '',
      evidence: '',
    }),
  ]
}
export function current(origin: Origin, scenario: string | null, v: Scope | undefined, samples: Samples) {
  if (origin.type === 'case')
    return (
      origin.refs.length === 2 &&
      origin.refs.every((id, i) =>
        samples.some(
          (r) =>
            r.id === id &&
            r.scenario === scenario &&
            r.entry === (i ? 'agent' : 'native') &&
            r.node === origin.node &&
            r.rule_rev === origin.rule &&
            r.model_rev === origin.model,
        ),
      )
    )
  if (origin.type === 'field') return v?.rev === origin.model && !!v?.facts.some((f) => f.id === origin.refs[0])
  if (origin.type === 'relationship')
    return v?.rev === origin.model && !!v?.edges.some((e) => e.id === origin.refs[1])
  return origin.type === 'manual' || origin.type === 'pattern'
}

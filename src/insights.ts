import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { z } from 'zod'
import type { DB } from './db.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import type { Access } from './access.ts'
import { historyCases } from './history-replay.ts'
import { ensure } from './shared.ts'
import { fingerprint } from './implementation.ts'
import { threshold, bindings, type Settings, type StudioContext } from './studio-catalog.ts'
import { followUp, measure, nodes, type Episode, type Metrics, type Option } from './insight-metrics.ts'
import { responseLanguage, type Presentation } from './response-language.ts'
import { askModel, provider } from './model-gateway.ts'

export function allowInsights(a: Access) {
  ensure(
    a.view.current.key === 'owner' &&
      (['runs', 'rules', 'bindings', 'feeds'] as const).every((menu) => a.view.current.menus.includes(menu)),
    '需要业务办理、规则、绑定和验真数据的完整查看权限',
    403,
  )
}
// Always derive the population through the same evidence and tenant checks as history replay.
export async function snapshot(
  tx: DB,
  s: string,
  c: Connection | null,
  ctx: StudioContext,
  index: Settings,
  viewer?: string,
) {
  ensure(
    s === pilotSpace && c && (!ctx.org || ctx.org.company === c.companyId),
    '请先接入当前组织的智脉流程',
    409,
  )
  const archive = await historyCases(tx, s, c, 48)
  const ids = archive.filter((t) => !t.trace.issue).map((t) => t.id)
  const amounts =
    await tx`select id,summary->'gross' gross,summary->'variable' variable,summary->'contribution' signed
   from runs where space=${s} and company=${c.companyId} and version=${c.version} and state='accepted'
   and id=any(${ids}::uuid[]) order by id`
  const reviews = await tx`select run_id,node,state='rejected' rejected,
   greatest(0,round(extract(epoch from reviewed_at-created_at)))::int seconds from receipt_supplements
   where space=${s} and run_id=any(${ids}::uuid[]) and state in ('approved','rejected') order by run_id,id`
  const waiting = await tx`select q.node,q.id,q.created_at<=now()-interval '30 minutes' overdue
   from receipt_supplements q join runs r on r.space=q.space and r.id=q.run_id
   where r.space=${s} and r.company=${c.companyId} and r.version=${c.version}
   and r.state in ('waiting','running') and q.state='pending' order by q.id`
  const samples: Episode[] = archive.map(({ id, trace }) => {
    const a = amounts.find((row) => row.id === id)
    return {
      trace,
      gross: a?.gross,
      variable: a?.variable,
      signed: a?.signed,
      reviews: reviews
        .filter((t) => t.run_id === id)
        .map((r) => ({ node: r.node, rejected: r.rejected, seconds: r.seconds })),
    }
  })
  const sources = nodes.flatMap((node) => {
    const gates = bindings(ctx, node)
    if (gates.length !== 1) return []
    const f = index.feeds.find((f) => f.id === gates[0].binding?.recovery?.policy?.source && f.node === node)
    return f
      ? [{ node, every: f.every, enabled: f.enabled, fault: !!ctx.feeds.find((t) => t.id === f.id)?.fault }]
      : []
  })
  // Only consider a stricter ceiling previously approved for this exact flow and mapping.
  const active = bindings(ctx, 'R12')
  const prev =
    await tx`select rev,program from rule_versions where space=${s} and state='published' and rev<${ctx.base.rules ?? 0}
   order by rev desc limit 12`
  const previous =
    active.length === 1
      ? prev.flatMap((p) => {
          const rules = (p.program as StudioContext['program']).filter(
            (r) => r.binding?.node === 'R12' && r.binding.pass === 'resume',
          )
          if (
            rules.length !== 1 ||
            rules[0].binding?.flow !== c.version ||
            fingerprint(rules[0].binding?.map) !== fingerprint(active[0].binding?.map)
          )
            return []
          const cap = threshold(rules[0].expression)
          return cap < threshold(active[0].expression) ? [{ rev: Number(p.rev), cap }] : []
        })[0]
      : undefined
  const metrics = measure({
    model: ctx.catalog.model,
    program: ctx.program,
    samples,
    backlog: waiting.map((t) => ({ node: t.node, overdue: t.overdue })),
    sources,
    previous,
  })
  const stamp = fingerprint([
    s,
    c.companyId,
    c.version,
    index.stamp,
    archive.map((t) => t.stamp),
    amounts,
    reviews,
    waiting,
    metrics,
  ])
  // Outcome data is scoped to the author's published record and excluded from model inputs.
  let outcome: (ReturnType<typeof followUp> & { id: string; previous: number }) | undefined
  if (viewer && ctx.base.rules) {
    const [plan] = await tx`select p.id,rv.rev,rv.program,
   array(select r.id from runs r where r.space=p.space and r.company=${c.companyId}
    and r.version=${c.version} and r.rule_rev=${ctx.base.rules} and r.id=any(${ids}::uuid[])
    and r.created_at>=p.changed_at) affected
   from configuration_plans p join rule_versions rv on rv.space=p.space and rv.rev::text=p.body#>>'{base,rules}'
   where p.space=${s} and p.stage='published' and p.author=${viewer} and p.body?'insight'
   and p.body#>>'{report,ruleRev}'=${String(ctx.base.rules)} and p.body#>>'{base,flow}'=${c.version}
   order by p.changed_at desc limit 1`
    if (plan)
      outcome = {
        id: plan.id,
        previous: plan.rev,
        ...followUp(
          samples.filter((_, i) => plan.affected.includes(archive[i].id)),
          ctx.catalog.model,
          plan.program,
          ctx.program,
        ),
      }
  }
  return { stamp, metrics, ruleRev: ctx.base.rules, outcome }
}

const advice = z.strictObject({
  focus: z.enum(['rules', 'review', 'rate', 'money']),
  hypothesis: z.string().trim().min(3).max(160),
  next: z.string().trim().min(3).max(140),
})
type Advice = {
  display?: Presentation
  value: z.infer<typeof advice>
  receipt: { model: string; tokens: number; elapsed: number; kind: string }
}
const cache = new Map<string, { until: number; task: Promise<Advice | null> }>()
const instruction = [
  '你是企业经营分析员。仅根据提供的匿名汇总分析，给出最需要核实的一项原因假设和具体建议。返回单个 JSON，字段 focus 选 rules、review、rate、money，hypothesis 和 next 各不超过 120 个字符。',
  'O04 退货物流、O09 退款到账、R12 成本分摊。needs 是历史补证数，visited 是经过数，reasons 依次为物流不匹配、实退与申请不符、成本暂估。rejected 为退回，slow 为审核超时，rework 为重复处理压力。',
  'conflicts 是当前硬冲突数。missed 与 extra 是当前规则比历史少、多触发的次数，不是硬冲突。changed 是初始成本与签收经营贡献偏差案卷数，mismatch 为签收公式核对异常。不能把偏差金额称作收益。演练的退回可能由测试造成。',
  '只写可核实的假设和下一步，不虚构因果、金额、时长或执行结果，不要复述数字，不建议直接取消审核、放宽标准或自动发布。',
].join('\n')
// A cold dashboard may render twice. Share only de-identified model advice, never grants or cases.
export async function explain(
  snap: Pick<Awaited<ReturnType<typeof snapshot>>, 'stamp' | 'metrics' | 'ruleRev'>,
  send: typeof fetch,
) {
  const configured = provider()
  const { stats, money } = snap.metrics
  if (
    !configured ||
    !(
      money.changed ||
      money.mismatch ||
      stats.some((t) => t.high || t.conflicts.length || t.review.slow || t.review.rework || t.extra || t.missed)
    )
  )
    return null
  const key = fingerprint([configured.kind, configured.model, responseLanguage(), snap.stamp])
  const prior = cache.get(key)
  if (prior && prior.until > Date.now()) return prior.task
  const payload = JSON.stringify({
    stats: stats.map(({ conflicts, ...t }) => ({ ...t, conflicts: conflicts.length })),
    money: { compared: money.compared, changed: money.changed, lower: money.lower, mismatch: money.mismatch },
  })
  const task = askModel(instruction, payload, advice, send, 'dialogue').catch(() => null)
  if (cache.size >= 48) cache.delete(cache.keys().next().value!)
  const entry = { until: Date.now() + 3600000, task }
  cache.set(key, entry)
  const result = await task
  if (!result) entry.until = Date.now() + 120000
  return result
}
export type InsightReport = Awaited<ReturnType<typeof snapshot>> & { advice: Advice | null; aiEnabled: boolean }
export type Decision = {
  stamp: string
  metrics: Omit<Metrics, 'options'>
  option: Option
  advice: Advice | null
}

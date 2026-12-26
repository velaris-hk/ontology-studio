import { z } from 'zod'
import type { Brief } from '../examples/optimization.ts'
import type { Report, Governance } from '../examples/governance.ts'
import { audit, type DB } from './db.ts'
import type { Identity } from './knowledge-signals.ts'
import { ensure } from './shared.ts'
import { fingerprint } from './implementation.ts'
import { askModel, modelReady } from './model-gateway.ts'
import { impactRows, recurringCheck } from './knowledge-impact.ts'
import type { Observation } from './knowledge-analytics.ts'
import { performance } from './optimization.ts'

const stamp = z.string().regex(/^[a-f0-9]{64}$/)
export const planningActions = [
  z.strictObject({
    action: z.literal('planExperiments'),
    cursor: stamp,
    keys: z
      .array(stamp)
      .min(1)
      .max(4)
      .refine((list) => new Set(list).size === list.length),
  }),
  z.strictObject({ action: z.literal('dismissExperiment'), cursor: stamp, key: stamp }),
] as const
const phrases = {
  check: '提交前按原案逐项核对凭证，标出已确认的字段后再送审。',
  compare: '送审前交叉核对原案与凭证，发现差异先标注对应字段和依据。',
  handoff: '退回后逐项标注更正字段及依据，重新提交前对照退回意见复核。',
}
const tactic = z.enum(['check', 'compare', 'handoff'])
type Plan = { key: string; tactic: keyof typeof phrases; source: 'model' | 'local' }

function recommendScope(r: Report) {
  const options = r.options
  if (
    !options ||
    !r.scenario ||
    !r.canPropose ||
    r.findings.some((i) => ['duplicate', 'expiring', 'conflict'].includes(i.kind))
  )
    return
  const last = r.pastTrials?.[0]?.plan
  // Never broaden an earlier scope just because a directory entry has disappeared.
  if (
    last &&
    (last.orgVersion !== options.version ||
      (last.post && !options.posts.some((p) => p.id === last.post)) ||
      (last.unit && !options.units.some((u) => u.id === last.unit)) ||
      (last.profile && !options.profiles.includes(last.profile)))
  )
    return
  return {
    unit: last?.unit ?? '',
    post: last?.post ?? '',
    profile: last?.profile || (options.profiles.includes('operator') ? 'operator' : options.profiles[0]),
    scenario: r.scenario,
    orgVersion: options.version,
    percent: Math.min(last?.percent ?? 20, 20),
    minimum: Math.max(last?.minimum ?? 10, 10),
    limit: last?.limit ?? 10,
  }
}

// Compare two equal windows within a single unexposed edition. Require both entries
// to deteriorate so that switching entry mix alone cannot trigger a proposal.
export function contributionDrop(rows: ReturnType<typeof impactRows>, now: number) {
  const half = 15 * 86400000
  return (['native', 'agent'] as const).every((entry) => {
    const list = rows.filter((x) => x.entry === entry && x.closed! >= now - 2 * half && x.closed! <= now)
    const prev = list.filter((x) => x.closed! < now - half)
    const next = list.filter((x) => x.closed! >= now - half)
    if (prev.length < 5 || next.length < 5) return false
    const avg = (items: typeof list) => items.reduce((n, r) => n + r.trace.contribution!, 0) / items.length
    const a = avg(prev),
      b = avg(next)
    return a !== 0 && a - b >= Math.abs(a) * 0.1
  })
}

export async function operations(tx: DB, who: Identity, reports: Report[], samples: Observation[]) {
  const active = new Set(reports.map((r) => r.id))
  const rows = samples.filter((x) => active.has(x.lesson_id))
  const ops = performance(reports, rows)
  const month = ops.windows.find((p) => p.days === 30)!
  const cases = impactRows(rows).filter((x) => x.closed! >= Date.parse(ops.asOf) - 30 * 86400000)
  const candidates = reports
    .flatMap((r) => {
      const scope = recommendScope(r)
      if (!scope) return []
      const signed = cases.filter((x) => x.lesson_id === r.id && x.revision === r.revision && !x.trial_id)
      const rework = signed.filter((x) => x.rework).length
      const trigger = contributionDrop(signed, Date.parse(ops.asOf)) ? 'contribution' : 'rework'
      if (trigger === 'rework' && (rework < 2 || rework / signed.length < 0.2)) return []
      const shared = month.shared.filter((x) => x.scenarios.includes(scope.scenario)).length
      const check = recurringCheck(signed, r.guidance)
      const key = fingerprint([
        r.token,
        scope,
        shared,
        check,
        trigger,
        signed.map((x) => [x.trace.key, x.rework, x.trace.contribution]),
      ])
      const brief: Brief = { key, id: r.id, cases: signed.length, rework, shared, scope, trigger }
      return [{ brief, r, check }]
    })
    .sort((a, b) => b.brief.rework - a.brief.rework)
  if (!candidates.length) return ops
  const { space, issuer } = who
  const saved = await tx`select b.*, c.id as submitted from optimization_briefs b left join lesson_changes c
  on (c.space,c.issuer,c.lesson_id,c.brief)=(b.space,b.issuer,b.lesson_id,b.snapshot)
  where b.space=${space} and b.issuer=${issuer} and b.snapshot in ${tx(candidates.map((x) => x.brief.key))}`
  for (const { brief, r, check } of candidates) {
    const record = saved.find((x) => x.snapshot === brief.key && x.lesson_id === r.id)
    if (record?.submitted || record?.dismissed_by) continue
    const options = [check, ...Object.values(phrases)].filter(
      (x) =>
        x &&
        !r.guidance.includes(x) &&
        r.guidance.length + x.length < 500 &&
        r.guidance + ' ' + x !== r.revisionDraft,
    )
    if (!options.length) continue
    if (record) {
      const selected =
        record.tactic === 'check' && check ? check : phrases[record.tactic as keyof typeof phrases]
      const line = options.includes(selected) ? selected : options[0]
      brief.draft = {
        source: record.source,
        wording: r.guidance + ' ' + line,
        reason:
          brief.trigger === 'contribution'
            ? '本版近 15 天两个入口的平均每案经营贡献均比前 15 天下降至少 10%。试用前置核对，观察每案贡献和返工变化。'
            : '近 30 天本版 ' +
              brief.cases +
              ' 个签收案件中有 ' +
              brief.rework +
              ' 个返工。试验能否减少退回，观察经营贡献和复核次数。',
      }
    }
    ops.briefs.push(brief)
  }
  return ops
}

export function selection(g: Governance | undefined, keys: string[]) {
  return keys.map((key) => {
    const b = g?.operations.briefs.find((b) => b.key === key)
    const report = g?.reports.find((r) => r.id === b?.id)
    ensure(b && report?.canPropose, '当前范围没有这项优化机会，或试用依据已变化', 403)
    return { brief: b, report }
  })
}
export async function planExperiments(
  g: Governance | undefined,
  keys: string[],
  send: typeof fetch,
): Promise<Plan[]> {
  const items = selection(g, keys).filter((x) => !x.brief.draft)
  if (!items.length) return []
  const fallback = () =>
    items.map(({ brief: b }) => ({
      key: b.key,
      tactic: b.shared ? ('compare' as const) : ('check' as const),
      source: 'local' as const,
    }))
  if (!modelReady()) return fallback()
  const signals = items.map(({ brief: b, report: r }, index) => ({
    index,
    cases: b.cases,
    rework: b.rework,
    sharedSteps: b.shared,
    signal: b.trigger,
    last: r.pastTrials?.[0]?.state ?? 'none',
    topic: /退款|到账/.test(r.title)
      ? '退款到账'
      : /物流|运单/.test(r.title)
        ? '退货物流'
        : /费用|成本|分摊/.test(r.title)
          ? '成本分摊'
          : '业务办理',
  }))
  try {
    const { value } = await askModel(
      '为反复退回（rework）或两个入口经营贡献均下滑（contribution）的业务提出可验证的小范围对照实验。优先减少返工并保护下游经营贡献。check 代表提交前逐项检查，compare 代表交叉比对原件，handoff 代表退回后交接复核。若上次试用回滚注意再次变更的风险。只能返回 JSON {"items":[{"index":0,"tactic":"compare"}]}，逐项返回不同的 index，不得增加字段。',
      JSON.stringify(signals),
      z.strictObject({
        items: z
          .array(
            z.strictObject({
              index: z
                .number()
                .int()
                .min(0)
                .max(items.length - 1),
              tactic,
            }),
          )
          .length(items.length),
      }),
      send,
    )
    if (new Set(value.items.map((x) => x.index)).size !== items.length) return fallback()
    return value.items.map((item) => ({
      key: items[item.index].brief.key,
      tactic: item.tactic,
      source: 'model',
    }))
  } catch {
    return fallback()
  }
}

export async function recordPlans(
  tx: DB,
  who: Identity,
  actor: string,
  g: Governance | undefined,
  plans: Plan[],
) {
  const { space, issuer } = who
  for (const plan of plans) {
    const [{ report: r }] = selection(g, [plan.key])
    const [row] =
      await tx`insert into optimization_briefs(space,issuer,lesson_id,snapshot,revision,tactic,source)
  values(${space},${issuer},${r.id},${plan.key},${r.revision},${plan.tactic},${plan.source}) on conflict do nothing returning snapshot`
    if (row)
      await audit(tx, space, actor, '生成优化实验草案', r.id, { source: plan.source, snapshot: plan.key })
  }
}
export async function dismiss(tx: DB, who: Identity, actor: string, g: Governance | undefined, key: string) {
  const [{ brief }] = selection(g, [key])
  ensure(brief.draft, '请先核对生成的实验草案')
  const [row] = await tx`update optimization_briefs set dismissed_by=${who.member},dismissed_at=now()
 where space=${who.space} and issuer=${who.issuer} and lesson_id=${brief.id} and snapshot=${key} and dismissed_at is null returning snapshot`
  ensure(row, '这个实验草案已处理')
  await audit(tx, who.space, actor, '暂不试用', brief.id, { snapshot: key })
}

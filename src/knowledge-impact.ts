import { knownFields } from '../examples/domain-language.ts'
import { z } from 'zod'
import { askModel } from './model-gateway.ts'
import { assertSafe, fingerprint } from './implementation.ts'
import { ensure } from './shared.ts'
import type { Assumptions, Impact, Estimate, Measures, FollowUp } from '../examples/knowledge-impact.ts'
import type { Observation } from './knowledge-analytics.ts'

export const settingsSchema = z.strictObject({
  prevention: z.number().int().min(0).max(100),
  checkSeconds: z.number().int().min(0).max(86400),
  unitCostFen: z.number().int().min(0).max(100000000).nullable(),
})

export type ReviewEvent = { at: number; decisionAt: number; rejected: boolean; reason: string }
export type ImpactTrace = {
  key: string
  elapsedMs: number
  contribution: number | null
  synthetic: boolean
  ruleMatches: boolean
  checks: ReviewEvent[]
}
type Sample = { entry: Observation['entry']; trace: ImpactTrace }
const clauses = (text: string) =>
  text
    .normalize('NFKC')
    .split(/[。;!\n]/)
    .map((s) => s.trim())
// Recognize an affirmative check before submission. A mention of the field alone is insufficient.
function checks(text: string) {
  const found = new Set<string>()
  for (const sentence of clauses(text)) {
    if (/无需|无须|取消|省略|跳过|禁止|免于|可免|例外|除外|以外|是否|[?或不未]/.test(sentence)) continue
    const action = sentence.match(
      /(?:提交前|送审前|上报前|初审前|事前|预审时)[^，,]{0,12}?(?:复核|核对|校验|查验|检查)([^，,]{1,80})/,
    )
    if (!action) continue
    const body = action[1]
    for (const field of knownFields) if (body.includes(field)) found.add(field)
    for (const match of body.matchAll(/「([\p{L}\p{N}_]{2,18})」/gu)) found.add(match[1])
  }
  return [...found].sort()
}
function usable(row: Observation): row is Observation & { trace: ImpactTrace } {
  const t = row.trace
  return (
    row.state === 'accepted' &&
    !row.invalid &&
    row.resolved &&
    !!t &&
    t.ruleMatches &&
    Number.isSafeInteger(t.contribution) &&
    Number.isFinite(t.elapsedMs) &&
    t.elapsedMs >= 0 &&
    t.checks.length > 0 &&
    !t.checks.at(-1)!.rejected &&
    t.checks.every(
      (c, i) =>
        Number.isFinite(c.at) &&
        Number.isFinite(c.decisionAt) &&
        c.at >= 0 &&
        c.decisionAt >= c.at &&
        c.decisionAt <= t.elapsedMs &&
        (!i || c.at >= t.checks[i - 1].decisionAt),
    )
  )
}
export function impactRows(rows: Observation[]) {
  const eligible = rows.filter(usable)
  // The current run contract is synthetic. Never pool a production population with rehearsal history.
  return eligible.some((r) => !r.trace.synthetic) ? eligible.filter((r) => !r.trace.synthetic) : eligible
}

// Every rejected cycle has an observable cost in reviews and elapsed time. Remove only a
// documented rejection that the newly introduced check could have caught before submission.
function returnedFields(reason: string) {
  const fields: string[] = []
  for (const part of reason
    .normalize('NFKC')
    .split(/[,。;!\n]/)
    .map((s) => s.trim())) {
    if (!part || /^(?:演练|试点|请补交|请退回补交|请补齐|退回补交|请重新提交)$/.test(part)) continue
    const issue = /^(?:未核对|漏填|缺少|未填写|缺失|未校验)(.+)$/.exec(part)
    // An unclassified second cause may still require a new review.
    if (!issue) return []
    for (const field of issue[1].split(/、|及|和|与/)) {
      const name = field.trim().replace(/^「(.+)」$/, '$1')
      if (!/^[\p{L}\p{N}_]{2,18}$/u.test(name)) return []
      fields.push(name)
    }
  }
  return fields
}

// Only suggest known field names repeated across cases. Never copy a review note into shared wording.
export function recurringCheck(rows: Observation[], original: string) {
  const existing = checks(original)
  const counts = new Map<string, number>()
  for (const { trace } of impactRows(rows)) {
    const fields = new Set(trace.checks.flatMap((c) => (c.rejected ? returnedFields(c.reason) : [])))
    for (const f of fields)
      if (knownFields.includes(f) && !existing.includes(f)) counts.set(f, (counts.get(f) ?? 0) + 1)
  }
  const repeated = [...counts]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([field]) => field)
  return repeated.length ? '提交前逐项核对' + repeated.join('、') + '并留存核对记录。' : ''
}
const round = (x: number) => Math.round(x * 1000) / 1000
function metrics(
  n: number,
  rework: number,
  ms: number,
  reviews: number,
  contribution: number,
  fee: number | null,
): Measures {
  return {
    cases: n,
    reworkPct: n ? round((rework * 100) / n) : null,
    seconds: n ? round(ms / n / 1000) : null,
    reviews: n ? round(reviews / n) : null,
    costFen: n && fee !== null ? round((reviews * fee) / n) : null,
    contributionFen: n ? round(contribution / n) : null,
  }
}
function estimate(rows: Sample[], settings: Assumptions, added: string[]): Estimate {
  let returns = 0,
    elapsed = 0,
    reviews = 0,
    contribution = 0,
    savedMs = 0,
    savedReviews = 0,
    covered = 0
  for (const { trace: t } of rows) {
    elapsed += t.elapsedMs
    contribution += t.contribution!
    reviews += t.checks.length
    let returned = 0,
      addressed = 0
    for (const [i, c] of t.checks.entries()) {
      if (!c.rejected) continue
      returned++
      const fields = returnedFields(c.reason)
      if (!fields.length || !fields.every((f) => added.includes(f))) continue
      addressed++
      savedReviews++
      savedMs += t.checks[i + 1].at - c.at
    }
    if (returned) returns++
    if (returned && returned === addressed) covered++
  }
  const n = rows.length,
    p = settings.prevention / 100
  const before = metrics(n, returns, elapsed, reviews, contribution, settings.unitCostFen)
  const projected = metrics(
    n,
    returns - p * covered,
    elapsed + n * settings.checkSeconds * 1000 - p * savedMs,
    reviews - p * savedReviews,
    contribution,
    settings.unitCostFen,
  )
  return { before, projected, covered }
}

export function replayImpact(
  rows: Observation[],
  edition: number,
  token: string,
  original: string,
  wording: string,
  settings: Assumptions,
): Impact {
  const cohort = impactRows(rows)
  const old = checks(original),
    next = checks(wording)
  const added = next.filter((x) => !old.includes(x)),
    removed = old.filter((x) => !next.includes(x))
  const estimateFor = (entry: Observation['entry']) =>
    estimate(
      cohort.filter((x) => x.entry === entry),
      settings,
      added,
    )
  const all = estimate(cohort, settings, added)
  const { before, projected } = all
  const suggestions: string[] = []
  if (!before.cases) suggestions.push('没有可比的已签收案件。请核对原始依据，积累同版本的双入口样本后再评估。')
  else {
    if (!added.length) suggestions.push('没有识别到新增的送审前检查。请明确写出提交前要核对的字段。')
    else if (!all.covered)
      suggestions.push('新增检查未覆盖任一案件的全部退回原因。请核对退回意见，不要预设返工率下降。')
    else
      suggestions.push('先试行' + added.join('、') + '核对，记录仍需补交的原因，分别看工作流和 Agent 的变化。')
    if (projected.seconds! > before.seconds!)
      suggestions.push('预计新增检查耗时超过减少的返工时间，可先缩小检查范围。')
    if (before.cases < 10) suggestions.push('样本不足 10 案，建议先小范围观察。')
  }
  if (removed.length) suggestions.push('拟删除的检查可能引入新风险，未估算由此新增的返工。请单独复核。')
  const data = {
    edition,
    settings,
    added,
    removed,
    ...all,
    byEntry: { native: estimateFor('native'), agent: estimateFor('agent') },
    synthetic: !!cohort.length && cohort.every((r) => r.trace.synthetic),
    excluded: rows.length - cohort.length,
    suggestions,
  }
  return {
    ...data,
    stamp: fingerprint(['knowledge-impact-v1', token, original, wording, data, rows.map((r) => r.trace)]),
  }
}

export function observedMeasures(rows: Observation[], fee: number | null) {
  return estimate(impactRows(rows), { prevention: 0, checkSeconds: 0, unitCostFen: fee }, []).before
}

export function trackImpact(rows: Observation[], forecast: Impact): FollowUp {
  const cohort = impactRows(rows).filter(
    (r) => !forecast.before.cases || forecast.synthetic === r.trace.synthetic,
  )
  const observed = (list: Sample[]) => estimate(list, forecast.settings, []).before
  const actual = observed(cohort),
    p = forecast.projected
  const alerts: string[] = []
  if (actual.cases && p.cases) {
    if (actual.reworkPct! > p.reworkPct!) alerts.push('返工率高于预计')
    if (actual.seconds! > p.seconds!) alerts.push('处理时间长于预计')
    if (actual.reviews! > p.reviews!)
      alerts.push(
        actual.costFen !== null && actual.costFen > p.costFen! ? '审核成本高于预计' : '审核次数高于预计',
      )
    if (actual.contributionFen! < p.contributionFen!) alerts.push('经营贡献低于原案均值')
  }
  const byEntry = {
    native: observed(cohort.filter((x) => x.entry === 'native')),
    agent: observed(cohort.filter((x) => x.entry === 'agent')),
  }
  const next = !actual.cases
    ? '等待新版案件签收后自动更新。'
    : !p.cases
      ? '暂无旧版基准，继续积累新版样本。'
      : alerts.length
        ? '核对未改善案件的退回原因、入口构成和处理时段，再调整修订假设。'
        : '继续按相同口径跟踪，不把样本变化归因于知识修订。'
  return { forecast, actual, byEntry, excluded: rows.length - cohort.length, alerts, next }
}

// Only coarse, fixed signals and counts leave the tenant. The model cannot set any numeric estimate.
export async function recommendImpact(i: Impact, send: typeof fetch) {
  return (await impactAdvice(i, send)).advice
}
export async function impactAdvice(i: Impact, send: typeof fetch) {
  const { before: b, projected: p } = i
  ensure(b.cases, '暂无历史样本')
  const direction = (a: number | null, c: number | null) =>
    a === null || c === null ? '未知' : a === c ? '不变' : a < c ? '上升' : '下降'
  const body = {
    samples: b.cases,
    native: i.byEntry.native.before.cases,
    agent: i.byEntry.agent.before.cases,
    covered: i.covered,
    newChecks: i.added.length,
    removed: i.removed.length,
    rework: direction(b.reworkPct, p.reworkPct),
    time: direction(b.seconds, p.seconds),
    cost: direction(b.costFen, p.costFen),
    contribution: '保持原案签收值',
    smallSample: b.cases < 10,
  }
  const { value, display } = await askModel(
    '你是业务审核助手。根据历史案件回放的覆盖情况和指标变化方向，提出一条发布前优化建议和一个发布后观察点。只是情景假设，不得推断因果、编造数据、金额或业务字段，不得代替审核。只返回 JSON {"advice":"建议"}，限 100 字。',
    JSON.stringify(body),
    z.strictObject({ advice: z.string().trim().min(6).max(120) }),
    send,
    'dialogue',
  )
  assertSafe({ value, display })
  return { advice: value.advice, ...(display?.advice ? { display: display.advice } : {}) }
}

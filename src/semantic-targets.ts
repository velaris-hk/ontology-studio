import {
  indicators,
  isQuality,
  type Indicator,
  type Spec,
  type Reading,
  type Target,
} from '../examples/semantic-goals.ts'
import type { Effect, Health } from '../examples/semantic-operations.ts'
import type { Identity } from './knowledge-signals.ts'
import type { DB } from './db.ts'
import { health } from './semantic-health.ts'
import { effects } from './semantic-outcomes.ts'
import { ensure } from './shared.ts'

const vocabulary: Record<Indicator, RegExp> = {
  coverage: /(?:语义|识别|查询|匹配)覆盖率|(?:recognition |query |semantic )?coverage\b/gi,
  accuracy: /(?:识别|匹配|语义)?准确率|(?:recognition |matching |semantic )?accuracy\b/gi,
  recall: /(?:知识)?召回率|(?:knowledge )?recall\b/gi,
  completion: /案件完成率|结案率|(?:case )?completion rate\b/gi,
  rework: /返工率|rework rate\b/gi,
  contribution:
    /(?:平均每案|每案|平均)?经营贡献|每案贡献|(?:mean |average |per-case )?contribution(?: per case)?\b/gi,
  time: /(?:平均)?(?:处理|办理)(?:用时|时长|时间)|(?:mean |average )?(?:handling|processing) time\b/gi,
  publication: /关联发布率|(?:link|relationship) publication rate\b/gi,
}

export async function measure(tx: DB, w: Identity, spec: Spec, window?: { start: Date; end: Date }) {
  const q = await health(tx, w, window)
  const linked = spec.targets.some((t) => !isQuality(t.metric)) ? await effects(tx, w, window ?? null) : []
  return { readings: readings(spec, q, linked), signals: q.signals, linked }
}
export function readings(spec: Spec, q: Health, linked: Effect[]): Reading[] {
  const runs = linked.filter((e) => e.kind === 'run' && e.synthetic === spec.simulation)
  const sum = (key: 'rework' | 'closed' | 'total' | 'elapsedMs' | 'contribution' | 'amountCount') =>
    runs.reduce((n, e) => n + e[key], 0)
  const links = linked.filter((e) => e.kind === 'link' && !e.synthetic)
  const c = q.total
  const values: Record<Indicator, [number, number]> = {
    accuracy: [c.correct * 100, c.labeled],
    coverage: [c.resolved * 100, c.total],
    recall: [c.retrieved * 100, c.relevant],
    completion: [sum('closed') * 100, sum('total')],
    rework: [sum('rework') * 100, sum('closed')],
    time: [sum('elapsedMs') / 60000, sum('closed')],
    contribution: [sum('contribution') / 100, sum('amountCount')],
    publication: [links.reduce((n, e) => n + e.closed, 0) * 100, links.reduce((n, e) => n + e.total, 0)],
  }
  return spec.targets.map((t) => {
    const [num, samples] = values[t.metric]
    const value = samples ? num / samples : null
    const gap = value === null ? null : Math.max(0, (t.value - value) * (indicators[t.metric].up ? 1 : -1))
    return { metric: t.metric, value, samples, gap }
  })
}

const units = '请写清指标、方向和单位，例如识别准确率达到 95%，每案经营贡献至少 120 元。'
const schedule = '请用 1 至 365 天设定期限，按每天、每周或每月复盘。'
const conflict = '同一指标请只设一个目标，并核对升降方向。'
type Change = { metric: Indicator; value: number; offset?: 'relative' | 'points' | 'amount' }
export function parseTargets(input: string): {
  changes: Change[]
  days: number
  reportDays: number
  simulation: boolean
  requested?: Spec['hours']
} {
  let s = input.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  ensure(
    !/(?:每季|季度|年内|月底|年底|下月|本周|本月|quarterly|annually|next month|\d{4}-\d{1,2}-\d{1,2})/.test(s),
    schedule,
  )
  const checks: number[] = []
  s = s.replace(
    /每\s*(\d+)\s*(?:个)?小时\s*(?:自动)?(?:巡检|检查|追踪|跟踪)|(?:check|inspect|monitor|track) every (\d+) hours?|每[天日]\s*(?:巡检|检查|跟踪|追踪)|(?:check|inspect|monitor|track) daily|daily (?:checks?|inspections?)/g,
    (_, a, b) => {
      checks.push(Number(a || b || 24))
      return ' '
    },
  )
  const requested = checks.at(0)
  ensure(
    checks.length <= 1 && (requested === undefined || requested === 1 || requested === 6 || requested === 24),
    '巡检间隔可选 1、6 或 24 小时。',
  )
  const periods: number[] = []
  s = s.replace(
    /每\s*(\d+)\s*天\s*(?:生成)?(?:复盘|报告)|(?:recap|report|review)s? every (\d+) days?/g,
    (_, a, b) => {
      periods.push(Number(a || b))
      return ' '
    },
  )
  s = s.replace(
    /每日(?:生成)?(?:复盘|报告)|每天\s*(?:生成)?(?:复盘|报告)|日报|每周|周报|每月|月报|(?:daily|weekly|monthly)(?: (?:reports?|recaps?|reviews?))?|(?:report|review|recap) (?:daily|weekly|monthly)/g,
    (v) => {
      periods.push(/月|month/.test(v) ? 30 : /周|week/.test(v) ? 7 : 1)
      return ' '
    },
  )
  const horizons: number[] = []
  s = s.replace(/(\d+)\s*(天|周|days?\b|weeks?\b)/g, (_, a, b) => {
    horizons.push(Number(a) * (/周|week/.test(b) ? 7 : 1))
    return ' '
  })
  const days = horizons[0] ?? 30,
    reportDays = periods[0] ?? 7
  ensure(
    periods.length <= 1 &&
      horizons.length <= 1 &&
      days >= 1 &&
      days <= 365 &&
      reportDays >= 1 &&
      reportDays <= 90,
    schedule,
  )
  const simulation = /演练|模拟数据|synthetic|simulation|rehearsal|demo cases/.test(s)
  ensure(
    !simulation || !/(?:实际|真实|正式|生产|real cases|production|live cases)/.test(s),
    '请分别设置演练或正式业务目标。',
  )
  const changes: Change[] = []
  for (const key of Object.keys(vocabulary) as Indicator[]) s = s.replace(vocabulary[key], () => `@${key}@`)
  const pieces = s.split(/@([a-z]+)@/)
  const metrics = new Set<Indicator>()
  const leftover = (text: string) => ensure(!/\d|[%¥]|百分点|percentage points|(?:^|\s)pp\b/.test(text), units)
  leftover(pieces[0])
  for (let i = 1; i < pieces.length; i += 2) {
    const metric = pieces[i] as Indicator
    ensure(Object.hasOwn(indicators, metric) && !metrics.has(metric), conflict)
    const segment = pieces[i + 1].trim()
    const n = segment.match(
      /^(?:目标|目标值|target)?\s*(降至|降到|降低到|降低至|降低|下降|减少|缩短至|缩短到|缩短|不超过|控制在|至多|提升到|提升至|提高至|提高到|提高|提升|增长|增加|达到|保持在|稳定在|至少|不低于|为|<=|>=|≤|≥|:|to at least|at least|at most|no more than|no less than|to|of|by|under|above|below|=)?\s*(¥|cny |rmb )?\s*(-?\d+(?:\.\d+)?)\s*(%|个百分点|percentage points?|pp\b|分钟|小时|秒|元|cny\b|yuan\b|rmb\b|minutes?|mins?\b|hours?|seconds?)?/i,
    )
    ensure(n, units)
    leftover(segment.slice(n[0].length))
    const [, verb, prefix, raw, suffix] = n
    const unit = suffix || prefix?.trim()
    ensure(unit, units)
    const meta = indicators[metric]
    const prior = pieces[i - 1]
      .split(/[,.;，。]| and |和/)
      .at(-1)!
      .trim()
    const lower =
      /^(降至|降到|降低到|降低至|降低|下降|减少|缩短至|缩短到|缩短|不超过|控制在|至多|<=|≤|at most|no more than|under|below)$/.test(
        verb,
      ) || /\b(reduce|cut|lower|decrease|shorten)(?: the)?$/.test(prior)
    const higher =
      /^(提升到|提升至|提高至|提高到|提高|提升|增加|增长|至少|不低于|>=|≥|at least|no less than|to at least|above)$/.test(
        verb,
      ) || /\b(increase|raise|improve|grow)(?: the)?$/.test(prior)
    ensure(!(meta.up ? lower : higher), conflict)
    const relative = /^(提高|提升|增加|增长|降低|下降|减少|缩短|by)$/.test(verb)
    const points = /百分点|percentage points|^pp$/.test(unit)
    const currency = /元|¥|cny|yuan|rmb/.test(unit)
    const minute = /分钟|min|小时|hour|秒|second/.test(unit)
    ensure(
      (!prefix || currency) &&
        ((meta.unit === '%' && (unit === '%' || points)) ||
          (meta.unit === 'CNY' && currency) ||
          (meta.unit === 'min' && minute) ||
          (relative && unit === '%')),
      units,
    )
    const value = Number(raw) * (/小时|hour/.test(unit) ? 60 : /秒|second/.test(unit) ? 1 / 60 : 1)
    ensure(
      Number.isFinite(value) &&
        value <= 1e9 &&
        value >= 0 &&
        (!relative || value > 0) &&
        (!(points || unit === '%') || value <= 100),
      units,
    )
    changes.push({
      metric,
      value,
      offset: points ? 'points' : relative ? (unit === '%' ? 'relative' : 'amount') : undefined,
    })
    metrics.add(metric)
  }
  ensure(changes.length > 0 && changes.length <= 5, units)
  ensure(!simulation || !metrics.has('publication'), '关联发布率只统计已关联的业务变更。')
  return { changes, days, reportDays, simulation, requested }
}

export async function makeProposal(
  tx: DB,
  w: Identity,
  question: string,
  existing: Spec['hours'] | undefined,
  personal: boolean,
) {
  ensure(!question.includes('@'), units)
  const { changes, requested, ...period } = parseTargets(question)
  ensure(
    !existing || !requested || existing === requested,
    '已有巡检在执行，请沿用当前频率，或先暂停再设定新频率。',
  )
  const hours = existing ?? requested ?? 6
  const spec: Spec = {
    ...period,
    hours,
    personal,
    targets: changes.map(({ metric, value }) => ({ metric, value })),
  }
  const { readings: base } = await measure(tx, w, spec)
  const targets: Target[] = changes.map(({ metric, value, offset }, i) => {
    if (!offset) return { metric, value }
    const start = base[i].value
    ensure(start != null && (offset !== 'relative' || start > 0), '缺少可用基线，请先设定带单位的绝对目标。')
    const goal =
      start + (indicators[metric].up ? 1 : -1) * (offset === 'relative' ? (start * value) / 100 : value)
    ensure(goal >= 0 && (indicators[metric].unit !== '%' || goal <= 100), units)
    return { metric, value: Number(goal.toFixed(6)) }
  })
  spec.targets = targets
  const baseline = base.map((r, i) => ({
    ...r,
    gap:
      r.value == null ? null : Math.max(0, (targets[i].value - r.value) * (indicators[r.metric].up ? 1 : -1)),
  }))
  return { spec, baseline }
}

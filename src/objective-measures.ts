import {
  metrics,
  displayMetric,
  targetLabel,
  type GoalSpec,
  type Metric,
  type Reading,
  type Recap,
  type Result,
} from '../examples/objectives.ts'
import { Problem, ensure } from './shared.ts'

const terms: Record<Metric, RegExp> = {
  links: /关联覆盖率|关系覆盖率|关联完整率/,
  evidence: /资料覆盖率|证据覆盖率/,
  fields: /字段完整率|属性完整率/,
  rework: /返工率|退回率/,
  time: /(?:平均|每案)?(?:处理|办理)时长/,
  contribution: /每案(?:经营)?贡献|平均经营贡献/,
}
export const day = 86400000
export const objectiveIntent = (q: string) =>
  Object.values(terms).some((r) => r.test(q)) || /设定|制定|新建|创建/.test(q)
export function request(q: string) {
  const text = q.normalize('NFKC').replaceAll(/\s/g, '')
  const protect = /(?:保持|保证|确保)?(?:每案)?(?:经营)?贡献(?:不下降|不降低|不降|不减少)/.test(text)
  const line = text.replace(/(?:保持|保证|确保)?(?:每案)?(?:经营)?贡献(?:不下降|不降低|不降|不减少)/g, '')
  const match = (Object.keys(terms) as Metric[]).filter((k) => terms[k].test(line))
  ensure(match.length === 1, '请指定一个指标，例如“30 天内将关联覆盖率提升至 95%”。')
  const metric = match[0],
    m = metrics[metric]
  ensure(
    !protect || (m.source === 'cases' && metric !== 'contribution'),
    '请将经营贡献保护条件用于返工率或处理时长。',
  )
  const tail = line.split(terms[metric])[1]
  const parts = tail.match(
    /^(?:目标)?(?:在\d+天内)?(降至|降到|降低到|降低|下降|减少|缩短至|缩短|不超过|控制在|至多|提升到|提升至|提高至|提高到|提高|提升|增加|达到|至少|不低于|为|<=|>=|≤|≥|:)?(-?\d+(?:\.\d+)?)(%|分钟|小时|秒|元|个百分点)/,
  )
  ensure(
    parts && !/\d+(?:\.\d+)?(?:%|分钟|元|个百分点)/.test(tail.slice(parts[0].length)),
    '目标是多少？请写明数值和单位，例如“返工率降至 10%”或“处理时长缩短 20%”。',
  )
  const [, verb, raw, unit] = parts
  const lower = /^(?:降至|降到|降低到|降低|下降|减少|缩短至|缩短|不超过|至多|<=|≤)$/.test(verb)
  const upper = /^(?:提升到|提升至|提高至|提高到|提高|提升|增加|至少|不低于|>=|≥)$/.test(verb)
  ensure(!(m.direction === 1 ? lower : upper), '目标方向和指标不一致，请核对升降方向。')
  const relative = /^(?:降低|下降|减少|缩短|提高|提升|增加)$/.test(verb)
  ensure(
    unit === m.unit ||
      (relative && (unit === '%' || (unit === '个百分点' && m.unit === '%'))) ||
      (metric === 'time' && (unit === '秒' || unit === '小时')),
    '请用' + m.unit + '指定目标值。',
  )
  const value = Number(raw) * (unit === '秒' ? 1 / 60 : unit === '小时' ? 60 : 1)
  ensure(
    Number.isFinite(value) &&
      Math.abs(value) <= 1e9 &&
      (!relative || value > 0) &&
      (!(relative && unit === '%') || value <= 100),
    '请核对目标数值。',
  )
  const weeks = /(\d+)周(?:内|将|把|达到)/.exec(text)
  const days = Number(text.replace(/每\d+天/g, '').match(/(\d+)天/)?.[1] ?? (weeks ? Number(weeks[1]) * 7 : 30))
  const hours = Number(text.match(/每(\d+)小时/)?.[1] ?? (/每小时/.test(text) ? 1 : 24))
  const reportDays = Number(
    text.match(/每(\d+)天(?:生成)?(?:复盘|报告)/)?.[1] ??
      (/每(?:天|日)(?:生成)?(?:复盘|报告)|日报/.test(text) ? 1 : /每月|月报/.test(text) ? 30 : 7),
  )
  ensure(
    days >= 1 && days <= 365 && hours >= 1 && hours <= 24 && reportDays >= 1 && reportDays <= 90,
    '期限为 1 至 365 天，巡检间隔为 1 至 24 小时，复盘间隔为 1 至 90 天。',
  )
  ensure(
    !/每(?:隔)?\d+分钟|每季度|每年|季度末|年底|本周|本月|下月|每隔|\d+个月|每\d+周|每\d+天巡检/.test(text),
    '请用天数说明期限，按小时或每天巡检，按天、周或月复盘。',
  )
  return {
    metric,
    protect,
    days,
    hours,
    reportDays,
    resolve(baseline: number, scope: string): GoalSpec {
      const target = relative
        ? baseline + m.direction * (unit === '%' ? (Math.abs(baseline) * value) / 100 : value)
        : value
      if (
        !Number.isFinite(target) ||
        (m.unit === '%' && target > 100) ||
        (metric !== 'contribution' && target < 0) ||
        (relative && target === baseline)
      )
        throw new Problem(409, '目标超出可测量范围，请重新设定。')
      return { metric, scope, protect, days, hours, reportDays, target: Number(target.toFixed(6)) }
    },
  }
}
export function evaluate(spec: GoalSpec, base: Reading, reading: Reading): Result {
  const gap = reading.value === null ? null : (spec.target - reading.value) * metrics[spec.metric].direction
  const risk = spec.protect && base.average != null && reading.average != null && reading.average < base.average
  const missing = reading.segments.some((x) => x.n === 0)
  return {
    reading,
    gap,
    signal: risk ? 'risk' : gap === null ? 'waiting' : gap > 1e-8 ? 'behind' : missing ? 'waiting' : 'met',
  }
}
export function recap(
  spec: GoalSpec,
  baseline: Reading,
  r: Result,
  from: Date,
  previous: Reading | undefined,
  open: number,
  done: number,
): Recap {
  const m = metrics[spec.metric],
    a = r.reading
  const fmt = (v: number | null) => displayMetric(spec.metric, v)
  const observations = [
    `基线 ${fmt(baseline.value)}${previous ? '，上次复盘 ' + fmt(previous.value) : ''}，当前 ${fmt(a.value)}。${a.n} 个有效样本。`,
  ]
  if (a.source !== 'graph') {
    observations.push(
      `原生工作流 ${a.native} 件，Agent ${a.agent} 件。每案贡献 ${displayMetric('contribution', a.average)}，基线 ${displayMetric('contribution', baseline.average)}。仅描述签收结果，不作因果归因。`,
    )
  }
  for (const x of a.segments)
    observations.push(
      x.name +
        ' · ' +
        fmt(x.value) +
        '，样本 ' +
        x.n +
        '。' +
        (x.trial ? '已有对照实验，沿用原分组。' : '') +
        (x.follow ? '最近交接后 ' + x.follow.n + ' 案，' + m.name + ' ' + fmt(x.follow.value) + '。' : ''),
    )
  observations.push(`${open} 项待审核或交接，${done} 项已交接。交接完成不代表指标改善。`)
  return {
    headline:
      m.name +
      ' · ' +
      { waiting: '样本不足', met: '达到目标', risk: '保护指标下降', behind: '偏离目标' }[r.signal] +
      '，目标' +
      targetLabel(spec),
    from: from.toISOString(),
    observations,
    next: {
      waiting: '等待所有纳入范围获得新样本。',
      risk: '停止扩大试用，核对各入口贡献和构成变化。',
      met: '保持当前范围，继续观察下一期。',
      behind: '先核对偏差最大的分组，逐项审核实验和执行反馈。',
    }[r.signal],
  }
}

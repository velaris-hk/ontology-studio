import { fingerprint } from './implementation.ts'
import { observedMeasures } from './knowledge-impact.ts'
import type { Observation } from './knowledge-analytics.ts'
import type { Arm, Pair, Result, TrialScope } from '../examples/knowledge-trial.ts'

// A server-generated trial seed and the locked per-entry sequence determine a shuffled block.
// At 50% each consecutive pair contains one of each arm, irrespective of which entry is busier.
export function allocate(seed: string, percent: number, index: number): Arm {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const size = 100 / gcd(percent, 100)
  const block = Math.floor(index / size)
  const key = (i: number) => fingerprint([seed, block, i])
  const position = index % size
  const target = key(position)
  let rank = 0
  for (let i = 0; i < size; i++) if (i !== position && key(i) < target) rank++
  return rank < (size * percent) / 100 ? 'variant' : 'control'
}

function compare(rows: Observation[], fee: number | null): Pair {
  function group(arm: Arm) {
    const list = rows.filter((r) => r.arm === arm)
    const values = observedMeasures(list, fee)
    const pending = list.filter((r) => !r.invalid && ['running', 'need', 'waiting'].includes(r.state)).length
    const failed = list.filter(
      (r) => !r.invalid && !['accepted', 'running', 'need', 'waiting'].includes(r.state),
    ).length
    return {
      ...values,
      assigned: list.length,
      failed,
      pending,
      excluded: list.length - values.cases - pending - failed,
    }
  }
  return { control: group('control'), variant: group('variant') }
}
export function evaluateTrial(rows: Observation[], plan: TrialScope, fee: number | null, blocked = ''): Result {
  const all = compare(rows, fee),
    native = compare(
      rows.filter((r) => r.entry === 'native'),
      fee,
    ),
    agent = compare(
      rows.filter((r) => r.entry === 'agent'),
      fee,
    )
  const { control: a, variant: b } = all
  const risks: string[] = []
  const synthetic = rows.some((r) => r.trace?.synthetic)
  if (blocked) risks.push(blocked)
  if (synthetic && rows.some((r) => r.trace && !r.trace.synthetic)) risks.push('混入不同来源的案件，暂停比较')
  if (a.excluded + b.excluded) risks.push('存在失效或无法核实的案件')
  if (b.failed) risks.push('试用组有未成功办结的案件')
  const enough = a.cases >= plan.minimum && b.cases >= plan.minimum
  const balanced = [native, agent].every((p) => p.variant.cases > 0 && p.control.cases > 0)
  if (enough) {
    for (const [name, p] of [
      ['', all],
      ['工作流', native],
      ['Agent', agent],
    ] as const) {
      const { control: x, variant: y } = p
      if (!x.cases || !y.cases) continue
      if (y.reworkPct! - x.reworkPct! >= plan.limit) risks.push(name + '返工率升幅达到上限')
      if (y.contributionFen! < x.contributionFen!) risks.push(name + '经营贡献下降')
      if (y.reviews! > x.reviews!) risks.push(name + '审核次数增加')
      if (y.seconds! > x.seconds! * 1.25) risks.push(name + '处理时长增加超过 25%')
    }
  }
  const paused = risks.length > 0
  const waiting = !!(a.pending + b.pending)
  const safeToGrow = !paused && enough && balanced && !waiting && !a.failed
  const improves =
    enough &&
    (b.reworkPct! < a.reworkPct! ||
      b.reviews! < a.reviews! ||
      b.contributionFen! > a.contributionFen! ||
      b.seconds! < a.seconds! * 0.95)
  const severe = b.failed > 0 || risks.some((t) => /贡献下降|返工率升幅/.test(t))
  const advice = paused
    ? severe
      ? 'rollback'
      : 'revise'
    : !safeToGrow
      ? 'wait'
      : improves
        ? 'expand'
        : 'revise'
  const summary = paused
    ? risks.join('、')
    : !enough
      ? '每组至少需要 ' + plan.minimum + ' 个可比案件。'
      : !balanced
        ? '两个入口都需要原版和试用版的可比案件。'
        : waiting
          ? '仍有未办结的案件。'
          : a.failed
            ? '原版组有未成功办结的案件，先核对原因。'
            : improves
              ? '部分指标改善，可先小幅增加试用比例。'
              : '尚未看到明确改善，建议复查办理步骤。'
  return { all, native, agent, synthetic, risks, paused, safeToGrow, advice, summary }
}

// A new allocation percentage starts a separate comparison. Earlier cases remain visible
// but cannot satisfy the evidence threshold for the next expansion.
export function evaluatePhase(
  rows: Observation[],
  plan: TrialScope,
  fee: number | null,
  phase: number,
  blocked = '',
): Result {
  const overall = evaluateTrial(rows, plan, fee, blocked)
  if (phase === 1) return overall
  const stage = evaluateTrial(
    rows.filter((r) => r.phase === phase),
    plan,
    fee,
    blocked,
  )
  const { all, native, agent } = stage
  const evaluated = overall.paused ? overall : stage
  return {
    ...overall,
    stage: { all, native, agent },
    paused: evaluated.paused,
    risks: evaluated.risks,
    safeToGrow: evaluated.safeToGrow,
    advice: evaluated.advice,
    summary: '第 ' + phase + ' 阶段 · ' + evaluated.summary,
  }
}

// Only categorical changes and counts can be added to the external review prompt.
export function trialSignals(r: Result) {
  const { control: a, variant: b } = r.stage?.all ?? r.all
  const change = (x: number | null, y: number | null) =>
    x === null || y === null ? '未知' : y === x ? '持平' : y > x ? '上升' : '下降'
  return {
    control: a.cases,
    variant: b.cases,
    risks: r.risks.length,
    holds: r.paused,
    recommendation: r.advice,
    rework: change(a.reworkPct, b.reworkPct),
    time: change(a.seconds, b.seconds),
    cost: change(a.costFen, b.costFen),
    contribution: change(a.contributionFen, b.contributionFen),
  }
}

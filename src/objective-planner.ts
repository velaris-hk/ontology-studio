import { z } from 'zod'
import { metrics, type GoalSpec, type Proposal, type Result, type Slice } from '../examples/objectives.ts'
import { askModel, modelReady } from './model-gateway.ts'
import { fingerprint } from './implementation.ts'

const options = {
  reconcile: ['交叉核对两份独立依据', '核对分歧能提高资料可信度，减少下游更正。'],
  frontier: ['在首次提交前增加完整性核对', '把核对步骤前移可以减少遗漏和重复处理。'],
  handoff: ['统一交接清单和确认顺序', '明确交接责任可以减少重复确认和等待。'],
}
const tactic = z.enum(['reconcile', 'frontier', 'handoff'])
type Tactic = z.infer<typeof tactic>
export function keyFor(x: Slice, spec: GoalSpec) {
  return fingerprint([x.stamp, spec, x.trial, x.brief])
}
export function opportunities(spec: GoalSpec, r: Result) {
  if (r.signal === 'met' || r.signal === 'waiting') return []
  const gap = (x: Slice) => (spec.target - x.value!) * metrics[spec.metric].direction
  return r.reading.segments
    .filter((x) => x.n && (gap(x) > 1e-8 || x.trial || r.signal === 'risk'))
    .sort((a, b) => gap(b) - gap(a))
}
export async function planObjectives(spec: GoalSpec, result: Result, segments: Slice[], send: typeof fetch) {
  if (!segments.length) return []
  const graph = metrics[spec.metric].source === 'graph'
  const signals = segments.map((x, index) => ({
    index,
    metric: spec.metric,
    samples: x.n,
    goalMet: (spec.target - x.value!) * metrics[spec.metric].direction <= 0,
    dualEntry: !!(x.native && x.agent),
    activeTrial: !!x.trial,
    risk: result.signal === 'risk',
  }))
  let actions: Tactic[] = signals.map((x) =>
    x.risk || graph ? 'reconcile' : x.activeTrial ? 'handoff' : 'frontier',
  )
  let source: Proposal['source'] = 'local'
  let model: string | undefined
  if (modelReady())
    try {
      const { value, receipt } = await askModel(
        '为各组选择一项可逆对照实验。reconcile 为独立依据比对，frontier 为提交前完整性检查，handoff 为交接清单。保护指标下降时优先比对。已有试用只核对原分组，不增加流量。按输入顺序返回 JSON {"tactics":["reconcile"]}，每组一个枚举值。',
        JSON.stringify(signals),
        z.strictObject({ tactics: z.array(tactic).length(signals.length) }),
        send,
        'planning',
      )
      model = receipt.model
      actions = value.tactics
      source = 'model'
    } catch {
      /* Preserve the labelled deterministic suggestion. */
    }
  return segments.map((x, i) => {
    const choice = actions[i]
    const [method, hypothesis] = options[choice]
    const proposal: Proposal = {
      source,
      model,
      name: x.name + ' · ' + method,
      hypothesis,
      compare: x.trial
        ? '沿用已审核的对照分组，分入口复核，不重复开组。'
        : graph
          ? '先在缺失项中选一批核对，与同类型未调整记录对照。所有变更沿用原审核流程。'
          : '先用不超过 20% 的新案件试用，其余保持原流程。两个入口分别比较。',
      guard:
        result.signal === 'risk'
          ? '贡献已下降，先核对风险，暂停扩量。'
          : spec.protect
            ? '贡献下降时复核并停止扩量。'
            : '样本不足时继续观察，禁止自动推广。',
      steps: x.steps,
      trial: x.trial,
      brief: x.brief,
    }
    return {
      segment: x.id,
      basis: keyFor(x, spec),
      proposal,
      tactic:
        choice === 'frontier'
          ? ('check' as const)
          : choice === 'reconcile'
            ? ('compare' as const)
            : ('handoff' as const),
    }
  })
}

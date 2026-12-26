import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { isDeepStrictEqual } from 'node:util'
import { readFile } from 'node:fs/promises'
import { ensure, schema, validateModel, type Model } from './shared.ts'
import { type Intent, type Scenario } from './config-language.ts'
import { type Spec, ruleSpec } from './rulebook.ts'
import { type Flow } from './routing.ts'
import { returns } from '../examples/return-rules.ts'
import { capabilities, type Plan } from '../examples/recovery.ts'
import { initialPolicy, defaultDocs } from '../examples/verification.ts'
import { preset, type Kind } from '../examples/feeds.ts'
import { ledger } from './recognition.ts'

export function mergeOntology(base: Model, intent: Intent) {
  const next = structuredClone(base)
  const reuse = new Set(intent.reuse)
  const changes: string[] = []
  for (const key of reuse)
    ensure(
      base.types.some((t) => t.key === key),
      '找不到可复用对象 ' + key,
      400,
    )
  for (const t of intent.types) {
    const existing = next.types.find((v) => v.key === t.key)
    if (!existing) {
      ensure(!next.types.some((v) => v.label === t.label), '存在同名对象，请引用已发布的标识 ' + t.label, 400)
      next.types.push(structuredClone(t))
      changes.push(
        '新增对象 ' + t.label + ' · ' + t.key + '（' + t.fields.map((f) => f.label).join('、') + '）',
      )
      continue
    }
    ensure(existing.label === t.label, '已有对象名称冲突 ' + t.key, 400)
    reuse.add(t.key)
    for (const field of t.fields) {
      const prev = existing.fields.find((f) => f.key === field.key)
      if (prev) ensure(isDeepStrictEqual(prev, field), '不能改写现有字段 ' + t.key + '.' + field.key, 400)
      else {
        ensure(
          !field.required && !existing.fields.some((v) => v.label === field.label),
          '仅能为已有对象追加不重名的可选字段',
          400,
        )
        existing.fields.push(field)
        changes.push('新增字段 ' + t.key + '.' + field.key + ' · ' + field.label)
      }
    }
  }
  for (const l of intent.links) {
    const prev = next.links.find((v) => v.key === l.key)
    if (prev) ensure(isDeepStrictEqual(prev, l), '已有关系定义冲突 ' + l.key, 400)
    else {
      ensure(
        !next.links.some((t) => t.from === l.from && t.to === l.to && t.label === l.label),
        '该关系已存在，请复用原标识',
        400,
      )
      next.links.push(l)
      changes.push('新增关系 ' + l.from + ' → ' + l.to + ' · ' + l.label)
    }
  }
  if (
    !next.types.length &&
    !intent.links.length &&
    !intent.routes.length &&
    !intent.rules.length &&
    intent.access.length
  )
    return { definition: base, changes, reuse: [] }
  const definition = schema.parse(next)
  validateModel(definition, base)
  return { definition, changes, reuse: [...reuse].map((k) => base.types.find((t) => t.key === k)!.label) }
}

export function defaultProgram(space: string): Spec[] {
  return space === pilotSpace ? returns.map(({ step, label, expression }) => ({ step, label, expression })) : []
}
const profiles = {
  O04: {
    label: '退货物流差异补证',
    field: 'ReturnParcel.matched',
    sample: 'D1011-L1',
    expression: 'ReturnParcel.matched == true',
  },
  O09: {
    label: '退款差异补证',
    field: 'Receipt.paidBack',
    sample: 'D1010-L1',
    expression: 'Receipt.paidBack == Receipt.approved',
  },
  R12: {
    label: '成本分摊差异补证',
    field: 'Allocation.unallocated',
    sample: 'D1012-L1',
    expression: 'Allocation.unallocated <= ',
  },
}
function defaultRecovery(node: Scenario['node']): Plan {
  const plan = structuredClone(capabilities[node].preset)
  plan.verification = 'required'
  plan.documents = defaultDocs(node)
  const policy = initialPolicy(node, plan)
  for (const f of policy.fields) {
    if (node === 'O04' && f.target === 'doc.0') {
      f.column = '台账运单'
      f.label = '承运商单号'
      f.aliases = ['退回运单号']
    }
    if (node === 'O09' && f.target === 'Receipt.paidBack') {
      f.label = '实退金额'
      f.aliases = ['到账金额']
    }
    if (node === 'R12' && f.target === 'Allocation.version') f.aliases = ['核算批次']
    if (node === 'R12' && f.target === 'doc.1') {
      f.column = '明细凭据'
      f.label = '费用清单索引'
      f.aliases = ['费用明细编号']
    }
  }
  if (node === 'O04') policy.exceptions.source.action = 'hold'
  if (node === 'O09') policy.exceptions.source.action = 'track'
  plan.policy = policy
  return plan
}
export function demoSource(node: Scenario['node'], kind: Kind, p: Plan, every = 60) {
  return {
    ...preset(
      kind,
      node,
      p.policy!.fields.map((x) => x.column),
    ),
    every,
  }
}
export function routeRule(spec: Scenario, program: Spec[], flow: Flow) {
  const { node, thresholdFen } = spec,
    def = profiles[node]
  const step = flow.steps.find((t) => t.code === node)
  ensure(step, '智脉当前流程缺少 ' + node, 400)
  ensure(new Set(spec.entries).size === spec.entries.length, '流程入口重复', 400)
  ensure(
    node === 'R12' ? thresholdFen != null : thresholdFen == null,
    '请明确成本分摊阈值，其他节点不接受金额阈值',
    400,
  )
  const old = program.filter((r) => r.binding?.node === node && r.binding.pass === 'resume')
  ensure(old.length <= 1, '存在多个入口专属规则，需先明确合并方式', 409)
  const prev = old[0]
  const recovery = prev?.binding?.recovery?.policy
    ? structuredClone(prev.binding.recovery)
    : defaultRecovery(node)
  recovery.reviewer = spec.reviewer
  recovery.targets = spec.targets
  const mapping: Record<string, string> = { [def.field]: def.field }
  if (node === 'O09') mapping['Receipt.approved'] = 'Approval.proposed'
  let index = 1
  while (program.some((t) => t.step === 'Custom' + index)) index++
  const samples = [true, false].map((expected) => {
    const values: Record<string, number | boolean> = {}
    if (node === 'R12') values[def.field] = thresholdFen! + (expected ? 0 : 1)
    if (node === 'O04') values[def.field] = expected
    if (node === 'O09') {
      values['Receipt.approved'] = 18000
      values[def.field] = expected ? 18000 : 17999
    }
    return { label: expected ? '符合要求' : '存在差异', values, expected }
  })
  return ruleSpec.parse({
    step: prev?.step ?? 'Custom' + index,
    label: def.label,
    expression: def.expression + (node === 'R12' ? thresholdFen : ''),
    samples,
    binding: {
      flow: flow.version,
      node,
      role: step.role,
      entries: spec.entries,
      map: mapping,
      pass: 'resume',
      fail: 'need',
      recovery,
    },
  })
}
export async function trialInput(node: Scenario['node'], entry: string, plan: Plan) {
  const scenario = profiles[node].sample
  const sample = (await ledger()).find((i) => i.node === node && i.entry === entry && i.scenario === scenario)
  ensure(sample, '缺少对应的演练凭证', 400)
  if (node !== 'R12') return { node, scenario, plan, entry }
  const name = sample.name
  ensure(/^[\w.-]+$/.test(name), '样例文件名无效')
  const content = await readFile(new URL('../examples/verification/' + name, import.meta.url))
  return { node, scenario, plan, entry, file: { name, base64: content.toString('base64') } }
}

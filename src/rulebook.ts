import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { confirmTrials } from './proof-config.ts'
import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { ready } from '../examples/recovery.ts'
import { routeSchema, validateFlow, validateRoute, receiptTests, routedEffect, type Flow } from './routing.ts'
import { compile } from './expression.ts'
import { ensure, key, text, Problem, type Actor, type Facts, type Model } from './shared.ts'
import { model, lock } from './catalog.ts'
import { writeIn, audit, type Pool, type DB } from './db.ts'
import { returns, type Slot } from '../examples/return-rules.ts'

export const engine = 'expr-1'
const atom = z.union([z.number().int().safe(), z.boolean(), z.string().max(160)])
const inputs = z.record(z.string().regex(/^[A-Za-z][\w]{0,62}\.[A-Za-z][\w]{0,62}$/), atom)
const sample = z.strictObject({ label: text, values: inputs, expected: z.boolean() })
export const ruleSpec = z.strictObject({
  step: key,
  label: text,
  expression: z.string().trim().min(1).max(480),
  source: key.optional(),
  binding: routeSchema.optional(),
  samples: z.array(sample).min(2).max(12).optional(),
})
export type Spec = z.infer<typeof ruleSpec>
const specs = z.array(ruleSpec).min(1).max(32)
const tests = (slot: Slot) => Object.keys(slot.samples[0].values)
export function fields(m: Model) {
  return new Map(m.types.flatMap((t) => t.fields.map((f) => [t.key + '.' + f.key, f.type] as const)))
}
function profile(s: string, m: Model) {
  const available = fields(m)
  return s === pilotSpace ||
    returns.every((slot) => tests(slot).every((k) => k === 'Result.gross' || available.has(k)))
    ? returns
    : []
}
function types(m: Model, values: Facts, paths: string[], derived = false) {
  const map = fields(m)
  for (const path of paths) {
    const kind = derived && path === 'Result.gross' ? 'money' : map.get(path)
    ensure(kind, '本体缺少字段 ' + path, 400)
    const v = values[path]
    ensure(
      Object.hasOwn(values, path) &&
        (kind === 'boolean'
          ? typeof v === 'boolean'
          : kind === 'string'
            ? typeof v === 'string'
            : Number.isSafeInteger(v)),
      '请核对字段类型 ' + path,
      400,
    )
  }
}
export function evaluate(m: Model, rule: Spec, slot: Slot | undefined, values: Facts) {
  const program = compile(rule.expression, slot ? tests(slot) : [...fields(m).keys()])
  types(m, values, program.paths, !!slot)
  const value = program.evaluate(values)
  const effect = slot?.effect ?? 'block'
  ensure(
    effect === 'amount' ? typeof value === 'number' : typeof value === 'boolean',
    '结果应为' + (effect === 'amount' ? '整数分' : '判断值'),
    400,
  )
  return { paths: program.paths, value, outcome: effect === 'amount' ? 'amount' : value ? 'pass' : effect }
}
export function simulate(s: string, m: Model, program: Spec[], flow?: Flow | null) {
  if (program.some((p) => p.binding)) {
    ensure(s === pilotSpace && flow, '绑定仅适用于已接入智脉的皓湖流程', 400)
    validateFlow(program, flow)
    for (const entry of ['native', 'agent'] as const) {
      const nodes = program
        .filter((p) => p.binding?.pass === 'resume' && p.binding.entries.includes(entry))
        .map((p) => p.binding!.node)
      ensure(new Set(nodes).size === nodes.length, '每个入口的同一节点只能配置一条补证续办规则', 400)
    }
  }
  const required = profile(s, m)
  ensure(program.length === new Set(program.map((t) => t.step)).size, '规则编号重复', 400)
  ensure(
    required.every((t) => program.some((p) => p.step === t.step)),
    '不得删除当前场景必需的规则',
    400,
  )
  const rows = program.flatMap((rule) => {
    const slot = required.find((t) => t.step === rule.step)
    if (!slot) {
      ensure(
        /^Custom\d+$/.test(rule.step) &&
          rule.samples?.some((t) => t.expected) &&
          rule.samples.some((t) => !t.expected),
        '自定义判断至少需要一个正例和一个反例',
        400,
      )
    } else ensure(!rule.samples, '系统基准样本不可替换', 400)
    if (rule.source)
      ensure(
        m.rules?.some((t) => t.key === rule.source),
        '仅可绑定已发布的条款',
        400,
      )
    const b = rule.binding
    if (b) validateRoute(m, rule)
    const samples = [...(slot?.samples ?? rule.samples!), ...(b?.pass === 'resume' ? receiptTests(b) : [])]
    return samples.map((t, i) => {
      try {
        const { value: result, outcome, paths } = evaluate(m, rule, slot, t.values)
        const value = b?.recovery && 'facts' in t ? result && ready(b.recovery, t.facts as Facts) : result
        return {
          step: rule.step,
          label: t.label,
          expected: t.expected,
          actual: value,
          outcome: b ? routedEffect(b, value === true, i >= rule.samples!.length ? 1 : 0) : outcome,
          ...(b ? { binding: b, inputs: t.values } : {}),
          paths,
          pass: value === t.expected,
          error: '',
        }
      } catch (e) {
        if (!(e instanceof Problem)) throw e
        return {
          step: rule.step,
          label: t.label,
          expected: t.expected,
          actual: null,
          outcome: 'invalid',
          paths: [],
          pass: false,
          error: e.message,
        }
      }
    })
  })
  return { passed: rows.filter((t) => t.pass).length, total: rows.length, rows }
}
export async function activeRule(db: DB, s: string, rev: number, pinned?: number) {
  const [live] =
    await db`select * from rule_versions where space=${s} and state='published' and (${pinned ?? null}::integer is null or rev=${pinned ?? null}) order by rev desc limit 1`
  ensure(live, '请先到规则中心模拟、审核并发布规则')
  ensure(live.model_rev === rev && live.engine === engine, '规则与本体或引擎版本不一致，请重新模拟并发布')
  return live
}
export async function ruleState(db: Pool, s: string, a: Actor, id?: string) {
  ensure(['owner', 'reviewer'].includes(a.role), '无权查看规则版本', 403)
  const { definition, rev } = await model(db, s)
  const history =
    await db`select rev,model_rev,parent_rev,state,author,created_at from rule_versions where space=${s} order by rev desc`
  const selected = id ? z.coerce.number().int().positive().parse(id) : history[0]?.rev
  const version = selected
    ? (await db`select * from rule_versions where space=${s} and rev=${selected}`)[0]
    : null
  if (id) ensure(version, '版本不存在', 404)
  return {
    history,
    version,
    active: history.find((v) => v.state === 'published')?.rev ?? null,
    slots: profile(s, definition),
    modelRev: rev,
    engine,
  }
}
const submit = z.strictObject({ rev: z.number().int().positive(), note: z.string().trim().min(3).max(180) })
const payload = z.strictObject({
  program: specs,
  modelRev: z.number().int().positive(),
  parent: z.number().int().positive().nullable(),
})
const testInput = z.strictObject({ rule: ruleSpec, values: inputs })
export async function editRules(
  db: Pool,
  s: string,
  a: Actor,
  action: string,
  input: unknown,
  flow?: Flow | null,
  transaction?: DB,
) {
  const review = action === 'review'
  ensure(
    a.role === (review ? 'reviewer' : 'owner'),
    review ? '须由资料审核员复核' : '仅建模管理员可以操作',
    403,
  )
  return writeIn(db, transaction, async (tx) => {
    await lock(tx, s)
    const { definition, rev: modelRev } = await model(tx, s)
    const [current] =
      await tx`select rev from rule_versions where space=${s} and state='published' order by rev desc limit 1`
    const parent = current?.rev ?? null
    if (action === 'probe') {
      const { rule, values } = testInput.parse(input)
      const slot = profile(s, definition).find((t) => t.step === rule.step)
      ensure(slot || /^Custom\d+$/.test(rule.step), '步骤不存在', 400)
      return evaluate(definition, rule, slot, values)
    }
    if (action === 'draft' || action === 'simulate') {
      const x = payload.parse(input)
      ensure(x.modelRev === modelRev && x.parent === parent, '本体或生效规则已变更，请刷新')
      const report =
        action === 'draft' ? { total: 0, passed: 0, rows: [] } : simulate(s, definition, x.program, flow)
      if (action === 'simulate') await confirmTrials(tx, s, modelRev, x.program)
      const state = action === 'draft' ? 'draft' : report.total === report.passed ? 'simulated' : 'failed'
      const [{ rev }] = await tx`select coalesce(max(rev),0)+1 as rev from rule_versions where space=${s}`
      await tx`insert into rule_versions(space,rev,model_rev,parent_rev,author,state,program,report,engine) values(${s},${rev},${modelRev},${parent},${a.id},${state},${tx.json(x.program)},${tx.json(report)},${engine})`
      await audit(tx, s, a.id, action === 'draft' ? '保存规则草稿' : '模拟规则', 'R' + rev, {
        state,
        passed: report.passed,
        total: report.total,
        modelRev,
      })
      return { rev, state }
    }
    const x = review ? submit.extend({ accept: z.boolean() }).parse(input) : submit.parse(input)
    const [v] = await tx`select * from rule_versions where space=${s} and rev=${x.rev} for update`
    ensure(v, '未找到规则版本', 404)
    ensure(
      v.model_rev === modelRev && v.parent_rev === parent && v.engine === engine,
      '规则依赖已变化，需要重新模拟',
    )
    const report = simulate(s, definition, specs.parse(v.program), flow)
    await confirmTrials(tx, s, modelRev, v.program)
    ensure(
      report.total > 0 && report.total === report.passed && isDeepStrictEqual(report, v.report),
      '请先完成全部基准模拟，修改后需重新验证',
    )
    let state: string
    if (action === 'submit') {
      ensure(v.state === 'simulated' && a.id === v.author, '只能提交本人已验证的版本')
      state = 'pending'
      await tx`update rule_versions set state=${state},submit_note=${x.note} where space=${s} and rev=${x.rev}`
    } else if (review && 'accept' in x) {
      ensure(v.state === 'pending', '请先提交待审核版本')
      ensure(a.id !== v.author, '不能自审', 403)
      state = x.accept ? 'approved' : 'rejected'
      await tx`update rule_versions set state=${state},reviewer=${a.id},review_note=${x.note},reviewed_at=now() where space=${s} and rev=${x.rev}`
    } else {
      ensure(
        action === 'publish' && v.state === 'approved' && v.reviewer && v.reviewer !== a.id,
        '需独立审核通过后发布',
      )
      const [active] = await tx`select id from runs where space=${s} and state in ('running','waiting') limit 1`
      ensure(!active, '现有案件尚未办结，不能切换规则')
      state = 'published'
      await tx`update rule_versions set state='published',publisher=${a.id},publish_note=${x.note},published_at=now() where space=${s} and rev=${x.rev}`
    }
    await audit(
      tx,
      s,
      a.id,
      (
        {
          pending: '提交规则复核',
          approved: '审核通过规则',
          rejected: '驳回规则',
          published: '发布规则',
        } as Record<string, string>
      )[state],
      'R' + x.rev,
      { modelRev, note: x.note },
    )
    return { rev: x.rev, state }
  })
}

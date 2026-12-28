import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { normalize, resolveTerms, type Asset } from '../examples/semantics.ts'
import type { Change, Experiment, TrialStep, Tuning, Comparison } from '../examples/semantic-trial.ts'
import type { Profile } from '../examples/access.ts'
import type { Knowledge } from '../examples/knowledge.ts'
import type { Learning } from '../examples/learning.ts'
import { audit, type DB } from './db.ts'
import { operations, patrolAction } from './semantic-health.ts'
import { effects, reach } from './semantic-outcomes.ts'
import { contributions, ideasFor } from './semantic-signals.ts'
import { basis, measurement, references, type TrialRow } from './semantic-experiment.ts'
import { permissions } from './term-learning.ts'
import { replay } from './term-impact.ts'
import { ensure } from './shared.ts'
import { fingerprint, assertSafe } from './implementation.ts'
import type { Identity } from './knowledge-signals.ts'
import type { Scope } from './workspace-data.ts'
import type { Recall } from './workspace-query.ts'

const cursor = z.string().regex(/^[a-f0-9]{64}$/)
const proposal = {
  cursor,
  keys: z.array(cursor).min(1).max(4),
  target: z.string().min(1).max(160),
  percent: z.union([z.literal(10), z.literal(25), z.literal(50)]),
  minimum: z.union([z.literal(1), z.literal(3), z.literal(5), z.literal(10)]),
}
export const tuningActions = [
  patrolAction,
  z.strictObject({ action: z.literal('optimization'), cursor }),
  z.strictObject({ action: z.literal('suggestOptimization'), cursor }),
  z.strictObject({ action: z.literal('previewOptimization'), ...proposal }),
  z.strictObject({ action: z.literal('submitOptimization'), ...proposal, id: z.uuid(), impact: cursor }),
  z.strictObject({
    action: z.literal('decideOptimization'),
    cursor,
    id: z.uuid(),
    request: z.uuid(),
    revision: z.int().positive(),
    check: cursor,
    step: z.enum(['start', 'return', 'withdraw', 'promote', 'rollback']),
    note: z.string().trim().min(3).max(240),
  }),
] as const
type Command = z.infer<(typeof tuningActions)[number]>
export function tuningCommand(x: { action: string }): x is Command {
  return tuningActions.some((s) => s.shape.action.value === x.action)
}
type Decision = {
  step: TrialStep
  note: string
  outcome: Comparison & { monitor?: Comparison; business?: Experiment['effects'] }
}
const ended = (r: TrialRow) => r.state !== 'pending' && r.state !== 'running'
const permitted = (r: TrialRow, assets: Asset[]) =>
  references(r.plan).every((id) => assets.some((a) => a.id === id))

async function assessment(tx: DB, w: Identity, r: TrialRow, rehearsal: boolean) {
  const stats = await measurement(tx, w, r, rehearsal)
  const business = await effects(tx, w, r.id)
  return { ...stats, business, check: fingerprint([stats.check, business]) }
}

export async function tune(
  tx: DB,
  who: Identity,
  p: Profile,
  actor: string,
  assets: Asset[],
  v: Scope,
  memory: Knowledge | undefined,
  turns: Recall[],
  view: Learning,
  cmd?: Command,
  automatic?: { origin: 'model' | 'signals'; key: string; goal?: string; metrics?: TrialRow['goal_metrics'] },
  rehearsal = false,
): Promise<Tuning> {
  const { editor, reviewer, canLearn } = permissions(p)
  ensure(canLearn, '当前身份未获此操作权限', 403)
  const { space, issuer, member, policy } = who
  const scope = tx`space=${space} and issuer=${issuer} and policy=${policy}`
  const [activeGoal] =
    await tx`select id from semantic_goals where ${scope} and stage='active' and deadline>now()`
  const shared = editor ? await contributions(tx, who, assets) : { turns: [], samples: [] }
  const samples = [...shared.samples, ...view.samples]
  const ideas = editor ? ideasFor(samples, assets, who) : []
  const ops = await operations(tx, who)
  const data: Tuning = { rehearsal, ideas, counts: ops.quality.signals, trials: [], operations: ops }
  const live = () =>
    tx<TrialRow[]>`select * from semantic_trials where ${scope} and state in ('running','promoted','pending')`
  const requestHash = cmd ? fingerprint({ ...cmd, cursor: undefined }) : ''
  if (cmd?.action === 'suggestOptimization') ensure(editor, '当前身份未获此操作权限', 403)
  if (cmd?.action === 'previewOptimization' || cmd?.action === 'submitOptimization') {
    ensure(editor, '当前身份未获此操作权限', 403)
    ensure(cmd.minimum !== 1 || rehearsal, '单人样本只适合演练。')
    const [existing] =
      cmd.action === 'submitOptimization'
        ? await tx<TrialRow[]>`select * from semantic_trials where ${scope} and id=${cmd.id}`
        : []
    if (existing) {
      ensure(existing.author === member && existing.request_hash === requestHash, '同一请求不能更换优化方案')
    } else {
      const target = assets.find((a) => a.id === cmd.target)
      ensure(
        target?.editable &&
          !target.pending &&
          !target.stale &&
          (target.kind !== 'concept' || target.version > 0),
        '当前身份无法维护这个术语',
        403,
      )
      ensure(new Set(cmd.keys).size === cmd.keys.length, '请选择不同的表达')
      const selected = cmd.keys.map((k) => {
        const item = ideas.find((i) => i.key === k)
        ensure(item, '提问或标注已变化，请重新核对')
        ensure(
          !item.conflict && (!['label', 'knowledge'].includes(item.why) || item.target === cmd.target),
          '标注与目标不一致，请先核对标注',
        )
        return item
      })
      const phrases = selected.map((s) => s.phrase)
      const current = await live()
      ensure(current.filter((r) => r.state === 'pending').length < 3, '已有三项待审核的语义实验')
      ensure(
        !current.some((r) => r.plan.phrases.some((n) => phrases.some((s) => normalize(n) === normalize(s)))),
        '该表达已有生效的优化方案，请先复核原方案',
      )
      for (const item of selected) {
        const before = resolveTerms(assets, item.phrase)
        if (before.ids.some((id) => id !== target.id))
          ensure(item.why === 'label' && item.target === target.id, '改变已有匹配前，请先标注正确资产')
      }
      const plan: Change = {
        phrases,
        target: target.id,
        articles: [...new Set(selected.flatMap((i) => i.articles))],
        signals: [...new Set(selected.flatMap((i) => i.signals))],
        expected: [...new Set(phrases.flatMap((n) => resolveTerms(assets, n).ids))].sort(),
        minimum: cmd.minimum,
        basis: '',
      }
      const stamp = basis(assets, plan)
      ensure(stamp, '业务定义或术语版本已变化，请刷新')
      plan.basis = stamp
      assertSafe(plan)
      const evidence = replay(
        assets,
        target,
        target.text,
        v,
        memory,
        [...shared.turns, ...turns],
        samples,
        undefined,
        plan,
        current
          .filter((r) => r.state === 'promoted' && basis(assets, r.plan) === r.plan.basis)
          .map((r) => r.plan)
          .sort((a, b) => a.basis.localeCompare(b.basis)),
      ).preview
      evidence.contributed = shared.turns.length
      evidence.digest = fingerprint([evidence.digest, cmd.percent, cmd.keys])
      data.preview = { plan, replay: evidence }
      if (cmd.action === 'submitOptimization') {
        ensure(cmd.impact === evidence.digest, '回放依据已变化，请重新回放')
        ensure(evidence.changed > 0, '回放没有发现变化，请调整优化方案')
        ensure(
          !evidence.regressions &&
            evidence.after.correct >= evidence.before.correct &&
            evidence.after.retrieved >= evidence.before.retrieved,
          '回放出现退步，请修订后再提交',
        )
        await tx`insert into semantic_trials(space,issuer,policy,id,author,seed,percent,state,plan,evidence,request_hash,origin,patrol_key,goal_id,goal_metrics)
          values(${space},${issuer},${policy},${cmd.id},${member},${randomUUID()},${cmd.percent},'pending',${tx.json(plan)},${tx.json(evidence)},${requestHash},${automatic?.origin ?? 'manual'},${automatic?.key ?? null},${automatic?.goal ?? null},${automatic?.metrics ?? []})`
        await audit(tx, space, actor, '提交语义实验', cmd.id, {
          percent: cmd.percent,
          queries: evidence.before.total,
        })
        delete data.preview
      }
    }
  }
  if (cmd?.action === 'decideOptimization') {
    const [r] = await tx<TrialRow[]>`select * from semantic_trials where ${scope} and id=${cmd.id} for update`
    ensure(r, '找不到当前企业的语义实验', 404)
    const stop = cmd.step === 'rollback' || cmd.step === 'return' || cmd.step === 'withdraw'
    ensure(
      cmd.step === 'withdraw' ? editor && r.author === member : reviewer && r.author !== member,
      '请由另一位有权限的审核人处理',
      403,
    )
    ensure(permitted(r, assets) || stop, '当前身份未获此操作权限', 403)
    const [old] =
      await tx`select reviewer,request_hash from semantic_decisions where space=${space} and issuer=${issuer} and request=${cmd.request}`
    if (old) ensure(old.reviewer === member && old.request_hash === requestHash, '同一请求不能更换优化方案')
    else {
      const valid =
        cmd.step === 'rollback'
          ? ['running', 'promoted'].includes(r.state)
          : cmd.step === 'promote'
            ? r.state === 'running'
            : r.state === 'pending'
      const { results, check, monitor, business } = await assessment(tx, who, r, rehearsal)
      ensure(valid && cmd.revision === r.revision && cmd.check === check, '实验或评估结果已变化，请刷新')
      if (!stop) {
        if (cmd.step === 'start' && r.goal_id)
          ensure(activeGoal?.id === r.goal_id, '目标已结束，请退回或撤回此方案。')
        if (cmd.step === 'start')
          ensure(!(await live()).some((x) => x.state === 'running'), '请先结束正在运行的语义实验')
        ensure(basis(assets, r.plan) === r.plan.basis, '业务定义或术语版本已变化，请刷新')
        ensure(!assets.some((a) => references(r.plan).includes(a.id) && a.pending), '该术语已有待审核的修改')
        if (cmd.step === 'promote')
          ensure(results.recommendation === 'promote', '样本不足或效果未改善，暂不能推广')
      }
      const next = {
        start: 'running',
        promote: 'promoted',
        rollback: 'rolled_back',
        return: 'returned',
        withdraw: 'withdrawn',
      }[cmd.step]
      await tx`insert into semantic_decisions(space,issuer,trial,request,reviewer,decision,note,revision,outcome,request_hash)
       values(${space},${issuer},${r.id},${cmd.request},${member},${cmd.step},${cmd.note},${r.revision},${tx.json({ ...results, monitor, business })},${requestHash})`
      const [saved] = await tx`update semantic_trials set state=${next},revision=revision+1,changed_at=now()
       where ${scope} and id=${r.id} and revision=${r.revision} returning id`
      ensure(saved, '实验或评估结果已变化，请刷新')
      await audit(tx, space, actor, '语义实验审核', r.id, { decision: cmd.step, revision: r.revision })
    }
  }
  const rows = await tx<TrialRow[]>`select * from semantic_trials where ${scope}
 order by state='running' desc,state='pending' desc,state='promoted' desc,changed_at desc,id`
  let archive = 0
  for (const row of rows) {
    const visible = permitted(row, assets)
    if (!visible && !(reviewer || row.author === member)) continue
    if (ended(row) && row.state !== 'promoted' && ++archive > 8) continue
    const log = await tx<Decision[]>`select decision as step,note,outcome from semantic_decisions
     where space=${space} and issuer=${issuer} and trial=${row.id} order by revision`
    const liveScores = await assessment(tx, who, row, rehearsal)
    const approval = log.find((d) => d.step === 'promote')
    // Only expose the comparison. Linked outcomes are scoped separately below.
    const snapshot: Decision['outcome'] =
      approval?.outcome ?? (ended(row) && log.length ? log.at(-1)!.outcome : liveScores.results)
    const { business: _business, monitor: _monitor, ...results } = snapshot
    const monitor = liveScores.monitor ?? log.at(-1)?.outcome.monitor
    const stale = basis(assets, row.plan) !== row.plan.basis
    // A reviewer must still be able to stop a trial when its knowledge is no longer visible.
    const plan = visible
      ? row.plan
      : { ...row.plan, target: '', phrases: [], articles: [], expected: [], basis: '' }
    const item: Experiment = {
      origin: row.origin,
      goalId: row.goal_id ?? undefined,
      goalMetrics: row.goal_metrics,
      goalEnded: !!row.goal_id && row.goal_id !== activeGoal?.id,
      effects: visible ? liveScores.business : [],
      footprint: visible ? await reach(tx, who, p, v, plan) : [],
      waiting: row.state === 'pending' && rows.some((x) => x.state === 'running'),
      id: row.id,
      state: row.state,
      revision: row.revision,
      percent: row.percent,
      plan,
      replay: row.evidence,
      stale,
      mine: member === row.author,
      review: reviewer && member !== row.author,
      check: liveScores.check,
      results,
      monitor,
      decisions: visible ? log.map(({ step, note }) => ({ step, note })) : [],
    }
    data.trials.push(item)
  }
  return data
}

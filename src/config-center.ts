import { canUseFounder, inventory } from './foundry-targets.ts'
import {
  checkpoint,
  enqueue,
  fail,
  impactQuestion,
  jobCommand,
  supersede,
  supportsJobs,
  type Claim,
} from './studio-jobs.ts'
import { outcome } from './orchestration-outcome.ts'
import {
  initialDispatch,
  simulated,
  advance,
  interrupted,
  validateReceipt,
  liveCheck,
} from './orchestration.ts'
import { grantStatus } from './job-grants.ts'
import { enginePanel, proposalEnginesEnabled as enginesEnabled } from './engines.ts'
import type postgres from 'postgres'
import { allowInsights, explain, snapshot, type Decision } from './insights.ts'
import { configTerms } from './semantics.ts'
import { understand } from './studio-language.ts'
import { settings, readSettings } from './studio-catalog.ts'
import { editIntent, prepareEdits } from './studio-edits.ts'
import type { Difference } from './studio-contract.ts'
import { discover, implementation, modelInput, grounded, assertSafe } from './implementation.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { audit, type Pool, type DB } from './db.ts'
import { lock } from './catalog.ts'
import { ensure } from './shared.ts'
import { provider } from './model-gateway.ts'
import { joined, responseLanguage, type Presentation } from './response-language.ts'
import { interpret, type Turn, resultSchema } from './config-language.ts'
import { applyBundle, context } from './config-runtime.ts'
import type { Access } from './access.ts'
import { checkRequest } from './permissions.ts'
import type { Connection } from '../integrations/zhimai/client.ts'

const ref = z.strictObject({ id: z.uuid(), revision: z.number().int().positive() })
const comment = z.string().trim().min(3).max(180)
const describe = ref
  .partial()
  .extend({ discovery: z.uuid().optional(), text: z.string().trim().min(1).max(2500) })
const review = ref.extend({ accept: z.boolean(), note: comment })
const authorStages = ['draft', 'clarifying', 'rejected', 'approved', 'pending']
const editable = (stage: string) => authorStages.includes(stage)
async function current(tx: DB, s: string, x: z.infer<typeof ref>, write = false) {
  const [row] =
    await tx`select * from configuration_plans where space=${s} and id=${x.id} ${write ? tx`for update` : tx``}`
  ensure(row, '方案不存在', 404)
  ensure(row.revision === x.revision, '方案已变更，请刷新后重试')
  return row
}
// Run real writers and validators. A failed simulation must never reuse a prior success.
async function preview<T>(tx: postgres.TransactionSql, run: (inner: DB) => Promise<T>) {
  const rollback = new Error('simulation')
  let result: T | undefined
  try {
    await tx.savepoint(async (inner) => {
      result = await run(inner)
      throw rollback
    })
  } catch (error) {
    if (error !== rollback) throw error
  }
  ensure(result, '模拟未完成')
  return result
}
export async function center(
  db: Pool,
  s: string,
  a: Access,
  c: Connection | null,
  verb: string,
  input: unknown,
  send: typeof fetch = fetch,
  job?: Claim,
) {
  checkRequest(a.view.current, '/api/center/' + verb)
  const actor = a.actor.id,
    owner = a.view.current.key === 'owner'
  if (['jobs', 'job', 'job-action'].includes(verb)) return jobCommand(db, s, a, verb, input)
  if (verb === 'engines') return enginePanel(db, s, a, !!c, input)
  if (verb === 'insights' || verb === 'adopt') {
    allowInsights(a)
    const initial = await context(db, s, a, c)
    const snap = await snapshot(
      db,
      s,
      c,
      initial,
      await settings(db, s, initial),
      verb === 'insights' ? actor : undefined,
    )
    if (verb === 'insights') {
      const { localOnly } = z.strictObject({ localOnly: z.boolean().optional() }).parse(input)
      return { ...snap, advice: localOnly ? null : await explain(snap, send), aiEnabled: !!provider() }
    }
    const choice = z
      .strictObject({ stamp: z.string().length(64), option: z.enum(['sync', 'coverage', 'both']) })
      .parse(input)
    ensure(choice.stamp === snap.stamp, '洞察依据已变化，请重新分析后确认')
    const advice = await explain(snap, send)
    return db.begin(async (tx) => {
      await lock(tx, s)
      const ctx = await context(tx, s, a, c)
      const index = await settings(tx, s, ctx)
      const fresh = await snapshot(tx, s, c, ctx, index)
      ensure(fresh.stamp === choice.stamp, '洞察依据已变化，请重新分析后确认')
      const { options, ...metrics } = fresh.metrics
      const option = options.find((o) => o.key === choice.option)
      ensure(option, '当前没有这项可模拟的建议', 422)
      const [existing] =
        await tx`select id,stage from configuration_plans where space=${s} and author=${actor} and body->'insight'->>'stamp'=${choice.stamp} and body->'insight'->'option'->>'key'=${choice.option} and stage in ('draft','pending','approved') order by changed_at desc limit 1`
      if (existing) return { id: existing.id, stage: existing.stage }
      const prepared = await prepareEdits(db, tx, s, a, c, ctx, index, editIntent(option.title, option.changes))
      const id = randomUUID()
      const insight: Decision = { stamp: choice.stamp, metrics, option, advice }
      const report = await preview(tx, (inner) => applyBundle(db, inner, s, a, c, ctx, prepared.intent))
      ensure(isDeepStrictEqual(report.differences, prepared.diffs), '模拟与建议不一致，请刷新后重试')
      const body = {
        studio: true,
        stamp: index.stamp,
        base: ctx.base,
        value: prepared.intent,
        differences: prepared.diffs,
        receipts: advice ? [advice.receipt] : [],
        insight,
        report,
        turns: [
          { who: 'user', text: '确认按「' + option.title + '」生成模拟方案。' },
          { who: 'assistant', text: advice?.value.next ?? '请核对回放结果和额外成本再决定是否送审。' },
        ],
      }
      await tx`insert into configuration_plans(space,id,author,stage,body) values(${s},${id},${actor},'draft',${tx.json(body)})`
      await audit(tx, s, actor, '确认业务洞察并模拟', id, {
        option: option.key,
        stamp: choice.stamp,
        model: advice?.receipt.model ?? 'local',
      })
      return { id, stage: 'draft' }
    })
  }
  if (verb === 'discover')
    return discover(db, s, a, c, await context(db, s, a, c), input, undefined, enginesEnabled(s, a, !!c))
  if (verb === 'tasks') {
    return db`select id,stage,coalesce(body->'value'->>'title',left(body->'turns'->0->>'text',60)) as title
      from configuration_plans where space=${s}
      and ${owner ? db`author=${actor} and stage in ('approved','rejected','clarifying','draft')` : db`stage='pending' and author<>${actor}`}
      order by (stage='approved') desc,changed_at desc`
  }
  if (verb === 'overview') {
    const { selected } = z.object({ selected: z.uuid().optional() }).parse(input)
    const rows =
      await db`select p.*, (select j.id from studio_jobs j where j.space=p.space and j.plan=p.id and j.revision=p.revision
      and j.author=${actor} and j.member=${a.identity.user.key} and j.issuer=${a.identity.issuer} and j.state<>'superseded' and j.result is null
      order by j.created_at desc limit 1) job_id from configuration_plans p where space=${s}
      and ${owner ? db`author=${actor}` : db`stage in ('pending','approved','rejected','published')`}
      order by (id=${selected ?? null}::uuid) desc,(stage='pending') desc,changed_at desc limit 40`
    const { base, catalog } = await context(db, s, a, c)
    const targets = await inventory(s, a.identity.issuer).catch(() => [])
    const [binding] =
      owner && targets.some((t) => t.founder)
        ? await db`select issuer,target,fingerprint from foundry_bindings where space=${s}`
        : []
    return {
      background: supportsJobs(a) && !!provider(),
      needsGrant: owner && (await grantStatus(db, s, a)).active === false,
      foundry: targets.length > 0,
      founder: canUseFounder(a, targets, binding),
      engines: enginesEnabled(s, a, !!c),
      provider: provider(),
      plans: rows.map((row) => {
        const { model, rules, flow, access, org } = row.body.base
        return { ...row, body: { ...row.body, base: { model, rules, flow, access, org } } }
      }),
      counts: {
        model: base.model,
        types: catalog.model.types.length,
        rules: catalog.rules.length,
        sources: catalog.sources.length,
        access: base.access,
        linked: !!c,
      },
    }
  }
  if (verb === 'describe' || verb === 'converse') {
    const x = describe
      .extend({
        background: z.uuid().optional(),
        previous: z.object({ question: z.string().max(2500), stamp: z.string().length(64) }).optional(),
      })
      .parse(input)
    if (x.previous) assertSafe(x.previous.question)
    ensure(!!x.id === !!x.revision, '请提供方案版本', 400)
    assertSafe(x.text)
    const id = x.id ?? randomUUID()
    const reference = x.id ? ref.parse({ id, revision: x.revision }) : null
    const prior = reference ? await current(db, s, reference) : null
    ensure(x.text.length >= 3 || prior?.stage === 'clarifying', '请描述要查询或调整的设置', 400)
    if (prior) {
      ensure(prior.author === actor && editable(prior.stage), '该方案不可修改', 403)
      if (prior.body.dispatch) ensure(enginesEnabled(s, a, !!c), '请先恢复本组织的调度引擎', 403)
    }
    if (x.background && !job) {
      const { background, ...safe } = x
      ensure(supportsJobs(a) && provider(), '当前工作区不可后台生成方案', 403)
      return db.begin(async (tx) =>
        enqueue(
          tx,
          s,
          a,
          verb,
          enginesEnabled(s, a, !!c),
          { ...safe, _language: responseLanguage() },
          reference ?? undefined,
          background,
        ),
      )
    }
    const turns: Turn[] = [...(prior?.body.turns ?? []), { who: 'user', text: x.text }]
    ensure(turns.length <= 19, '本方案已有十轮对话，请新建方案', 400)
    const scope = await context(db, s, a, c)
    const { base, catalog } = scope
    catalog.references = await configTerms(
      db,
      s,
      a.identity.issuer,
      a.view.current,
      catalog.model,
      scope.program,
      turns
        .filter((t) => t.who === 'user')
        .map((t) => t.text)
        .join(' '),
    )
    const sourceId = x.discovery ?? prior?.body.discovery?.id
    const discovery = sourceId ? (await implementation(db, s, sourceId, actor, c, scope)).snapshot : undefined
    const vocabulary = discovery
      ? { ...catalog, sources: discovery.feeds.map((t) => t.node + '/' + t.kind) }
      : catalog
    const index =
      !discovery && (verb === 'converse' || prior?.body.studio) ? await settings(db, s, scope) : null
    let differences: Difference[] = []
    const router = index
      ? await understand(scope, index, turns, send, prior?.body.value?.edits, x.previous?.question)
      : null
    if (index && router?.value.mode === 'read') {
      // A model call may outlive a concurrent publication. Refresh the facts after routing.
      const live = router.receipt ? await context(db, s, a, c) : scope
      const facts = router.receipt ? await settings(db, s, live) : index
      const answer = await readSettings(db, s, a, live, facts, router.value, x.text)
      const reading = { ...answer, ...(router.receipt ? { receipt: { model: router.receipt.model } } : {}) }
      if (job) await db.begin((tx) => checkpoint(tx, job, { phase: 'done', reading }))
      return { reading }
    }
    if (index && x.previous) ensure(x.previous.stamp === index.stamp, '查询后配置已改变，请重新查询再调整')
    const receipts = [...(prior?.body.receipts ?? [])]
    if (router?.receipt) receipts.push(router.receipt)
    let value
    let display: Presentation | undefined = router?.display
    if (router?.value.mode === 'ask') {
      value = { questions: [router.value.question] }
    } else if (index && router?.value.mode === 'edit') {
      const instruction = editIntent(router.value.title, router.value.changes)
      const proposal = await prepareEdits(db, db, s, a, c, scope, index, instruction)
      differences = proposal.diffs
      value = proposal.intent
    } else {
      const proposal = await interpret(vocabulary, turns, send, discovery ? modelInput(discovery) : undefined)
      receipts.push(proposal.receipt)
      value = proposal.value
      display = proposal.display
    }
    const receipt = receipts.at(-1)!
    if (x.previous && !prior) turns.unshift({ who: 'assistant', text: '上次查询 · ' + x.previous.question })
    if (discovery && !('questions' in value)) {
      grounded(discovery, value)
      ensure(
        !value.access.length ||
          turns.some(
            (t) =>
              t.who === 'user' &&
              /(授权给|仅可|只看|只能|授予|调整权限|更改权限|修改权限|限制|空闲|访问范围|grant|restrict|limit access)/i.test(
                t.text,
              ),
          ),
        '实施资料不能单独触发权限变更，请在对话中明确授权要求',
        422,
      )
    }
    const stage = 'questions' in value ? 'clarifying' : 'draft'
    const reply = 'questions' in value ? joined(display?.questions) : display?.summary
    turns.push({
      who: 'assistant',
      text: 'questions' in value ? value.questions.join('\n') : value.summary,
      ...(reply ? { display: reply } : {}),
    })
    const body = {
      base,
      turns,
      ...(display ? { display } : {}),
      value,
      ...(discovery ? { discovery } : {}),
      ...(stage === 'draft' && (job ? job.engines : enginesEnabled(s, a, !!c))
        ? { dispatch: initialDispatch() }
        : {}),
      receipts,
      ...(index ? { studio: true, stamp: index.stamp, differences } : {}),
    }
    return db.begin(async (tx) => {
      await lock(tx, s)
      const check = await context(tx, s, a, c)
      ensure(
        isDeepStrictEqual(base, check.base) && (!index || (await settings(tx, s, check)).stamp === index.stamp),
        '生成期间依赖发生变化，请重试',
      )
      if (reference) {
        await current(tx, s, reference, true)
        await supersede(tx, s, id, job?.id)
        await tx`update configuration_plans set revision=revision+1,body=${tx.json(body)},stage=${stage},reviewer=null,review_note=null,reviewed_at=null,changed_at=clock_timestamp() where space=${s} and id=${id}`
      } else {
        await tx`insert into configuration_plans(space,id,author,stage,body) values(${s},${id},${actor},${stage},${tx.json(body)})`
      }
      const created = { id, revision: (x.revision ?? 0) + 1 }
      if (job) {
        const waiting = 'questions' in value
        await checkpoint(tx, job, {
          ref: created,
          phase: waiting ? 'interpret' : 'simulate',
          title: 'title' in value ? value.title : x.text.slice(0, 65),
          question:
            'questions' in value
              ? { kind: 'clarify', message: value.questions.join('\n'), ...(reply ? { display: reply } : {}) }
              : undefined,
        })
      } else if (body.dispatch)
        await enqueue(tx, s, a, 'validate', true, { text: 'title' in value ? value.title : x.text }, created)
      await audit(tx, s, actor, stage === 'draft' ? '生成配置方案' : '澄清配置需求', id, {
        model: receipt.model,
        tokens: receipt.tokens,
        revision: (x.revision ?? 0) + 1,
      })
      return { id, stage }
    })
  }
  if (verb === 'outcome') {
    ensure(c && enginesEnabled(s, a, true), '此组织或身份未启用自动调度', 403)
    allowInsights(a)
    const x = ref.parse(input)
    const row = await current(db, s, x)
    const { id, body } = row
    ensure(
      row.author === actor &&
        row.stage === 'published' &&
        body.dispatch &&
        body.report?.routes.length &&
        body.report.ruleRev !== body.base.rules &&
        body.base.flow === c.version,
      '请选择本人已发布的流程变更',
      403,
    )
    const scope = await context(db, s, a, c)
    ensure(!scope.org || scope.org.company === c.companyId, '组织绑定已变化')
    await liveCheck(s, id, body)
    return outcome(db, s, body.report, c, row.changed_at)
  }
  if (verb === 'orchestrate') {
    const x = ref.parse(input)
    if (!job) {
      ensure(enginesEnabled(s, a, !!c), '此组织或身份未启用自动调度', 403)
      return db.begin(async (tx) => {
        const r = await current(tx, s, x, true)
        ensure(
          r.author === actor && r.stage === 'draft' && r.body.dispatch && r.body.dispatch.phase !== 'done',
          '该方案无需调度',
        )
        const [existing] =
          await tx`select id from studio_jobs where space=${s} and plan=${r.id} and revision=${r.revision} and author=${actor} and issuer=${a.identity.issuer} and member=${a.identity.user.key} and state<>'superseded' and result is null order by created_at desc limit 1`
        if (existing) return { job: existing.id }
        return enqueue(
          tx,
          s,
          a,
          'validate',
          true,
          { text: r.body.value.title },
          x,
          undefined,
          r.body.dispatch.phase,
        )
      })
    }
    ensure(
      job.plan === x.id && job.revision === x.revision && job.author === actor && job.space === s,
      '任务版本不匹配',
      403,
    )
    return db.begin(async (tx) => {
      const state = await current(tx, s, x)
      ensure(
        state.author === actor && state.stage === 'draft' && !!state.body.dispatch === job.engines,
        '仅本人未提交的调度方案可继续',
        403,
      )
      if (job.phase === 'simulate') await lock(tx, s)
      const row = await current(tx, s, x, true)
      const { body, id } = row
      const d = body.dispatch ?? initialDispatch()
      const priorReport = body.report
      ensure(d.phase === job.phase, '任务进度与方案不符')
      const previous = structuredClone(d)
      const before = d.phase
      try {
        if (d.phase === 'simulate') {
          const ctx = await context(tx, s, a, c)
          ensure(isDeepStrictEqual(ctx.base, body.base), '配置已变化，请重新生成方案')
          if (body.studio)
            ensure(body.stamp === (await settings(tx, s, ctx)).stamp, '配置已变化，请重新生成方案')
          const intent = resultSchema.parse(body.value)
          ensure(!('questions' in intent), '请先回答追问')
          const source = body.discovery
            ? await implementation(tx, s, body.discovery.id, actor, c, ctx)
            : undefined
          if (source) {
            ensure(isDeepStrictEqual(source.snapshot, body.discovery), '资料已变化，请重新读取')
            grounded(source.snapshot, intent)
          }
          const report = await preview(tx, (inner) =>
            applyBundle(db, inner, s, a, c, ctx, intent, undefined, source, job.engines),
          )
          if (intent.edits)
            ensure(isDeepStrictEqual(body.differences, report.differences), '变更明细已变化，请重新生成')
          body.report = report
          delete d.error
          if (job.engines) simulated(s, id, body)
          else d.phase = 'done'
        } else {
          const reply = job.input
            ? z.object({ round: z.int().positive(), answers: z.array(z.string()) }).parse(job.input)
            : undefined
          await advance(s, id, body, true, reply)
        }
        const pending = d.graph?.pending
        const question = pending
          ? {
              kind: 'graph' as const,
              message: '请确认图谱映射',
              round: pending.round,
              prompts: pending.prompts,
            }
          : before === 'simulate'
            ? impactQuestion(body.report)
            : undefined
        await checkpoint(tx, job, {
          phase: d.phase,
          question,
          step: d.graph?.step !== previous.graph?.step ? d.graph?.step : undefined,
        })
      } catch (error) {
        if (d.phase !== before) throw error
        if (before === 'simulate') {
          delete body.report
          if (priorReport) body.report = priorReport
        }
        interrupted(d, error)
        await fail(tx, job, error)
      }
      if (isDeepStrictEqual(previous, d)) return { id, dispatch: d, report: body.report }
      if (d.error || before !== d.phase)
        await audit(tx, s, actor, d.error ? '自动调度暂停' : '自动调度验证', id, {
          step: before,
          next: d.phase,
          stamp: d.key ?? '',
          revision: x.revision,
        })
      await tx`update configuration_plans set body=${tx.json(body)},changed_at=clock_timestamp() where space=${s} and id=${id}`
      return { id, dispatch: d, report: body.report }
    })
  }
  ensure(['simulate', 'preview', 'submit', 'review', 'publish'].includes(verb), '不存在的配置中心操作', 404)
  const x = verb === 'review' ? review.parse(input) : ref.parse(input)
  return db.begin(async (tx) => {
    await lock(tx, s)
    const row = await current(tx, s, x, true)
    const { id, body, author } = row
    if (verb !== 'review' || review.parse(input).accept) {
      const [busy] =
        await tx`select 1 from studio_jobs where space=${s} and plan=${id} and revision=${row.revision} and state in ('queued','running','retrying','waiting','failed')`
      ensure(!busy, '后台任务尚未完成，请先处理待确认问题或失败步骤')
    }
    if (verb === 'review') {
      const x = review.parse(input)
      ensure(row.stage === 'pending' && body.report, '请先完成模拟')
      ensure(!owner && author !== actor, '不能审核本人方案', 403)
      if (x.accept && body.dispatch) validateReceipt(s, id, body)
      if (x.accept && body.studio) {
        const now = await context(tx, s, a, c)
        const index = await settings(tx, s, now)
        ensure(body.stamp === index.stamp, '生效配置已变化，请退回后重新模拟')
        if (body.insight)
          ensure(
            body.insight.stamp === (await snapshot(tx, s, c, now, index)).stamp,
            '洞察样本已变化，请退回后重新评估',
          )
      }
      if (x.accept && body.discovery) {
        const ctx = await context(tx, s, a, c)
        const original = await implementation(tx, s, body.discovery.id, author, c, ctx)
        ensure(isDeepStrictEqual(original.snapshot, body.discovery), '提案依据已变化，请重新读取')
      }
      const stage = x.accept ? 'approved' : 'rejected'
      await tx`update configuration_plans set stage=${stage},reviewer=${actor},review_note=${x.note},reviewed_at=clock_timestamp(),revision=revision+1,changed_at=clock_timestamp() where space=${s} and id=${id}`
      await audit(tx, s, actor, x.accept ? '审核通过配置' : '退回配置', id, {
        revision: x.revision,
        note: x.note,
      })
      return { id, stage }
    }
    ensure(owner && author === actor, '仅方案作者可操作', 403)
    const publish = verb === 'publish'
    ensure(
      publish
        ? row.stage === 'approved' && row.reviewer && row.reviewer !== actor && body.report
        : row.stage === 'draft',
      '请先完成方案、模拟及独立审核',
    )
    if (body.dispatch) {
      ensure(enginesEnabled(s, a, !!c), '请先恢复本组织的调度引擎', 403)
      ensure(publish || verb === 'submit', '请在当前方案完成自动验证')
      await liveCheck(s, id, body)
    }
    const ctx = await context(tx, s, a, c)
    ensure(
      isDeepStrictEqual(ctx.base, body.base),
      '模型、权限、岗位、规则或数据源已变化，请补充需求重新生成并模拟',
    )
    if (body.studio) {
      const index = await settings(tx, s, ctx)
      ensure(body.stamp === index.stamp, '配置已变化，请重新查询并模拟')
      if (body.insight) {
        allowInsights(a)
        const live = await snapshot(tx, s, c, ctx, index)
        const selected = live.metrics.options.find((t) => t.key === body.insight.option.key)
        ensure(
          live.stamp === body.insight.stamp &&
            selected &&
            isDeepStrictEqual(selected, body.insight.option) &&
            isDeepStrictEqual(selected.changes, body.value.edits),
          '洞察样本或建议已变化，请重新分析后确认',
        )
      }
      ensure(verb !== 'simulate', '请先预览模拟结果，再提交审核')
    }
    if (verb === 'submit') ensure(body.report, '请先运行模拟验证')
    const intent = resultSchema.parse(body.value)
    ensure(!('questions' in intent), '请先回答追问')
    const source = body.discovery ? await implementation(tx, s, body.discovery.id, author, c, ctx) : undefined
    if (source) {
      ensure(isDeepStrictEqual(source.snapshot, body.discovery), '提案依据已变化，请重新读取')
      grounded(source.snapshot, intent)
    }
    if (publish) {
      const actual = await applyBundle(
        db,
        tx,
        s,
        a,
        c,
        ctx,
        intent,
        {
          id: row.reviewer,
          note: row.review_note,
        },
        source,
        !!body.dispatch,
      )
      ensure(isDeepStrictEqual(body.report, actual), '实际变更与已审核的模拟结果不一致，请重新生成并模拟')
    } else {
      // Exercise real validators and writes. Only the resulting comparison survives the savepoint.
      const priorReport = body.report
      body.report = await preview(tx, (inner) =>
        applyBundle(db, inner, s, a, c, ctx, intent, undefined, source, !!body.dispatch),
      )
      if (verb === 'submit') ensure(isDeepStrictEqual(priorReport, body.report), '模拟结果已改变，请重新验证')
      if (intent.edits)
        ensure(isDeepStrictEqual(body.differences, body.report.differences), '变更明细已变化，请重新生成方案')
    }
    const stage = publish ? 'published' : verb === 'preview' ? 'draft' : 'pending'
    await tx`update configuration_plans set stage=${stage},revision=revision+1,body=${tx.json(body)},changed_at=clock_timestamp() where space=${s} and id=${id}`
    await audit(
      tx,
      s,
      actor,
      publish ? '发布整套配置' : verb === 'preview' ? '模拟验证配置' : '模拟配置并送审',
      id,
      {
        revision: x.revision,
        passed: body.report.passed,
        proofs: body.report.proofs.length,
      },
    )
    return { id, stage }
  })
}

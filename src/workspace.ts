import { randomUUID } from 'node:crypto'
import { goalPrompt, goalIndex } from '../examples/semantic-goals.ts'
import { semanticGoals, semanticGoalAction } from './semantic-goals.ts'
import { governanceQuestion } from '../examples/semantics.ts'
import { terminology, termActions } from './semantics.ts'
import { topic } from '../examples/semantic-trial.ts'
import { learningCommand, feedbackAction, permissions } from './term-learning.ts'
import { analyzeTerms } from './term-discovery.ts'
import { tuningActions, tuningCommand, tune } from './semantic-tuning.ts'
import { followAction, pinOutcome, semanticMember, tracking } from './semantic-outcomes.ts'
import { configurePatrol } from './semantic-health.ts'
import { routeQuery } from './semantic-experiment.ts'
import { recommend } from './semantic-advice.ts'
import { entry, report, catalogStamp } from './term-impact.ts'
import type { Batch } from '../examples/learning.ts'
import { goalActions, isGoal, objectives } from './objectives.ts'
import { planningActions, planExperiments, recordPlans, dismiss } from './experiment-planner.ts'
import { impactAdvice } from './knowledge-impact.ts'
import { refine, isRevision, selectReports } from './knowledge-governance.ts'
import { compose, knowledge, knowledgeActions } from './knowledge.ts'
import { activity } from './knowledge-signals.ts'
import { z } from 'zod'
import { toolsFor, type Tool, type Desk, type RequestItem, type Stage } from '../examples/workspace.ts'
import type { Access } from './access.ts'
import { addLink, lock } from './catalog.ts'
import { audit, type Pool } from './db.ts'
import { verifyAccess } from './foundry-workbench.ts'
import { assertSafe } from './implementation.ts'
import { digest } from '../integrations/engines/snapshot.ts'
import { key, ensure } from './shared.ts'
import { assess, scopedData, type Scope } from './workspace-data.ts'
import { answer, interpret, type Recall } from './workspace-query.ts'
import { checkRequest } from './permissions.ts'
const cursor = z.string().regex(/^[a-f0-9]{64}$/)
const draft = z.strictObject({
  fromId: z.uuid(),
  toId: z.uuid(),
  relation: key,
  basis: z.string().trim().min(3).max(120),
})
const input = z.discriminatedUnion('action', [
  ...knowledgeActions,
  followAction,
  feedbackAction,
  ...tuningActions,
  semanticGoalAction,
  ...termActions,
  ...planningActions,
  ...goalActions,
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('ask'), cursor, question: z.string().trim().min(1).max(2000) }),
  z.strictObject({ action: z.literal('forget'), cursor }),
  z.strictObject({ action: z.literal('preview'), cursor, draft }),
  z.strictObject({ action: z.literal('propose'), cursor, draft, stamp: cursor, id: z.uuid() }),
  z.strictObject({
    action: z.literal('move'),
    cursor,
    check: cursor,
    id: z.uuid(),
    revision: z.number().int().positive(),
    step: z.enum(['prepare', 'approve', 'return', 'publish']),
    note: z.string().trim().min(3).max(240),
  }),
])
type Item = {
  id: string
  from_id: string
  to_id: string
  relation: string
  basis: string
  revision: number
  stage: Stage
  snapshot: string
  model_rev: number
  note: string
  author: string
  prepared_by: string | null
  reviewer: string | null
  impact: string
}
function inspect(v: Scope, r: Item, user: string, tools: Tool[]): RequestItem | undefined {
  const mine = r.author === user
  const left = v.records.get(r.from_id),
    right = v.records.get(r.to_id)
  if (
    !left ||
    !right ||
    (!(mine && tools.includes('suggest')) && !tools.some((t) => ['prepare', 'review', 'publish'].includes(t)))
  )
    return
  const d = { fromId: r.from_id, toId: r.to_id, relation: r.relation, basis: r.basis }
  const current = assess(v, d)
  const active = r.stage !== 'returned' && r.stage !== 'published'
  const stale =
    active &&
    (v.rev !== r.model_rev ||
      current.exists ||
      (r.stage !== 'proposed' &&
        tools.some((t) => ['review', 'prepare', 'publish'].includes(t)) &&
        current.stamp !== r.snapshot))
  const canCheck = tools.includes('review') && !mine && r.prepared_by !== user
  const next =
    r.stage === 'proposed' && tools.includes('prepare')
      ? 'prepare'
      : r.stage === 'pending' && canCheck
        ? 'review'
        : r.stage === 'approved' && tools.includes('publish') && r.reviewer !== user
          ? 'publish'
          : undefined
  return {
    id: r.id,
    revision: r.revision,
    check: digest(JSON.stringify([user, r.id, r.revision, current.stamp])),
    from: current.from,
    to: current.to,
    label: current.label,
    basis: r.basis,
    mine,
    stage: r.stage,
    note: r.note,
    stale,
    next: stale ? undefined : next,
    canReturn: active && (!!next || (tools.includes('prepare') && stale)),
    impact: active ? current.impact : '仅涉及这两条记录及其关联。',
  }
}
export async function desk(
  db: Pool,
  s: string,
  u: Access,
  body: unknown,
  send: typeof fetch = fetch,
): Promise<Desk> {
  const p = u.view.current,
    tools = toolsFor(p)
  checkRequest(p, '/api/workspace')
  ensure(
    u.spaces.some((a) => a.id === s) &&
      u.identity.user.status === 'active' &&
      u.view.subject === u.identity.user.key,
    '当前工作区不可用',
    403,
  )
  const x = input.parse(body)
  assertSafe(x.action === 'discoverTerms' ? x.files.map((f) => f.name) : x)
  const tuning = tuningCommand(x) ? x : undefined
  const termCommand =
    x.action === 'semanticGoal'
      ? { action: 'learning' as const, cursor: x.cursor }
      : tuning
        ? { action: 'learning' as const, cursor: tuning.cursor }
        : x.action === 'submitTerm' ||
            x.action === 'decideTerm' ||
            x.action === 'previewTerm' ||
            learningCommand(x)
          ? x
          : undefined
  const issuer = u.identity.issuer
  // The local sandbox simulates different people. On SSO a profile switch never changes the principal.
  const member = semanticMember(u)
  const version = u.view.version
  const guard = (t: Tool) => ensure(tools.includes(t), '当前身份未获此操作权限', 403)
  await verifyAccess(db, s, u)
  const intent = x.action === 'ask' ? await interpret(x.question, send) : null
  const who = { space: s, member, issuer, profile: p.key, policy: version }
  const execute = (
    plans?: Awaited<ReturnType<typeof planExperiments>>,
    scan?: { stamp: string; batch: Batch; prior?: string },
  ) =>
    db.begin(async (tx) => {
      if (x.action === 'status') await tx`select id from spaces where id=${s} for share`
      else await lock(tx, s)
      await verifyAccess(tx, s, u)
      ensure(u.session.selected.get(s) === p.key, '当前身份已切换，请刷新后重试', 403)
      const [stored] =
        await tx`select turns,revision from workspace_recall where space=${s} and issuer=${issuer}
  and member=${member} and profile=${p.key} and policy=${version}`
      let turns: Recall[] = stored?.turns ?? [],
        revision: number = stored?.revision ?? 0
      // A narrowed grant must not replay an intent that is no longer available.
      turns = turns.filter(
        ({ intent: { type } }) =>
          type === 'help' || type === 'tasks' || tools.includes(type === 'memory' ? 'recall' : type),
      )
      const mark = () =>
        digest(
          JSON.stringify([s, issuer, member, p.key, version, tools, p.orders, p.entries, p.scope, revision]),
        )
      if ('cursor' in x) ensure(x.cursor === mark(), '身份、范围或对话已变化，请刷新后继续')
      const v = await scopedData(tx, s, p, tools.includes('knowledge'))
      const result: Desk = { cursor: mark(), tools, requests: [], history: [] }
      if (x.action === 'ask' || x.action === 'forget') {
        if (x.action === 'forget' || tools.includes('share'))
          await activity(tx, who, x.action === 'forget' ? 'forget' : intent!.type)
        if (x.action === 'forget') {
          turns = []
          await report(tx, who).forget()
          await tx`delete from workspace_recall where space=${s} and issuer=${issuer} and member=${member}
           and profile=${p.key} and policy<${version}`
        } else {
          const previous = turns.at(-1)?.focus
          result.result = answer(v, tools, intent!, x.question, previous)
          turns = [
            ...turns.slice(-7),
            {
              question: x.question,
              when: new Date().toISOString(),
              intent: intent!,
              focus: result.result.focus,
            },
          ]
        }
      }
      result.history = turns.map(({ question, when }) => ({ question, when }))
      if (x.action === 'preview' || x.action === 'propose') {
        guard('suggest')
        const d = x.draft
        const a = assess(v, d)
        const stamp = digest(JSON.stringify([mark(), a.stamp]))
        if (x.action === 'preview') {
          ensure(!a.exists, '这两条记录已有相同关联，无需重复添加')
          result.preview = { ...a, stamp }
        } else {
          const [old] = await tx<
            Item[]
          >`select * from relationship_requests where space=${s} and issuer=${issuer} and id=${x.id}`
          if (old)
            ensure(
              old.author === member &&
                old.from_id === d.fromId &&
                old.to_id === d.toId &&
                old.basis === d.basis &&
                old.relation === d.relation,
              '请求内容已变化，请重新核对',
            )
          else {
            ensure(!a.exists && stamp === x.stamp, '影响范围发生变化，请重新核对')
            const [created] =
              await tx`insert into relationship_requests(space,issuer,id,author,profile,from_id,to_id,relation,basis,model_rev,snapshot,impact,stage)
       values(${s},${issuer},${x.id},${member},${p.key},${d.fromId},${d.toId},${d.relation},${d.basis},${v.rev},${a.stamp},${a.impact},'proposed')
       on conflict do nothing returning id`
            ensure(created, '这个关联已有建议正在办理')
            await pinOutcome(tx, s, u, { kind: 'link', draft: d, id: x.id, scope: v })
            await audit(tx, s, u.actor.id, '提交关联建议', x.id)
          }
        }
      }
      if (x.action === 'move') {
        const [r] = await tx<
          Item[]
        >`select * from relationship_requests where space=${s} and issuer=${issuer} and id=${x.id} for update`
        const shown = r && inspect(v, r, member, tools)
        ensure(shown, '找不到可办理的变更', 403)
        ensure(r.revision === x.revision && shown.check === x.check, '变更已由其他人处理，请刷新')
        ensure(
          x.step === 'return' ? shown.canReturn : shown.next === (x.step === 'approve' ? 'review' : x.step),
          '当前身份或变更状态不允许这项操作，请核对影响范围',
          403,
        )
        const next = (
          { prepare: 'pending', approve: 'approved', publish: 'published', return: 'returned' } as const
        )[x.step]
        const d = { fromId: r.from_id, toId: r.to_id, relation: r.relation, basis: r.basis }
        const checked = assess(v, d)
        const link = x.step === 'publish' ? await addLink(tx, s, u.actor, d) : null
        await tx`update relationship_requests set stage=${next},revision=revision+1,note=${x.note},
    prepared_by=${x.step === 'prepare' ? member : r.prepared_by},reviewer=${x.step === 'approve' ? member : r.reviewer},
    snapshot=${x.step === 'prepare' ? checked.stamp : r.snapshot},impact=${x.step === 'prepare' ? checked.impact : r.impact},
    link_id=${link?.id ?? null},published_by=${link ? member : null},changed_at=now()
    where space=${s} and issuer=${issuer} and id=${x.id} and revision=${x.revision}`
        const action = (
          {
            prepare: '关联核对送审',
            approve: '关联审核通过',
            return: '退回关联建议',
            publish: '发布关联',
          } as const
        )[x.step]
        await audit(tx, s, u.actor.id, action, x.id, { note: x.note, revision: x.revision + 1 })
      }
      const inbox = await tx<Item[]>`select * from relationship_requests where space=${s} and issuer=${issuer}
   and (${tools.some((t) => ['prepare', 'review', 'publish'].includes(t))} or author=${member})
   order by stage in ('published','returned'),changed_at desc`
      result.requests = inbox.flatMap((r) => inspect(v, r, member, tools) ?? [])
      const command =
        isRevision(x) ||
        x.action === 'compose' ||
        x.action === 'submitKnowledge' ||
        x.action === 'reviewKnowledge'
          ? x
          : undefined
      if (
        (x.action === 'status' ||
          isGoal(x) ||
          x.action === 'planExperiments' ||
          x.action === 'dismissExperiment' ||
          termCommand ||
          x.action === 'trackSemantic' ||
          x.action === 'rateLookup' ||
          command) &&
        turns.length
      ) {
        const prior = turns.at(-1)!
        result.result = answer(v, tools, prior.intent, prior.question, prior.focus)
      }
      result.memory = await knowledge(
        tx,
        who,
        p,
        v,
        u.actor.id,
        turns.at(-1)?.question ?? '',
        result.result?.focus,
        command,
      )
      if (x.action === 'planExperiments' || x.action === 'dismissExperiment') {
        guard('govern')
        guard('share')
        if (x.action === 'dismissExperiment' || plans) {
          const g = result.memory?.governance
          if (x.action === 'dismissExperiment') await dismiss(tx, who, u.actor.id, g, x.key)
          else await recordPlans(tx, who, u.actor.id, g, plans!)
          result.memory = await knowledge(
            tx,
            who,
            p,
            v,
            u.actor.id,
            turns.at(-1)?.question ?? '',
            result.result?.focus,
          )
        }
      }
      if (x.action === 'previewImpact') {
        const g = result.memory?.governance
        const report = g?.reports.find((r) => r.id === x.id)
        ensure(report?.canPropose, '当前岗位或范围不能评估这条知识', 403)
        ensure(
          g?.preview && (!x.optimize || x.optimize === g.preview.impact.stamp),
          '修订或案件已变化，请重新回放',
        )
      }
      if (
        tools.includes('records') ||
        termCommand ||
        x.action === 'trackSemantic' ||
        x.action === 'rateLookup'
      ) {
        guard('records')
        if (scan)
          ensure((await report(tx, who).latest())?.id === scan.prior, '候选批次已变化，请重新打开术语治理')
        const navigate = x.action === 'ask' && governanceQuestion(x.question) && permissions(p).canLearn
        const terms = await terminology(
          tx,
          who,
          p,
          v,
          u.actor.id,
          result.memory,
          navigate ? { action: 'learning', cursor: mark() } : termCommand,
          turns,
          scan?.batch,
        )
        if (scan) ensure(catalogStamp(terms.assets) === scan.stamp, '业务定义或术语版本已变化，请刷新')
        if (tuning?.action === 'semanticPatrol') await configurePatrol(tx, who, u, tuning)
        if (terms.learning) {
          const goals = await semanticGoals(
            tx,
            who,
            u,
            x.action === 'semanticGoal' ? x.command : undefined,
            x.action === 'ask' && goalPrompt(x.question) && !goalIndex(x.question) ? x.question : undefined,
          )
          terms.learning.tuning = await tune(
            tx,
            who,
            p,
            u.actor.id,
            terms.assets,
            v,
            result.memory,
            turns,
            terms.learning,
            tuning,
            undefined,
            u.view.mode === 'demo',
          )
          terms.learning.tuning.operations!.goals = goals
        }
        result.terms = terms
        const turn = turns.at(-1)
        if (x.action === 'rateLookup') {
          ensure(
            !terms.canLearn &&
              turn?.observation === x.id &&
              !!topic(turn.question) &&
              ['records', 'memory', 'knowledge'].includes(turn.intent.type),
            '提问已不在当前对话中，请刷新',
            404,
          )
          ensure(!x.contribute || tools.includes('share'), '当前身份未获此操作权限', 403)
          const phrase = x.contribute ? topic(turn.question) : undefined
          if (phrase) assertSafe(phrase)
          await report(tx, who).label([turn], terms.assets, x.id, x.expected, x.relevant, phrase)
        }
        if (turn && result.result) {
          const q = turn.question
          const { match, open, optimized, exposure } = await routeQuery(
            tx,
            who,
            terms.assets,
            turn,
            result.memory,
            x.action === 'ask',
          )
          terms.optimized = optimized || undefined
          terms.match = match
          terms.open = open || !!termCommand
          if (open) {
            result.result = { type: 'records', title: '业务术语', summary: '', lines: [] }
          } else if (match.ids.length && !match.ambiguous) {
            const prior = x.action === 'ask' ? turns.at(-2)?.focus : turn.focus
            result.result = answer(v, tools, turn.intent, q, prior, match.ids)
            if (x.action === 'ask') turn.focus = result.result.focus
          }
          if (x.action === 'ask') {
            const flags = await report(tx, who).observe(
              turn,
              {
                predicted: match.ids,
                ambiguous: match.ambiguous,
                recalled: result.memory?.matched ?? [],
              },
              exposure,
            )
            if (terms.canLearn && flags?.length) terms.prompt = flags
          }
        }
        if (
          !terms.canLearn &&
          turn?.observation &&
          terms.assets.length &&
          ['ask', 'rateLookup', 'status'].includes(x.action)
        ) {
          const [sample] = await report(tx, who).samples([turn], terms.assets)
          if (sample?.eligible)
            terms.feedback = { sample, shareable: tools.includes('share') ? topic(turn.question) : undefined }
        }
        if (x.action === 'trackSemantic') ensure(turn?.observation === x.id, '提问已不在当前对话中，请刷新')
        if (turn?.observation && ['ask', 'status', 'rateLookup', 'trackSemantic'].includes(x.action)) {
          terms.tracking = await tracking(
            tx,
            who,
            p,
            v,
            terms.assets,
            turn.observation,
            x.action === 'trackSemantic' ? x : undefined,
          )
        }
        if (termCommand) terms.open = true
      }
      if (x.action === 'ask' || x.action === 'forget') {
        await tx`insert into workspace_recall(space,issuer,member,profile,policy,revision,turns)
    values(${s},${issuer},${member},${p.key},${version},${++revision},${tx.json(turns)})
    on conflict (space,issuer,member,profile,policy) do update set turns=excluded.turns, revision=excluded.revision,changed_at=now()`
        result.cursor = mark()
      }
      result.goals = await objectives(
        { tx, who, u, v, g: result.memory?.governance },
        turns.at(-1)?.question ?? '',
        isGoal(x) ? x : undefined,
      )
      return result
    })
  const data = await execute()
  if (x.action === 'suggestOptimization') {
    const { assets, learning } = data.terms!
    const advice = await recommend(assets, learning!.tuning!.ideas)
    const fresh = await execute()
    ensure(catalogStamp(fresh.terms!.assets) === catalogStamp(assets), '业务定义或术语版本已变化，请刷新')
    const current = fresh.terms!.learning!.tuning!
    current.model = advice ? 'unresolved' : 'unavailable'
    for (const i of current.ideas) {
      const hint = advice?.get(i.key)
      if (hint && !i.target && !i.conflict && fresh.terms!.assets.some((a) => a.editable && a.id === hint)) {
        i.target = hint
        i.why = 'model'
        current.model = 'used'
      }
    }
    return fresh
  }
  if (x.action === 'enrichTerm') {
    const { assets, learning } = data.terms!
    const batch = learning!.batch!
    const term = batch.items.find((c) => c.id === x.candidate)!
    const evidence = [term.words[0], Object.values(term.definitions).join(' ')].filter(Boolean).join('：')
    const generated = await analyzeTerms([], [evidence], true, [])
    const hint = generated.items.find((c) => c.ai && c.words.includes(term.words[0]))
    ensure(hint?.suggested, '本机模型未返回可核对的定义')
    term.ai = true
    term.suggested = hint.suggested
    return execute(undefined, {
      stamp: catalogStamp(assets),
      prior: batch.id,
      batch: { ...batch, id: randomUUID(), model: 'used' },
    })
  }
  if (x.action === 'discoverTerms') {
    const questions = x.history ? data.history.map((t) => t.question).filter((q) => !entry(q)) : []
    const { assets, learning } = data.terms!
    // File parsing and optional offline inference never hold a workspace lock.
    const batch = await analyzeTerms(x.files, questions, x.model, assets)
    return execute(undefined, { stamp: catalogStamp(assets), batch, prior: learning?.batch?.id })
  }
  if (x.action === 'planExperiments') {
    const plans = await planExperiments(data.memory?.governance, x.keys, send)
    return plans.length ? execute(plans) : data
  }
  if (x.action === 'previewImpact' && x.optimize) {
    const advice = await impactAdvice(data.memory!.governance!.preview!.impact, send)
    const fresh = await execute()
    Object.assign(fresh.memory!.governance!.preview!, advice)
    return fresh
  }
  if (x.action === 'refineRevision') {
    const reports = selectReports(data.memory?.governance, x.tokens)
    const advice = await refine(reports, send)
    const fresh = await execute()
    selectReports(fresh.memory?.governance, x.tokens)
    fresh.memory!.governance!.advice = advice
    return fresh
  }
  if (x.action !== 'compose') return data
  const selected = data.memory?.candidates.find((c) => c.key === x.key)
  ensure(selected, '请选择当前可用的建议')
  const draft = await compose(selected, send)
  // No database locks during the model call. Re-read identity, policy, cursor and sources.
  const fresh = await execute()
  ensure(fresh.memory && fresh.memory.candidates.some((c) => c.key === x.key), '原始依据已经变化，请刷新后重试')
  fresh.memory.draft = draft
  return fresh
}

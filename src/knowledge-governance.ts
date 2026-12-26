import {
  trialOptions,
  rolloutSchema,
  trialReports,
  decisionActions,
  planFor,
  handleDecision,
} from './knowledge-trials.ts'
import { operations, selection } from './experiment-planner.ts'
import { trialSignals } from './trial-evaluation.ts'
import { authority } from './org-access.ts'
import { defaultAssumptions, type Impact, type Assumptions } from '../examples/knowledge-impact.ts'
import { settingsSchema, replayImpact, trackImpact, recurringCheck } from './knowledge-impact.ts'
import { z } from 'zod'
import type { Profile } from '../examples/access.ts'
import { toolsFor } from '../examples/workspace.ts'
import { type Report, type Issue, type Governance, issueLabels } from '../examples/governance.ts'
import type { Row } from './knowledge.ts'
import { audit, type DB } from './db.ts'
import { assertSafe, fingerprint } from './implementation.ts'
import { askModel } from './model-gateway.ts'
import { ensure } from './shared.ts'
import type { Identity } from './knowledge-signals.ts'
import { compare, deviations, measure, observations, recommend, total } from './knowledge-analytics.ts'

const cursor = z.string().regex(/^[a-f0-9]{64}$/)
const target = { cursor, id: z.uuid(), token: cursor }
const wording = z.string().trim().min(6).max(500)
type Draft = { id: string; token: string; wording: string; settings?: Assumptions }
export const revisionActions = [
  ...decisionActions,
  z.strictObject({
    action: z.literal('previewImpact'),
    ...target,
    wording,
    settings: settingsSchema,
    optimize: cursor.optional(),
  }),
  z.strictObject({
    action: z.literal('refineRevision'),
    cursor,
    tokens: z
      .array(cursor)
      .min(1)
      .max(4)
      .refine((list) => new Set(list).size === list.length),
  }),
  z.strictObject({
    action: z.literal('proposeRevision'),
    ...target,
    request: z.uuid(),
    wording,
    settings: settingsSchema.optional(),
    rollout: rolloutSchema.optional(),
    brief: cursor.optional(),
    impactStamp: cursor.optional(),
    reason: z.string().trim().min(3).max(240),
  }),
  z.strictObject({
    action: z.literal('reviewRevision'),
    ...target,
    request: z.uuid(),
    impactStamp: cursor.optional(),
    rolloutStamp: cursor.optional(),
    step: z.enum(['approve', 'reject', 'cancel']),
    note: z.string().trim().min(3).max(240),
  }),
] as const
type Command = z.infer<(typeof revisionActions)[number]>
export function isRevision(c: { action: string }): c is Command {
  return [
    'requestTrial',
    'decideTrial',
    'previewImpact',
    'proposeRevision',
    'reviewRevision',
    'refineRevision',
  ].includes(c.action)
}
type Context = { who: Identity; profile: Profile; rows: Row[]; valid: (r: Row) => boolean; actor: string }

export async function analyze(tx: DB, ctx: Context, draft?: Draft): Promise<Governance | undefined> {
  const { who, profile, valid } = ctx
  const tools = toolsFor(profile)
  if (!tools.includes('govern')) return
  const { space, issuer, policy, member } = who
  const rows = ctx.rows.filter(
    (r) => r.state === 'published' && r.audience.some((role) => role === profile.key),
  )
  const ids = rows.map((r) => r.id)
  const samples = await observations(tx, who, ids)
  const org = await authority(tx, space)
  const trials = await trialReports(
    tx,
    who,
    ids,
    samples,
    trialOptions(org, issuer, []),
    tools.includes('share'),
    tools.includes('curate'),
  )
  const editions = ids.length
    ? await tx`select e.*,c.impact from lesson_editions e left join lesson_changes c
      on (e.space,e.issuer,e.lesson_id,e.revision)=(c.space,c.issuer,c.lesson_id,c.base_revision+1) and c.state='approved'
      where e.space=${space} and e.issuer=${issuer} and e.lesson_id in ${tx(ids)} order by edition desc`
    : []
  const changes = ids.length
    ? await tx`select distinct on (lesson_id) c.*, (select b.source from optimization_briefs b where (b.space,b.issuer,b.lesson_id,b.snapshot)=(c.space,c.issuer,c.lesson_id,c.brief)) as initiated from lesson_changes c where space=${space} and issuer=${issuer} and lesson_id in ${tx(ids)} order by lesson_id,submitted_at desc`
    : []
  const active = rows.filter((r) => valid(r) && !r.expired)
  let preview: Governance['preview']
  const reports: Report[] = rows.map((r) => {
    const allowed = valid(r),
      history = editions.filter((v) => v.lesson_id === r.id)
    const cohort = samples.filter((t) => t.lesson_id === r.id)
    const options = trialOptions(org, issuer, r.audience)
    const historyOfTrials = allowed ? trials.filter((x) => x.lesson === r.id).map((x) => x.trial) : []
    const trial = historyOfTrials.find((t) => t.state === 'running')
    const pastTrials = historyOfTrials.filter((t) => t.state !== 'running')
    const revisionDraft =
      !trial && pastTrials[0]?.state === 'revise' && pastTrials[0].version + 1 === history[0]?.edition
        ? pastTrials[0].wording
        : undefined
    const current = cohort.filter((t) => t.revision === r.revision)
    const versions = history.map((v) => ({
      number: v.edition as number,
      revision: v.revision as number,
      published: v.published_at.toISOString(),
      wording: allowed ? v.guidance : '',
      note: allowed ? v.note : '',
      metrics: measure(cohort.filter((t) => t.revision === v.revision)),
      tracking:
        allowed && v.impact
          ? trackImpact(
              cohort.filter((t) => t.revision === v.revision),
              v.impact as Impact,
            )
          : undefined,
    }))
    ensure(versions[0]?.revision === r.revision && r.valid_until, '知识版本缺失，请重新核对')
    const metrics = total(versions.map((v) => v.metrics))
    const findings: Issue[] = []
    if (!allowed)
      findings.push({
        kind: 'outdated',
        detail: '原始资料、关联或规则已发生变化。请先恢复有效依据，再提交新知识。',
      })
    else if (r.expired)
      findings.push({ kind: 'expired', detail: '已暂停引用。复核原始制度、适用条件和有效期后才能续用。' })
    else {
      if (r.valid_until.getTime() - Date.now() <= 14 * 86400000)
        findings.push({ kind: 'expiring', detail: '有效期不足 14 天，请核对是否仍需沿用。' })
      for (const peer of active) {
        const issue = compare(r, peer)
        if (issue) findings.push(issue)
      }
      findings.push(...deviations(versions[0].metrics))
      const follow = versions[0].tracking
      if (follow?.alerts.length)
        findings.push({ kind: 'drift', detail: follow.alerts.join('、') + '。' + follow.next })
    }
    if (trial) findings.unshift({ kind: 'experiment', detail: trial.result.summary })
    const old = changes.find((c) => c.lesson_id === r.id)
    const pending = old?.state === 'pending' ? old : undefined
    const replaced = ctx.rows.some(
      (x) =>
        x.slot === r.slot &&
        x.id !== r.id &&
        ['published', 'pending'].includes(x.state) &&
        (!x.expired || x.state === 'pending'),
    )
    const token = fingerprint([
      space,
      issuer,
      r.id,
      r.revision,
      policy,
      r.audience,
      r.valid_until.getTime(),
      allowed,
      replaced,
      findings,
      findings.flatMap((i) => (i.peer ? [rows.find((p) => p.id === i.peer)?.revision] : [])),
      versions[0].metrics,
      ...(trial ? [trial.stamp, !!trial.pending] : []),
      ...(versions[0].tracking ? [versions[0].tracking.actual] : []),
    ])
    const makeImpact = (text: string, settings: Assumptions) =>
      replayImpact(current, versions[0].number, token, r.guidance, text, settings)
    if (allowed && draft?.id === r.id && draft.token === token && tools.includes('share'))
      preview = { impact: makeImpact(draft.wording, draft.settings ?? defaultAssumptions) }
    const saved: Impact | undefined = pending?.impact ?? undefined
    const reviewable = r.audience.includes('reviewer')
    const stale =
      pending &&
      (pending.snapshot !== token ||
        pending.base_revision !== r.revision ||
        pending.policy !== policy ||
        (pending.rollout &&
          (r.expired ||
            options.version !== pending.rollout.orgVersion ||
            (pending.rollout.post && !options.posts.some((p) => p.id === pending.rollout.post)))) ||
        !allowed ||
        replaced ||
        !saved ||
        fingerprint(saved) !== fingerprint(makeImpact(pending.guidance, saved.settings)))
    return {
      id: r.id,
      trial,
      pastTrials,
      revisionDraft,
      options:
        allowed && !r.expired && tools.includes('share') && options.profiles.length ? options : undefined,
      revision: r.revision,
      title: r.title,
      days: r.lifetime,
      reviewable,
      scenario: r.scenario ?? undefined,
      until: r.valid_until.toISOString(),
      guidance: allowed ? r.guidance : '',
      evidence: allowed ? r.evidence : '原依据已失效',
      metrics,
      versions,
      findings,
      token,
      suggestion: allowed
        ? recommend(r.guidance, findings, versions[0].metrics, recurringCheck(current, r.guidance)).trim()
        : '',
      canPropose: !trial && reviewable && tools.includes('share') && allowed && !replaced && !pending,
      change: pending
        ? {
            id: pending.id,
            initiated: pending.initiated ?? undefined,
            rollout: allowed ? (pending.rollout ?? undefined) : undefined,
            rolloutStamp:
              allowed && pending.rollout ? fingerprint([pending.id, pending.rollout, saved?.stamp]) : undefined,
            impact: allowed ? saved : undefined,
            wording: allowed ? pending.guidance : '',
            reason: allowed ? pending.rationale : '',
            stale: !!stale,
            canReview: tools.includes('curate') && pending.author !== member,
            canCancel: pending.author === member,
          }
        : undefined,
      lastReturn: allowed && old?.state === 'rejected' ? old.note : undefined,
    }
  })
  reports.sort(
    (a, b) =>
      Number(!!(b.change || b.trial?.pending)) - Number(!!(a.change || a.trial?.pending)) ||
      Number(!!b.trial?.result.paused) - Number(!!a.trial?.result.paused) ||
      b.findings.length - a.findings.length ||
      a.title.localeCompare(b.title, 'zh'),
  )
  const usable = new Set(active.map((r) => r.id))
  return {
    reports,
    operations: await operations(
      tx,
      who,
      reports.filter((r) => usable.has(r.id)),
      samples,
    ),
    preview,
    alerts: reports.filter((r) => r.findings.length).length,
    reviews: reports.filter((r) => r.change?.canReview || r.trial?.pending?.canReview).length,
    metrics: total(reports.map((r) => r.metrics)),
  }
}

export async function revise(tx: DB, ctx: Context, cmd: Command) {
  if (cmd.action === 'refineRevision' || cmd.action === 'previewImpact') return // Checked against the scoped response before and after the model call.
  const { who, actor } = ctx,
    { space, issuer, member, policy } = who
  // Receipt writers may finalize a run independently of the workspace lock.
  if (
    (cmd.action === 'reviewRevision' || cmd.action === 'decideTrial') &&
    cmd.step === 'approve' &&
    toolsFor(ctx.profile).includes('curate')
  ) {
    await tx`select r.id from runs r join run_lessons u on (r.space,r.id)=(u.space,u.run_id)
     where u.space=${space} and u.issuer=${issuer} and u.lesson_id=${cmd.id} order by r.id for share of r`
  }
  const view = await analyze(tx, ctx, cmd.action === 'proposeRevision' ? cmd : undefined)
  const report = view?.reports.find((r) => r.id === cmd.id)
  ensure(report, '没有可治理的知识，请检查岗位和授权范围', 403)
  if (cmd.action === 'requestTrial' || cmd.action === 'decideTrial')
    return handleDecision(tx, who, actor, report, cmd)
  if (cmd.action === 'reviewRevision') {
    const change = report.change
    ensure(
      change && change.id === cmd.request && (cmd.step === 'cancel' ? change.canCancel : change.canReview),
      '修订不存在或当前身份不能审核',
      403,
    )
    const next = cmd.step === 'approve' ? 'approved' : cmd.step === 'reject' ? 'rejected' : 'cancelled'
    if (cmd.step === 'approve') {
      ensure(!change.stale && cmd.token === report.token, '依据、授权或办理结果已变化，请退回后重新核对')
      ensure(
        change.impact && (!(report.scenario || cmd.impactStamp) || cmd.impactStamp === change.impact.stamp),
        '请重新核对送审时的回放结果',
      )
      ensure(cmd.rolloutStamp === change.rolloutStamp, '请重新核对灰度范围')
      const [fresh] =
        await tx`update enterprise_lessons set guidance=${change.wording}, revision=revision+1,valid_until=now()+lifetime*interval '1 day'
     where space=${space} and issuer=${issuer} and id=${report.id} and revision=${report.revision} and state='published' returning revision,valid_until`
      ensure(fresh, '知识已变化，请重新核对')
      const [edition] =
        await tx`insert into lesson_editions(space,issuer,lesson_id,revision,edition,guidance,author,reviewer,note,published_at,valid_until)
     select space,issuer,lesson_id,${fresh.revision},${report.versions[0].number + 1},guidance,author,${member},${cmd.note},now(),${fresh.valid_until}
     from lesson_changes where space=${space} and issuer=${issuer} and id=${cmd.request} and state='pending' and author<>${member} and snapshot=${cmd.token} returning edition`
      ensure(edition, '请重新核对送审版本')
      if (change.rollout)
        await tx`insert into lesson_trials(space,issuer,lesson_id,id,original,candidate,percent)
        values(${space},${issuer},${report.id},${cmd.request},${report.revision},${fresh.revision},${change.rollout.percent})`
    }
    const [done] =
      await tx`update lesson_changes set state=${next},reviewer=${member},decided_at=now(),note=${cmd.note}
   where space=${space} and issuer=${issuer} and id=${cmd.request} and state='pending' returning id`
    ensure(done, '修订已处理')
    await audit(
      tx,
      space,
      actor,
      { approve: '审核发布知识修订', reject: '退回知识修订', cancel: '撤回知识修订' }[cmd.step],
      report.id,
      { change: change.id, base: report.revision },
    )
    return
  }
  ensure(toolsFor(ctx.profile).includes('share'), '当前岗位不能提交修订', 403)
  const rollout =
    cmd.rollout && report.options ? planFor(cmd.rollout, report.options, report.scenario ?? null) : null
  ensure(!cmd.rollout || rollout, '当前知识不能试用', 403)
  const [prior] =
    await tx`select * from lesson_changes where space=${space} and issuer=${issuer} and id=${cmd.request}`
  if (prior) {
    ensure(
      prior.author === member &&
        prior.snapshot === cmd.token &&
        prior.lesson_id === cmd.id &&
        prior.guidance === cmd.wording &&
        prior.brief === (cmd.brief ?? null) &&
        prior.rationale === cmd.reason &&
        fingerprint(prior.rollout) === fingerprint(rollout) &&
        fingerprint(prior.impact?.settings ?? null) === fingerprint(cmd.settings ?? defaultAssumptions) &&
        (!(report.scenario || cmd.impactStamp) || prior.impact?.stamp === cmd.impactStamp),
      '提交内容已变化',
    )
    return
  }
  ensure(report.canPropose && report.token === cmd.token, '版本、范围或业务结果已变化，请刷新后重新核对')
  ensure(
    cmd.wording !== report.guidance || report.findings.some((i) => ['expired', 'expiring'].includes(i.kind)),
    '请先修订知识内容',
  )
  ensure(!report.revisionDraft || cmd.wording !== report.revisionDraft, '请先调整上次试用的内容')
  if (cmd.brief) {
    const [{ brief }] = selection(view, [cmd.brief])
    ensure(
      brief.id === report.id && brief.draft && rollout && rollout.profile && rollout.percent <= 50,
      '请核对实验草案、办理身份与试用比例，最多 50%',
    )
  }
  const impact = view?.preview?.impact
  ensure(
    impact && (!(report.scenario || cmd.impactStamp) || impact.stamp === cmd.impactStamp),
    '回放缺失或案件、修订内容和估算条件已变化，请重新回放',
  )
  const [insert] =
    await tx`insert into lesson_changes(space,issuer,id,lesson_id,base_revision,policy,finding,snapshot,guidance,rationale,author,impact,rollout,brief)
  values(${space},${issuer},${cmd.request},${cmd.id},${report.revision},${policy},${report.findings.map((i) => i.kind).join(',')},${cmd.token},${cmd.wording},${cmd.reason},${member},${tx.json(impact)},${rollout ? tx.json(rollout) : null},${cmd.brief ?? null})
  on conflict do nothing returning id`
  ensure(insert, '已有修订正在审核')
  await audit(tx, space, actor, '提交知识修订', cmd.id, { change: cmd.request, base: report.revision })
}

export function selectReports(view: Governance | undefined, tokens: string[]) {
  return tokens.map((token) => {
    const r = view?.reports.find((item) => item.token === token)
    ensure(
      r && (r.canPropose || r.trial?.canRequest) && r.findings.length,
      '知识依据、反馈或权限已变化，请刷新后再试',
      403,
    )
    return r
  })
}

// Use local topic classification. The provider gets no workspace, case, user, date or raw text.
function features(r: Report, index: number) {
  const context = r.title + ' ' + r.guidance
  const m = r.versions[0].metrics
  const topic = m.period
    ? '跨期分摊月份'
    : /分摊|费用|成本/.test(context)
      ? '成本分摊'
      : /退货|物流|运单/.test(context)
        ? '退货物流'
        : /到账|退款/.test(context)
          ? '退款到账'
          : /设备|交接/.test(context)
            ? '设备交接'
            : '业务记录'
  const follow = r.versions[0].tracking
  return {
    index,
    topic,
    signals: r.trial ? [issueLabels.experiment] : [...new Set(r.findings.map((i) => issueLabels[i.kind]))],
    outcomes: r.trial ? undefined : m,
    experiment: r.trial ? trialSignals(r.trial.result) : undefined,
    afterRelease:
      !r.trial && follow?.alerts.length ? { samples: follow.actual.cases, gaps: follow.alerts } : undefined,
  }
}
export async function refine(reports: Report[], send: typeof fetch) {
  const rows = reports.map(features)
  const { value } = await askModel(
    '为每条企业知识判断最值得优先处理的风险，并给出一句可加入操作规范的具体复核建议。优先处理冲突和过期，结合未采纳和返工次数判断执行偏差，区分最终达标和中途退回。出现发布后偏差时结合 gaps 提出下一次核对步骤，样本少时提示观察。如有 experiment，优先给出新版试用建议，priority 必须为“新版试用”，只用 experiment 的同期结果，避免因果推断。严格按照 recommendation 选择继续观察(wait)、小幅扩大(expand)、修订(revise)或回滚(rollback)，用两组指标变化说明理由，强调独立审核。不可臆测原因、阈值或权限。只返回 JSON {"items":[{"index":0,"priority":"原样选取一项 signals","advice":"中文建议，100 字以内"}]}。所有 index 各返回一次。',
    JSON.stringify(rows),
    z.strictObject({
      items: z
        .array(
          z.strictObject({
            index: z
              .number()
              .int()
              .min(0)
              .max(rows.length - 1),
            priority: z.string().max(12),
            advice: z.string().trim().min(6).max(110),
          }),
        )
        .length(rows.length),
    }),
    send,
  )
  assertSafe(value)
  ensure(new Set(value.items.map((x) => x.index)).size === rows.length, '模型未能区分知识条目', 422)
  return value.items.map((item) => {
    ensure(rows[item.index].signals.includes(item.priority), '模型选择了未经核实的风险', 422)
    return { token: reports[item.index].token, priority: item.priority, text: item.advice }
  })
}

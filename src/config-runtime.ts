import { verifyNewNames } from './semantics.ts'
import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { prepareEdits } from './studio-edits.ts'
import { settings } from './studio-catalog.ts'
import { replayHistory } from './history-replay.ts'
import type { Discovery, LocalSample } from './implementation.ts'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import type { DB, Pool } from './db.ts'
import { model, saveModel } from './catalog.ts'
import { ensure, type Actor, type Model } from './shared.ts'
import { accessCommand, type Access } from './access.ts'
import { mappedValues } from './routing.ts'
import { ready } from '../examples/recovery.ts'
import { editRules, evaluate, type Spec } from './rulebook.ts'
import { configCommand } from './proof-config.ts'
import { feedCommand, resolveFeed } from './feeds.ts'
import { authority } from './org-access.ts'
import { can, eligibleProfiles, inRange } from '../examples/access.ts'
import { eligible, routeFor } from '../examples/organization.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import type { Intent, Catalog } from './config-language.ts'
import { mergeOntology, routeRule, defaultProgram, demoSource, trialInput } from './config-compiler.ts'

export async function context(tx: DB, s: string, a: Access, c: Connection | null) {
  const [space] = await tx`select model_rev,edit_seq,draft from spaces where id=${s}`
  ensure(space, '找不到组织空间', 404)
  const definition: Model = space.model_rev ? (await model(tx, s)).definition : { types: [], links: [] }
  const [rules] =
    await tx`select rev,program from rule_versions where space=${s} and state='published' order by rev desc limit 1`
  const [access] = await tx`select version from access_versions where space=${s} order by version desc limit 1`
  ensure((access?.version ?? 0) === a.view.version, '访问策略有更新，请刷新后重试')
  const org = await authority(tx, s)
  const feeds =
    await tx`select id,node,config->>'kind' as kind,current_batch,enabled,fault from proof_feeds where space=${s} order by id`
  const program: Spec[] = rules?.program ?? []
  const catalog: Catalog = {
    model: definition,
    linked: !!c,
    steps: c?.steps.map((t) => t.code) ?? [],
    sources: feeds.map((f) => f.node + '/' + f.kind),
    rules: program.map((t) => t.step + ' ' + t.label),
    roles: a.policy.profiles.map((p) => p.label),
  }
  const [vocabulary] = await tx`select count(*)::int as editions from studio_terms
    where space=${s} and issuer=${a.identity.issuer} and state='published' and target not like 'knowledge:%'`
  const base = {
    ...(vocabulary.editions ? { terminology: vocabulary.editions } : {}),
    model: space.model_rev,
    seq: space.edit_seq,
    rules: rules?.rev ?? null,
    access: a.view.version,
    org: org?.version ?? 0,
    flow: c?.version ?? null,
    directory: createHash('sha256')
      .update(JSON.stringify([a.identity.issuer, a.identity.directory, org?.directory]))
      .digest('hex'),
    batches: feeds.map((f) => [f.id, f.current_batch, f.enabled, !!f.fault]),
  }
  return { base, catalog, program, org, feeds, draft: space.draft }
}

// Replay current published facts on each requested route, including follow-on checks.
async function impacts(tx: DB, s: string, model: Model, program: Spec[], intent: Intent) {
  const result: { scenario: string; entry: string; nodes: string[] }[] = []
  if (!intent.routes.length) return result
  const samples = await tx`select sc.code,jsonb_object_agg(o.kind||'.'||f.property,f.val) as facts
    from scenarios sc join objects o on o.space=sc.space and sc.object_ids->>o.kind=o.id::text
    join facts f on f.space=sc.space and f.object_id=o.id and f.superseded_by is null
    join evidence e on e.space=sc.space and e.fact_id=f.id
    join sources u on u.space=sc.space and u.id=e.source_id and u.state='published' and (u.valid_until is null or u.valid_until>now())
    where sc.space=${s} and sc.code in ('D1010-L1','D1011-L1','D1012-L1','D1013-L1') group by sc.code order by sc.code`
  for (const { code, facts } of samples) {
    for (const entry of ['native', 'agent'] as const) {
      const nodes: string[] = []
      for (const node of ['O04', 'O09', 'R12']) {
        if (!intent.routes.some((r) => r.node === node && r.entries.includes(entry))) continue
        if (node === 'O04' && facts['Policy.path'] !== '退货退款') continue
        const rule = program.find(
          (t) => t.binding?.node === node && t.binding.pass === 'resume' && t.binding.entries.includes(entry),
        )!
        const b = rule.binding!
        if (!evaluate(model, rule, undefined, mappedValues(b, facts)).value || !ready(b.recovery!, facts))
          nodes.push(node)
      }
      if (nodes.length) result.push({ scenario: code, entry, nodes })
    }
  }
  return result
}

export async function applyBundle(
  db: Pool,
  tx: DB,
  s: string,
  a: Access,
  c: Connection | null,
  ctx: Awaited<ReturnType<typeof context>>,
  intent: Intent,
  review?: { id: string; note: string },
  source?: { snapshot: Discovery; samples: LocalSample[] },
  replayWithoutFiles = false,
) {
  const original = ctx
  if (!intent.edits)
    await verifyNewNames(tx, s, a.identity.issuer, a.view.current, ctx.catalog.model, ctx.program, intent)
  const patch = intent.edits
    ? await prepareEdits(db, tx, s, a, c, ctx, await settings(tx, s, ctx), intent, true)
    : null
  if (patch) {
    intent = patch.intent
    ctx = patch.next
  }
  const { base, catalog, org, feeds } = ctx
  const note = '本体工作室 · ' + intent.title.slice(0, 90)
  const { changes, reuse, definition } = patch
    ? {
        definition: catalog.model,
        reuse: [] as string[],
        changes: patch.diffs.filter((t) => t.field === '显示名称').map((t) => t.before + ' → ' + t.after),
      }
    : mergeOntology(catalog.model, intent)
  let modelRev = base.model
  if (changes.length) {
    ensure(isDeepStrictEqual(ctx.draft, original.catalog.model), '工作台有未发布的模型草稿，请先处理草稿')
    modelRev = (await saveModel(tx, s, a.actor, { definition, seq: base.seq, note }, true)).rev
  }
  const program = structuredClone(ctx.program.length ? ctx.program : defaultProgram(s))
  const routes = [] as {
    node: string
    title: string
    template: string
    columns: string[]
    conditions: string[]
    step: string
    expression: string
    before: string
    kind: string
    demo: boolean
    created: boolean
    digest: string
    entries: string[]
    mapping: Record<string, string>
    every: number
  }[]
  for (const extra of intent.rules) {
    ensure(
      !extra.binding &&
        !extra.source &&
        /^Custom\d+$/.test(extra.step) &&
        !program.some((p) => p.step === extra.step),
      '仅支持追加独立的新规则，请检查编号和绑定',
      400,
    )
    program.push(extra)
  }
  const proofs = [] as { node: string; entry: string; fields: number; digest: string }[]
  const replaceRules = !!(
    (patch ? intent.edits?.some((t) => t.kind === 'rule' || t.kind === 'route') : intent.routes.length) ||
    intent.rules.length ||
    (changes.length && ctx.program.length)
  )
  if (replaceRules) {
    const [active] = await tx`select 1 from runs where space=${s} and state in ('running','waiting') limit 1`
    ensure(!active, '请先办结进行中的案件')
  }
  for (const spec of intent.routes) {
    const { node, entries, source, reviewer } = spec
    ensure(!routes.some((t) => t.node === node), '同一节点不能重复配置', 400)
    ensure(c && s === pilotSpace && (!org || org.company === c.companyId), '此场景需要当前组织的智脉接入', 409)
    for (const entry of entries) {
      const assignment = routeFor(org?.config ?? undefined, node, entry)
      ensure(!assignment || assignment.reviewer === reviewer, node + ' 与组织分派的审核岗位冲突，请确认岗位')
    }
    const previous = program.find((r) => r.binding?.node === node && r.binding.pass === 'resume')
    const rule = patch && previous ? structuredClone(previous) : routeRule(spec, program, c)
    const p = rule.binding!.recovery!
    ensure(p.policy, '请先配置当前规则的凭证模板和验真连接', 422)
    if (patch) {
      const edit = intent.edits?.find((t) => t.kind === 'route' && t.node === node)
      if (edit?.kind === 'route') {
        if (edit.thresholdFen != null) {
          const candidate = routeRule(spec, program, c)
          rule.expression = candidate.expression
          rule.samples = candidate.samples
        }
        rule.binding!.entries = spec.entries
        p.reviewer = spec.reviewer
        p.targets = spec.targets
        if (edit.template) p.policy!.name = edit.template
        if (edit.sourceTitle) {
          const options =
            await tx`select id from proof_feeds where space=${s} and node=${node} and title=${edit.sourceTitle}`
          ensure(options.length === 1, '请确认唯一的验真连接')
          p.policy!.source = options[0].id
        }
      }
    }
    const matches = feeds.filter((f) => f.node === node && (source === 'existing' || f.kind === source))
    const found =
      matches.find((f) => f.id === p.policy!.source) ?? (!patch && matches.length === 1 ? matches[0] : null)
    if (found) {
      p.policy!.source = found.id
    } else {
      ensure(matches.length === 0, '有多个可用连接，请先明确验真来源')
      ensure(
        source !== 'existing' && !feeds.some((f) => f.node === node),
        node + ' 找不到唯一匹配的连接，禁止绕过现有验真来源',
      )
      const created = await feedCommand(
        db,
        s,
        a.actor,
        'create',
        { node, config: demoSource(node, source, p, spec.everyMinutes), access: {} },
        tx,
      )
      ensure(created && 'id' in created && created.id, '无法创建演练连接')
      p.policy!.source = created.id
    }
    const register = await resolveFeed(tx, s, node, p)
    ensure(register?.batch && !register.blocked, register?.blocked || '连接不可用')
    const [info] =
      await tx`select (config->>'every')::int as every from proof_feeds where space=${s} and id=${p.policy!.source}`
    ensure(!spec.everyMinutes || spec.everyMinutes === info.every, '不能静默覆盖已共享连接的同步频率')
    const index = program.findIndex((t) => t.step === rule.step)
    routes.push({
      node,
      title: register.title,
      template: p.policy!.name,
      columns: p.policy!.fields.map((f) => f.label + ' → ' + f.column),
      conditions: p.conditions.map((k) => k.field + ' ' + k.op + ' ' + k.value),
      step: rule.step,
      expression: rule.expression,
      before: program[index]?.expression ?? '',
      kind: register.batch.kind,
      demo: register.batch.demo,
      created: !found,
      digest: register.batch.digest,
      entries,
      mapping: rule.binding!.map,
      every: info.every,
    })
    if (index === -1) program.push(rule)
    else program[index] = rule
  }
  let passed = 0,
    total = 0,
    ruleRev = base.rules
  if (replaceRules || (patch && intent.routes.length)) {
    for (const { binding: b } of program) {
      if (!b?.recovery?.policy) continue
      const spec = intent.routes.find((t) => t.node === b.node)
      if (!spec && !changes.length) continue
      ensure(['O04', 'O09', 'R12'].includes(b.node), '该节点需要额外的凭证样本，无法自动复验')
      for (const entry of b.entries) {
        const input = await trialInput(b.node as Intent['routes'][number]['node'], entry, b.recovery)
        const trial = await configCommand(db, s, a.actor, 'trial', input, tx)
        ensure(
          'report' in trial && trial.report.verified && trial.tamperBlocked,
          b.node + ' ' + entry + ' 凭证或反向验真未通过',
        )
        proofs.push({ node: b.node, entry, fields: trial.report.rows.length, digest: trial.report.digest })
      }
    }
  }
  if (replaceRules) {
    const result = await editRules(db, s, a.actor, 'simulate', { program, modelRev, parent: base.rules }, c, tx)
    ensure('rev' in result, '未生成规则模拟记录')
    ruleRev = result.rev
    const [{ report }] = await tx`select report from rule_versions where space=${s} and rev=${ruleRev}`
    passed = report.passed
    total = report.total
    ensure(total > 0 && total === passed, '规则模拟有 ' + (total - passed) + ' 项未通过，请调整条件或正反例')
    if (review) {
      // Only a locked, independently approved plan provides the reviewer identity.
      const reviewer: Actor = { role: 'reviewer', id: review.id }
      await editRules(db, s, a.actor, 'submit', { rev: ruleRev, note }, c, tx)
      await editRules(db, s, reviewer, 'review', { rev: ruleRev, note: review.note, accept: true }, c, tx)
      await editRules(db, s, a.actor, 'publish', { rev: ruleRev, note }, c, tx)
    }
  }
  let appliedPolicy = a.policy
  let accessRev = base.access,
    affected = 0
  let diff: { target: string; field: string; before: string; after: string }[] = []
  if (intent.access.length) {
    const previous = base.access
    const plan = await accessCommand(db, s, a, 'plan', { previous, commands: intent.access }, tx)
    ensure('diff' in plan, '未能验证访问策略')
    appliedPolicy = plan.policy
    diff = plan.diff
    affected = plan.affected
    if (diff.length) {
      await accessCommand(db, s, a, 'publish', { previous, policy: plan.policy, reason: note }, tx)
      accessRev++
    }
  }
  ensure(patch?.diffs.length || changes.length || replaceRules || diff.length, '配置已经相同，无需再次发布')
  const impact = await impacts(tx, s, definition, program, intent)
  // Resolve the effective policy after proposed changes, including real member and post grants.
  const directory = a.identity.directory
  for (const { node, reviewer, entries } of intent.routes)
    for (const entry of entries) {
      const covered = impact.filter((t) => t.entry === entry && t.nodes.includes(node)).map((t) => t.scenario)
      const reviewers = directory.members.flatMap((member) => {
        if (org?.config && !eligible(directory, org.config, reviewer, 'review', entry, member)) return []
        return eligibleProfiles(appliedPolicy, directory, member).filter(
          (p) => p.post === reviewer && can(p, 'approve') && p.entries.includes(entry),
        )
      })
      ensure(
        reviewers.length && covered.every((code) => reviewers.some((p) => inRange(p, code, entry))),
        node + ' 审核岗位无法覆盖 ' + entry + ' 的访问范围',
      )
    }
  const history =
    source ??
    (intent.routes.length && (patch || replayWithoutFiles)
      ? { snapshot: { limit: 48, stamp: 'studio' }, samples: [] }
      : undefined)
  const replay = history
    ? await replayHistory(tx, s, c, history, definition, original.program, program, intent)
    : undefined
  return {
    ...(replay ? { replay } : {}),
    ...(patch ? { differences: patch.diffs } : {}),
    impact,
    modelRev,
    ruleRev,
    accessRev,
    changes,
    reuse,
    routes,
    proofs,
    total,
    passed,
    diff,
    affected,
  }
}

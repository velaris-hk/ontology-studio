import { span } from './runtime-metrics.ts'
import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import type { Block, Diagram, Step } from '../modules/flow.ts'
import { material, verify, type Blueprint, type Report } from '../modules/contract.ts'
import type { Entry } from '../modules/registry.ts'
import { type Resources, plan } from './capabilities.ts'
import { intakeMaterial, type intake } from './module-intake.ts'
import { analyze } from './modeling.ts'
import { scopedData } from './workspace-data.ts'
import { canReadCase } from './knowledge.ts'
import { observations, measure, deviations } from './knowledge-analytics.ts'
import { runtimeGraph } from './foundry-runtime.ts'
import { activeRule, simulate } from './rulebook.ts'
import { model } from './catalog.ts'
import { ensure, Problem } from './shared.ts'
import { hash } from './module-access.ts'
import { invalidRun } from './run-validity.ts'
import type { DB, Pool } from './db.ts'
import { governCalls, LimitError } from './partner-limits.ts'
import type { Access } from './access.ts'

type Input = z.infer<typeof intake>
type Material = z.infer<typeof material>
type Sample = { scenario: string; node: string; value: number; steps: string[]; valid: boolean; id: string }
type Output = {
  live?: { objects: number; edges: number; isolated: number; unused: number }
  report: Report
  data?: Material
  definition?: Blueprint['definition']
  graph?: Blueprint
  samples?: Sample[]
}
const stats = (values: Record<string, number>, warnings: string[] = []): Report => ({
  items: Object.entries(values).map(([label, value]) => ({ label, value })),
  warnings,
})

// Pick the latest approved supplement per scenario before validating it. Never replace a bad
// receipt by silently searching for an older successful one.
async function readEntries(db: DB, s: string, u: Access, d: Resources) {
  const rows = await db<(Sample & { entry: 'native' | 'agent'; cohort: boolean })[]>`
   with ranked as (
    select r.id,r.entry,r.scenario,p.node,r.summary->'contribution' as value,
      array(select distinct c.step from recalculations c where c.space=r.space and c.run_id=r.id
       and c.rule_rev=r.rule_rev and c.triggers ? p.id::text order by c.step) as steps,
      r.foundry_release is not distinct from ${d.binding?.release_id ?? null}::uuid as cohort,
      (not ${invalidRun(db)} and r.case_id is not null and r.handoff->>'decision'='accept'
       and r.handoff->>'lastState'='done'
       and jsonb_array_length(p.plan->'targets')>0 and not exists(
        select 1 from jsonb_array_elements_text(p.plan->'targets') g(step) where not exists(
         select 1 from recalculations c where c.space=r.space and c.run_id=r.id and c.rule_rev=r.rule_rev
         and c.step=g.step and c.triggers ? p.id::text))) as valid,
      row_number() over(partition by r.entry,r.scenario,p.node order by r.changed_at desc,r.id,p.id) as n
    from runs r join receipt_supplements p on (p.space,p.run_id)=(r.space,r.id) and p.state='approved'
    where r.space=${s} and r.company::text=${u.identity.issuer} and r.entry in ('native','agent')
      and r.state='accepted' and r.rule_rev=${d.rule?.rev ?? null}
   ) select * from ranked where n=1 order by scenario,node`
  return rows.filter((r) => canReadCase(u.view.current, r.scenario))
}

export function reconcile(a: Sample[], b: Sample[]) {
  ensure(a.length && a.length === b.length, '两侧回执未齐，无法对账')
  for (const [i, r] of a.entries()) {
    const peer = b[i]
    ensure(
      r.valid &&
        peer.valid &&
        r.scenario === peer.scenario &&
        r.node === peer.node &&
        r.id !== peer.id &&
        Number.isSafeInteger(r.value) &&
        r.value === peer.value &&
        r.steps.length &&
        isDeepStrictEqual(r.steps, peer.steps),
      '两侧场景、重算步骤或经营贡献不一致',
    )
  }
  return stats({ 一致场景: a.length, 双侧重算: a.reduce((n, r) => n + 2 * r.steps.length, 0) })
}
async function enhance(data: Material, input: Input) {
  ensure(input.files.length, '联合提取需要上传资料', 400)
  const result = await analyze(
    input.files.map((f) => ({ name: f.name, bytes: Buffer.from(f.data, 'base64') })),
    false,
  )
  const intent = structuredClone(data.intent)
  for (const item of result.items)
    if (item.kind === 'object' && !intent.types.some((t) => t.label === item.label))
      intent.types.push({ label: item.label, fields: [] })
  for (const item of result.items) {
    const parent = intent.types.find((t) => t.label === item.parent)
    if (item.kind === 'property' && parent && !parent.fields.includes(item.label))
      parent.fields.push(item.label)
    if (
      item.kind === 'relation' &&
      parent &&
      intent.types.some((t) => t.label === item.target) &&
      !intent.links.some((l) => l.from === item.parent && l.to === item.target && l.label === item.label)
    )
      intent.links.push({ from: item.parent, to: item.target, label: item.label })
  }
  return {
    data: material.parse({ intent, tables: data.tables }),
    report: stats(
      {
        提取候选: result.items.length,
        语义映射: result.stats.nvMapped ?? 0,
        文档解析: result.stats.oaDocuments ?? 0,
        规则候选: result.items.filter((i) => i.kind === 'rule').length,
      },
      result.warnings.length ? ['存在需要人工确认的提取提示'] : [],
    ),
  }
}
function summarize(graph: Blueprint) {
  verify(graph)
  return {
    graph,
    report: stats({
      对象类型: graph.definition.types.length,
      关联类型: graph.definition.links.length,
      样例记录: graph.nodes.length,
    }),
  }
}

// Workflow instructions and checks are not ontology relations. Keep document contents intact.
export function modelingText(question: string) {
  return question
    .split(/[。；;，,\n]+/)
    .map((t) => t.trim())
    .filter(
      (t) =>
        /^[\p{L}\d_]{1,24}(?:包含|字段为|包括|属于|对应|位于|隶属|：|:)/u.test(t) ||
        !/^(?:并|同时|请|并且|然后|再|自动|需要|帮我|要求|允许|如果|当|\s)*(?:检查|检验|校验|试算|核对|评估|巡检|检测|告警|警告|生成报告|关联覆盖|调用|使用模块|启用|零告警|有告警就停)/.test(
          t,
        ),
    )
    .join('，')
}
export type Position = {
  entries: [string, Output][]
  trace: Step[]
  workers: { module: Entry; report?: Report }[]
}
export type Progress = { saved?: Position; record: (p: Position) => Promise<void> }
export async function execute(
  db: Pool,
  s: string,
  u: Access,
  member: string,
  d: Resources,
  g: Diagram,
  input: Input | undefined,
  beforeExternal: () => Promise<void>,
  prepared?: z.infer<typeof material>,
  progress?: Progress,
) {
  const { ordered } = plan(d, g)
  governCalls(
    db,
    s,
    u,
    d.hub,
    ordered[0].use === 'workspace' ? 'workspace' : ordered[0].use === 'pack' ? 'packages' : 'uploads',
    d.addons.map((a) => a.alias),
  )
  const results = new Map<string, Output>(),
    trace: Step[] = []
  const workers: { module: Entry; report?: Report }[] = []
  let receipts: Awaited<ReturnType<typeof readEntries>> | undefined
  const previous = (n: Block) => g.edges.filter((e) => e.to === n.id).map((e) => results.get(e.from)!)
  async function run(n: Block): Promise<Output> {
    const incoming = previous(n),
      parent = incoming[0]
    switch (n.use) {
      case 'upload': {
        ensure(input, '请提供需求或资料', 400)
        if (input.ai) await beforeExternal()
        const data = prepared ?? (await intakeMaterial({ ...input, question: modelingText(input.question) }))
        return {
          data,
          report: stats({ 资料: input.files.length, 表格: data.tables.length, 对象: data.intent.types.length }),
        }
      }
      case 'pack': {
        const b = d.packs.find((p) => p.id === n.pack)!.blueprint
        return summarize(n.samples ? b : { ...b, nodes: [], edges: [], cases: [] })
      }
      case 'workspace': {
        const v = await scopedData(db, s, u.view.current, false)
        ensure(v.rev === d.space.model_rev && v.model, '请刷新已发布本体')
        const graph = {
          definition: { types: v.model.types, links: v.model.links },
          nodes: [],
          edges: [],
          cases: [],
        }
        verify(graph)
        const connected = new Set(v.edges.flatMap((e) => [e.from_id, e.to_id]))
        const live = {
          objects: v.records.size,
          edges: v.edges.length,
          isolated: v.records.size - connected.size,
          unused: v.model.links.filter((link) => !v.edges.some((e) => e.relation === link.key)).length,
        }
        return {
          graph,
          live,
          report: stats({ 模型版本: v.rev, 授权记录: v.records.size, 授权关联: v.edges.length }),
        }
      }
      case 'extract':
        return enhance(parent.data!, input!)
      case 'helix': {
        await beforeExternal()
        const release = await runtimeGraph(db, s, u.identity.issuer, 'native')
        ensure(release && release === d.binding?.release_id, '图谱绑定已变化')
        return { report: stats({ 当前装载: 1, 规则冲突: 0 }) }
      }
      case 'knowledge': {
        const who = {
          space: s,
          issuer: u.identity.issuer,
          policy: u.view.version,
          member,
          profile: u.view.current.key,
        }
        const rows = await db`select id,scenario,valid_until<=now() as expired from enterprise_lessons
          where space=${s} and issuer=${who.issuer} and state='published' and ${who.profile}=any(audience)`
        const visible = rows.filter((r) => !r.scenario || canReadCase(u.view.current, r.scenario))
        const m = measure(
            await observations(
              db,
              who,
              visible.map((r) => r.id),
            ),
          ),
          expired = visible.filter((r) => r.expired).length
        const issues = deviations(m)
        return {
          report: stats(
            { 已发布: visible.length, 已过期: expired, 使用: m.uses, 采纳: m.adopted, 有效: m.effective },
            [...(expired ? ['有知识超过有效期'] : []), ...issues.map((i) => i.detail)],
          ),
        }
      }
      case 'rules': {
        const m = await model(db, s),
          rule = await activeRule(db, s, m.rev)
        ensure(rule.rev === d.rule?.rev, '生效规则已变化')
        const t = simulate(s, m.definition, rule.program, d.host)
        ensure(t.total && t.total === t.passed, '规则用例未全部通过')
        return { report: stats({ 规则版本: rule.rev, 通过用例: t.passed, 用例总数: t.total }) }
      }
      case 'feeds': {
        const [r] = await db`select count(*)::int as sources,count(last_success)::int as synced,
          count(*) filter(where failures>0 or fault is not null)::int as faults from proof_feeds where space=${s} and enabled`
        return {
          report: stats(
            { 启用: r.sources, 同步过: r.synced, 异常: r.faults },
            r.faults ? ['有数据源需要处理'] : [],
          ),
        }
      }
      case 'native':
      case 'agent': {
        receipts ??= await readEntries(db, s, u, d)
        const own = receipts.filter((r) => r.entry === n.use)
        const samples = own.filter((r) => r.cohort)
        ensure(
          samples.length && samples.every((r) => r.valid && Number.isSafeInteger(r.value) && r.steps.length),
          '缺少当前版本的有效补证和重算回执',
        )
        return {
          samples,
          report: stats({
            已核验: samples.length,
            重算: samples.reduce((a, r) => a + r.steps.length, 0),
            其他装载未计入: own.length - samples.length,
          }),
        }
      }
      case 'compare':
        return { report: reconcile(incoming[0].samples!, incoming[1].samples!) }
      case 'gate':
        ensure(parent.report.warnings.length <= n.limit!, '告警超过阈值，请检查上游节点')
        return { report: parent.report }
      case 'summary':
        return {
          report: stats({
            检查分支: incoming.length,
            告警: incoming.reduce((a, r) => a + r.report.warnings.length, 0),
          }),
        }
    }
    const e = d.hub.entries.get(n.use)!,
      stage = e.pin.stage
    if (e.remote) await beforeExternal()
    if (stage === 'semantic') {
      const definition = await d.hub.invoke(e, stage, parent.data!)
      workers.push({ module: e })
      return {
        data: parent.data,
        definition,
        report: stats({ 对象类型: definition.types.length, 关联类型: definition.links.length }),
      }
    }
    if (stage === 'graph') {
      const tables = parent.data!.tables,
        definition = parent.definition!
      const graph = await d.hub.invoke(e, stage, { tables, definition })
      ensure(
        isDeepStrictEqual(graph.definition, definition) &&
          graph.nodes.length === tables.reduce((a, t) => a + t.rows.length, 0) &&
          !graph.cases.length &&
          !graph.checks?.length,
        '图谱结构或记录数与输入不一致',
      )
      workers.push({ module: e })
      return summarize(graph)
    }
    if (!e.remote && parent.live && stage === 'coverage') {
      const { isolated, unused } = parent.live
      return { report: stats({ 孤立记录: isolated, 未使用关系: unused }, unused ? ['部分关联暂无记录'] : []) }
    }
    const report = await d.hub.invoke(e, stage, parent.graph!)
    if (!e.remote && parent.live) {
      const { objects, edges } = parent.live
      if (stage === 'quality')
        return {
          report: stats({
            已验证字段定义: report.items[0].value,
            涉及对象类型: parent.graph!.definition.types.length,
          }),
        }
      if (stage === 'impact') return { report: stats({ 现有记录: objects, 现有关联: edges, 新增记录: 0 }) }
    }
    workers.push({ module: e, report })
    return { report }
  }
  // A live workspace is always read again. Only deterministic, version-pinned inputs can resume mid-graph.
  const resume = ordered[0].use !== 'workspace' && progress?.saved
  if (resume) {
    ensure(
      resume.entries.length === resume.trace.length &&
        resume.entries.every(([id], i) => ordered[i]?.id === id && resume.trace[i].id === id),
      '断点与节点顺序不一致',
    )
    for (const [id, value] of resume.entries) results.set(id, value)
    trace.push(...resume.trace)
    workers.push(...resume.workers)
  }
  for (const n of ordered.slice(trace.length)) {
    const start = Date.now()
    try {
      const r = await span(
        'step',
        d.addons.some((a) => a.alias === n.use) ? 'partner' : n.use,
        async (details) => {
          const out = await run(n)
          if (out.samples) details.evidence = hash(out.samples.map((v) => v.id).sort())
          return out
        },
      )
      results.set(n.id, r)
      // Trace summaries never contain files, document names, record values or raw remote errors.
      const safe = d.hub.entries.get(n.use)?.remote
      trace.push({
        id: n.id,
        ms: Date.now() - start,
        ...(r.samples ? { evidence: hash(r.samples.map((v) => v.id).sort()) } : {}),
        items: safe
          ? r.report.items.map((i, k) => ({ label: '指标 ' + (k + 1), value: i.value }))
          : r.report.items,
        warnings: safe ? r.report.warnings.map((_, i) => '独立服务提示 ' + (i + 1)) : r.report.warnings,
      })
    } catch (e) {
      const error =
        e instanceof LimitError
          ? e.message
          : e instanceof Problem &&
              !d.hub.entries.get(n.use)?.remote &&
              ['native', 'agent', 'compare', 'rules', 'gate', 'extract', 'helix'].includes(n.use)
            ? e.message
            : '请检查输入格式、版本和服务连接'
      trace.push({ id: n.id, ms: Date.now() - start, items: [], warnings: [], error })
      return { trace, error }
    }
    if (progress)
      await progress.record({ trace, entries: ordered[0].use === 'workspace' ? [] : [...results], workers })
  }
  return { trace, workers, graphs: Array.from(results.values()).flatMap((r) => (r.graph ? [r.graph] : [])) }
}

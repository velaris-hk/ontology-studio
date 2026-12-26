import { summarize } from './flow-health.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { organize, type Diagram, type Step } from '../modules/flow.ts'
import { directory, plan, type Resources } from './capabilities.ts'
import { stamp, safeguards, createRollout } from './rollout.ts'
import { execute } from './flow-runtime.ts'
import { checkRequest } from './permissions.ts'
import { workspaceAccess, hash } from './module-access.ts'
import { currentGrant } from './job-grants.ts'
import { lock } from './catalog.ts'
import { audit, type DB, type Pool } from './db.ts'
import type { Access } from './access.ts'
import type { Flow } from './routing.ts'
import { askModel, provider } from './model-gateway.ts'
import { ensure, Problem } from './shared.ts'

type Observation = { id: string; state: string; steps: Step[] }
type Published = {
  id: string
  version: number
  seal: string
  author: string
  graph: Diagram
  policy: number
  open: boolean
  control: string | null
  base: number
  history: Observation[]
  optimization: Change | null
}
type Option = { title: string; kind: 'coverage' | 'upgrade' | 'guard'; graph: Diagram }
export type Change = {
  source: number
  reason: string
  engine: string
  count: number
  failed: number
  warnings: number
  trialWarnings: number
  trialMs: number
  meanMs?: number
}
function analyze(r: Published, d: Resources) {
  const g = r.graph
  const health = summarize(g, r.history)
  const metrics = health.modules.map((m) => {
    const c = d.caps.find((c) => c.key === g.nodes.find((n) => n.id === m.id)?.use)
    return { ...m, title: c?.title ?? '已停用', version: c?.version ?? '' }
  })
  const options: Option[] = []
  function offer(g: Diagram, title: string, kind: Option['kind']) {
    if (g.nodes.length > 24 || g.edges.length > 40) return
    const graph = organize(g)
    try {
      plan(d, graph)
      options.push({ title, kind, graph })
    } catch {
      return
    }
  }
  const added = () =>
    Array.from({ length: 25 }, (_, i) => 'auto' + i).find((id) => !g.nodes.some((n) => n.id === id))!
  const summary = g.nodes.find((n) => n.use === 'summary')!
  const source = g.nodes.find((n) => ['workspace', 'pack'].includes(n.use))
  const canReplay = source && !g.nodes.some((n) => d.hub.entries.get(n.use)?.remote)
  if (canReplay && r.history.length && !r.open && (!r.control || r.control === 'watch')) {
    for (const node of g.nodes) {
      const key = node.pack ?? node.use
      const old = d.addons.find((a) => a.alias === key && !a.latest)
      const newer = old && d.addons.find((a) => a.family === old.family && a.latest)
      if (!old || !newer || d.hub.entries.get(newer.alias)?.remote) continue
      offer(
        {
          ...g,
          nodes: g.nodes.map((n) =>
            n !== node ? n : node.pack ? { ...n, pack: newer.alias } : { ...n, use: newer.alias },
          ),
        },
        '试用已安装的「' + newer.title + '」 ' + old.version + ' → ' + newer.version,
        'upgrade',
      )
    }
    if (!g.nodes.some((n) => n.use === 'studio-coverage')) {
      const id = added()
      offer(
        {
          ...g,
          nodes: [...g.nodes, { id, use: 'studio-coverage', x: 0, y: 0 }],
          edges: [...g.edges, { from: source.id, to: id }, { from: id, to: summary.id }],
        },
        '增加关联覆盖检查，定位孤立记录和未使用的关系',
        'coverage',
      )
    }
    for (const m of metrics
      .filter((m) => m.warnings && !m.errors && m.max <= 200)
      .sort((a, b) => b.warnings - a.warnings)) {
      const edge = g.edges.find((e) => e.from === m.id && e.to === summary.id)
      if (!edge || g.nodes.find((n) => n.id === m.id)?.use === 'gate') continue
      const id = added()
      offer(
        {
          ...g,
          nodes: [...g.nodes, { id, use: 'gate', x: 0, y: 0, limit: m.max }],
          edges: [...g.edges.filter((e) => e !== edge), { from: m.id, to: id }, { from: id, to: summary.id }],
        },
        m.title + '出现 ' + m.warnings + ' 条告警，超过单次历史峰值 ' + m.max + ' 条时中止并复核',
        'guard',
      )
      break
    }
  }
  const failed = r.history.filter((h) => h.state === 'failed').length
  const evidence = hash([r.seal, r.base, r.history.map((h) => h.id), options.map((o) => o.graph)])
  const reason =
    r.control && r.control !== 'watch'
      ? '已有巡检或灰度决策，请到持续运营查看'
      : r.open
        ? '已有修订待处理'
        : !canReplay
          ? '需重新提供资料或授权独立服务，请在画布复核'
          : !r.history.length
            ? '发布后运行一次即可评估'
            : failed
              ? '有运行失败，请先核对失败节点'
              : '暂无可自动试跑的变更'
  return {
    options,
    view: {
      id: r.id,
      version: r.version,
      title: g.title,
      evidence,
      count: r.history.length,
      failed,
      metrics,
      previous: r.optimization,
      monitorable: !!canReplay && !r.open && !r.control,
      watching: r.control === 'watch',
      signal: health.signal,
      meanMs: health.meanMs,
      warnings: health.warnings,
      tips: options.map((o) => o.title),
      reason,
    },
  }
}
export type Assessment = ReturnType<typeof analyze>['view']
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({
    action: z.literal('trial'),
    id: z.uuid(),
    evidence: z.string().length(64),
    model: z.boolean(),
    rollout: safeguards.optional(),
  }),
])
export async function tuning(
  db: Pool,
  s: string,
  u: Access,
  body: unknown,
  host: Flow | null = null,
  send: typeof fetch = fetch,
) {
  const x = command.parse(body)
  checkRequest(u.view.current, '/api/tuning', x)
  ensure(u.view.current.key === 'owner', '请使用所有者身份', 403)
  const { current, member } = workspaceAccess(s, u)
  const issuer = u.identity.issuer,
    policy = u.view.version,
    actor = u.actor.id
  async function read(tx: DB) {
    await lock(tx, s)
    await current(tx)
    const d = await directory(tx, s, u, host)
    const rows = await tx<Published[]>`select v.id,v.version,v.graph,v.policy,v.author,v.seal,v.optimization,
    (select state from flow_rollouts g where (g.space,g.issuer,g.flow)=(v.space,v.issuer,v.id) and state in ('watch','pending','blocked','full','canary') order by state='watch' limit 1) as control,
    (select max(version) from composition_versions e where (e.space,e.issuer,e.id)=(v.space,v.issuer,v.id)) as base,
    exists(select from composition_versions e where (e.space,e.issuer,e.id)=(v.space,v.issuer,v.id) and e.state in ('draft','pending')) as open,
    coalesce((select jsonb_agg(row_to_json(h) order by h.created_at desc,h.id) from
      (select id,state,steps,created_at from composition_runs b where (b.space,b.issuer,b.flow,b.version)=(v.space,v.issuer,v.id,v.version)
       and mode='run' and state in ('done','failed') order by created_at desc,id limit 30) h),'[]') history
    from composition_versions v where v.space=${s} and v.issuer=${issuer} and v.policy=${policy} and v.state='published'
    and (${x.action === 'status'} or v.id=${x.action === 'trial' ? x.id : null}) order by v.changed_at desc limit 40`
    const valid = rows.filter((r) => {
      try {
        return stamp(d, s, issuer, policy, r) === r.seal
      } catch {
        return false
      }
    })
    return { d, valid }
  }
  if (x.action === 'status')
    return db.begin(async (tx) => {
      const { d, valid } = await read(tx)
      return { model: !!provider(), items: valid.map((r) => analyze(r, d).view) }
    })
  const check = async (tx: DB) => {
    const { d, valid } = await read(tx),
      r = valid[0]
    ensure(r, '当前版本不可用', 404)
    const { view, options } = analyze(r, d)
    ensure(!r.control || x.rollout, '请使用已开启的巡检申请灰度，或先结束观察')
    ensure(options.length && view.evidence === x.evidence, '运行依据已改变，请刷新后再试')
    return { r, d, view, options, grant: await currentGrant(tx, s, u) }
  }
  const { d, r, view, options, grant } = await db.begin(check)
  let engine = '本地评估',
    choice = 0
  if (x.model) {
    try {
      const reply = await askModel(
        '请根据匿名运行统计选择一项最值得试跑的改进。guard 限制告警增长，coverage 补充关系覆盖，upgrade 试用已安装新版。返回 JSON，index 为从 0 开始的候选序号。',
        JSON.stringify({
          runs: view.count,
          failures: view.failed,
          metrics: view.metrics.map((m) => [m.n, m.errors, m.warnings, m.ms]),
          options: options.map((o) => o.kind),
        }),
        z.object({
          index: z
            .number()
            .int()
            .min(0)
            .max(options.length - 1),
        }),
        send,
        'planning',
      )
      choice = reply.value.index
      engine = reply.receipt.model
    } catch (e) {
      if (!(e instanceof Problem)) throw e
    }
  }
  const { title, graph } = options[choice],
    version = r.base + 1
  const ref = { id: r.id, version, graph, author: member }
  const pin = stamp(d, s, issuer, policy, ref)
  const recheck = async (tx: DB) => {
    const fresh = await check(tx)
    ensure(fresh.grant === grant && pin === stamp(fresh.d, s, issuer, policy, ref), '候选版本或委托已改变')
  }
  const result = await execute(db, s, u, member, d, graph, undefined, async () => {
    await db.begin((tx) => recheck(tx))
  })
  ensure(!result.error, result.error ?? '试跑失败，原版本保持生效')
  const change: Change = {
    source: r.version,
    reason: title,
    engine,
    meanMs: view.meanMs,
    count: view.count,
    failed: view.failed,
    warnings: view.metrics.filter((v) => genuine(r.graph, v.id)).reduce((a, m) => a + m.warnings, 0),
    trialWarnings: result.trace.filter((t) => genuine(graph, t.id)).reduce((a, t) => a + t.warnings.length, 0),
    trialMs: result.trace.reduce((a, t) => a + t.ms, 0),
  }
  const trial = randomUUID(),
    id = randomUUID()
  return db.begin(async (tx) => {
    await recheck(tx)
    await tx`insert into composition_versions(space,issuer,id,version,author,actor,graph,policy,state,seal,optimization)
    values(${s},${issuer},${r.id},${version},${member},${actor},${tx.json(graph)},${policy},'draft',${pin},${tx.json(change)})`
    await tx`insert into composition_runs(space,issuer,flow,version,id,mode,member,digest,state,steps) values
     (${s},${issuer},${r.id},${version},${trial},'simulate',${member},${hash([pin, trial])},'done',${tx.json(result.trace)})`
    await tx`update composition_versions set state='pending',trial=${trial} where space=${s} and issuer=${issuer} and id=${r.id} and version=${version}`
    if (x.rollout) {
      const campaign = await createRollout(tx, s, u, d, r.id, r.version, version, x.rollout)
      return { id: campaign, flow: r.id, version }
    }
    await tx`insert into flow_tasks(space,issuer,id,author,member,policy,grant_id,request_hash,kind,state,flow,edition,trial,summary,note,total)
     values(${s},${issuer},${id},${actor},${u.identity.user.key},${policy},${grant},${pin},'run','approval',${r.id},${version},${trial},${r.graph.title},'优化试跑通过，待独立审核',${graph.nodes.length})`
    await audit(tx, s, actor, '优化试跑并提交审核', r.id, { version, trial, engine })
    return { id, flow: r.id, version }
  })
}
function genuine(g: Diagram, id: string) {
  return g.nodes.find((n) => n.id === id)?.use !== 'gate'
}

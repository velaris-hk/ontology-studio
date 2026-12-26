import { queueRoom } from './runtime-metrics.ts'
import { stamp, routeRun, observeRun, expireClaims } from './rollout.ts'
import { recordHealth } from './flow-health.ts'
import { z } from 'zod'
import { diagram, directory, plan, type Resources } from './capabilities.ts'
import { execute } from './flow-runtime.ts'
import { lock } from './catalog.ts'
import { audit, type DB, type Pool } from './db.ts'
import { hash, workspaceAccess } from './module-access.ts'
import { ensure, text } from './shared.ts'
import { checkRequest } from './permissions.ts'
import { intake } from './module-intake.ts'
import { provider } from './model-gateway.ts'
import { blueprint, verify } from '../modules/contract.ts'
import { defaults } from '../modules/registry.ts'
import type { Diagram, Directory, Trace, Planning } from '../modules/flow.ts'
import type { Flow } from './routing.ts'
import type { Access } from './access.ts'

const ref = { id: z.uuid(), version: z.number().int().positive(), seal: z.string().length(64) }
const run = { ...ref, request: z.uuid(), input: intake.optional(), remote: z.boolean().optional() }
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('validate'), graph: diagram }),
  z.strictObject({
    action: z.literal('save'),
    id: z.uuid(),
    base: z.number().int().nonnegative(),
    graph: diagram,
  }),
  z.strictObject({ action: z.literal('submit'), ...ref, trial: z.uuid() }),
  z.strictObject({ action: z.literal('withdraw'), ...ref }),
  z.strictObject({ action: z.literal('review'), ...ref, trial: z.uuid(), approve: z.boolean(), reason: text }),
  z.strictObject({ action: z.literal('prepare'), ...ref, trial: z.uuid() }),
  z.strictObject({ action: z.literal('simulate'), ...run }),
  z.strictObject({ action: z.literal('run'), ...run }),
  z.strictObject({ action: z.literal('stage'), ...run }),
])
type Run = Extract<z.infer<typeof command>, { request: string }>
type Row = {
  id: string
  version: number
  author: string
  actor: string
  policy: number
  seal: string
  state: string
  graph: Diagram
  head?: number
  planning?: Planning
  health?: import('./flow-health.ts').Health
  optimization?: import('./tuning.ts').Change
  trial: string | null
  reviewer?: string
  reason?: string
}
const output = (r: Record<string, any>): Trace => ({
  id: r.id,
  mode: r.mode,
  at: r.created_at,
  state: r.state,
  steps: r.steps,
  error: r.error,
  ...(r.rollout ? { rollout: r.rollout, edition: r.version } : {}),
})
export { stamp } from './rollout.ts'
export async function currentPreview(
  tx: DB,
  s: string,
  u: Access,
  ref: { id: string; version: number; seal: string },
) {
  const issuer = u.identity.issuer
  const [r] = await tx<
    Row[]
  >`select * from composition_versions where space=${s} and issuer=${issuer} and id=${ref.id} and version=${ref.version} and state='published'`
  if (!r || r.seal !== ref.seal || r.policy !== u.view.version) return false
  try {
    return stamp(await directory(tx, s, u, null), s, issuer, u.view.version, r) === ref.seal
  } catch {
    return false
  }
}

// Hand off only a verified preview. The existing installation review owns all catalog writes.
async function stage(
  tx: DB,
  s: string,
  u: Access,
  member: string,
  d: Resources,
  r: Row,
  x: { request: string },
  out: Awaited<ReturnType<typeof execute>>,
) {
  ensure(d.blank && out.graphs?.length === 1 && out.workers, '仅空白工作区可以接收一份已校验的图谱')
  ensure(
    out.workers.some((w) => w.module.pin.stage === 'quality') &&
      out.workers.some((w) => w.module.pin.stage === 'impact'),
    '初始化必须包含完整性校验和影响评估',
  )
  const issuer = u.identity.issuer,
    policy = u.view.version
  const [p] = await tx`select issuer,pins,revision from module_pipelines where space=${s}`
  ensure(!p || p.issuer === issuer, '工作区已经切换', 403)
  const pins = p?.pins ?? d.hub.compose(defaults)
  const pack = r.graph.nodes.find((n) => n.use === 'pack')
  const body = {
    title: r.graph.title,
    composition: { id: r.id, version: r.version, seal: r.seal, run: x.request },
    blueprint: out.graphs[0],
    steps: out.workers,
    ...(pack
      ? {
          package: {
            id: pack.pack!,
            version: d.packs.find((t) => t.id === pack.pack)!.version,
            samples: pack.samples!,
            digest: hash(d.packs.find((t) => t.id === pack.pack)),
          },
        }
      : {}),
  }
  const fingerprint = hash({ s, issuer, member, policy, pins, result: body })
  const [open] =
    await tx`select 1 from solution_installs where space=${s} and state in ('preview','pending','installed')`
  ensure(!open, '已有初始化申请，请先处理')
  const [item] =
    await tx`insert into solution_installs(space,issuer,policy,author,actor,revision,fingerprint,state,body)
    values(${s},${issuer},${policy},${member},${u.actor.id},${p?.revision ?? 0},${fingerprint},'preview',${tx.json(body)}) returning id`
  await audit(tx, s, u.actor.id, '编排生成初始化预览', item.id, { fingerprint })
}

export async function compositions(
  db: Pool,
  s: string,
  u: Access,
  body: unknown,
  host: Flow | null = null,
  guard?: (tx: DB) => Promise<void>,
) {
  const x = command.parse(body)
  checkRequest(u.view.current, '/api/compositions', x)
  const issuer = u.identity.issuer,
    policy = u.view.version,
    actor = u.actor.id
  const { current, member } = workspaceAccess(s, u)
  const owner = u.view.current.key === 'owner'
  const resources = async (tx: DB) => {
    await lock(tx, s)
    await current(tx)
    // A disconnected process cannot leave a permanently running execution.
    await expireClaims(tx, s, issuer)
    await tx`delete from composition_previews p where p.space=${s} and p.issuer=${issuer} and
    (created_at<=now()-interval '7 days' or not exists(select from composition_versions v where (v.space,v.issuer,v.id,v.version,v.trial)=(p.space,p.issuer,p.flow,p.version,p.trial) and v.state in ('draft','pending','published')))`
    return directory(tx, s, u, host)
  }
  const stale = (d: Resources, r: Row) => {
    try {
      return (
        r.policy !== policy ||
        !!(r.state !== 'published' && r.planning && r.planning.impact.baseline !== d.space.model_rev) ||
        stamp(d, s, issuer, policy, r) !== r.seal
      )
    } catch {
      return true
    }
  }
  const fetchRow = async (tx: DB, key: Pick<Row, 'id' | 'version' | 'seal'>) => {
    const [r] = await tx<
      Row[]
    >`select * from composition_versions where space=${s} and issuer=${issuer} and id=${key.id} and version=${key.version}`
    ensure(r && r.seal === key.seal, '未找到本工作区的编排版本', 404)
    return r
  }
  const log = (tx: DB, id: string, version: number, state: string) =>
    audit(tx, s, actor, '能力编排', id, { version, state })
  async function status(tx: DB, d: Resources): Promise<Directory> {
    const rows = await tx<(Row & { tested?: Trace; recent?: Trace; prepared: boolean })[]>`
     select v.*,(select max(version) from composition_versions f where (f.space,f.issuer,f.id)=(v.space,v.issuer,v.id)) as head,
      exists(select from composition_previews p where (p.space,p.issuer,p.flow,p.version,p.trial)=(v.space,v.issuer,v.id,v.version,v.trial)) as prepared,to_jsonb(t) as tested,to_jsonb(l) as recent from composition_versions v
     left join composition_runs t on (t.space,t.issuer,t.id)=(v.space,v.issuer,v.trial)
     left join lateral (select * from composition_runs b where (b.space,b.issuer,b.flow,b.version)=(v.space,v.issuer,v.id,v.version)
       order by b.created_at desc limit 1) l on true
     where v.space=${s} and v.issuer=${issuer} and v.state<>'archived' and not (v.state='pending' and exists(select 1 from flow_rollouts g where (g.space,g.issuer,g.flow,g.candidate)=(v.space,v.issuer,v.id,v.version))) and (${owner} or v.state in ('pending','published'))
     order by v.changed_at desc,v.version desc`
    return {
      blank: d.blank,
      ai: !!provider(),
      capabilities: d.caps,
      offers: d.offers,
      packs: d.packs.map(({ id, title, version }) => ({ id, title, version })),
      editions: rows.flatMap((r) => {
        const invalid = stale(d, r)
        if (invalid && !owner) return []
        return [
          {
            id: r.id,
            version: r.version,
            seal: r.seal,
            graph: r.graph,
            ...(owner && r.head && r.head > r.version ? { head: r.head } : {}),
            state: r.state as Directory['editions'][number]['state'],
            active: r.state === 'published',
            mine: r.author === member,
            ...(r.health && !invalid && r.state === 'published' ? { health: r.health } : {}),
            ...(r.optimization && !invalid ? { optimization: r.optimization } : {}),
            prepared: !invalid && r.prepared && d.blank,
            reason: r.reason,
            stale: invalid,
            ...(r.planning &&
            !invalid &&
            (r.trial === r.tested?.id || (r.recent?.state === 'failed' && r.recent?.mode === 'simulate'))
              ? { planning: r.planning }
              : {}),
            ...(r.tested && !invalid ? { trial: output(r.tested) } : {}),
            ...(r.recent && !invalid ? { latest: output(r.recent) } : {}),
          },
        ]
      }),
    }
  }
  if (!('request' in x))
    return db.begin(async (tx) => {
      const d = await resources(tx)
      if (x.action === 'status') return status(tx, d)
      if (x.action === 'validate') {
        plan(d, x.graph)
        return { graph: x.graph }
      }
      const [guarded] =
        await tx`select 1 from flow_rollouts where space=${s} and issuer=${issuer} and flow=${x.id} and state in ('pending','watch','canary','full','blocked')`
      ensure(!guarded || x.action === 'prepare', '请先在持续运营中处理当前巡检或实验')
      if (x.action === 'save') {
        const [last] = await tx<
          Row[]
        >`select * from composition_versions where space=${s} and issuer=${issuer} and id=${x.id} order by version desc limit 1`
        const version = x.base + 1,
          seal = stamp(d, s, issuer, policy, { id: x.id, version, author: member, graph: x.graph })
        if (last?.version === version && last.seal === seal) return { id: x.id, version, seal }
        ensure((last?.version ?? 0) === x.base, '版本已更新，请刷新后编辑')
        ensure(last?.state !== 'pending', '请先撤回待审版本')
        if (last?.state === 'draft') {
          ensure(last.author === member || stale(d, last), '请另存一份自己的编排', 403)
          await tx`update composition_versions set state='archived' where space=${s} and issuer=${issuer} and id=${x.id} and version=${x.base}`
        }
        await tx`insert into composition_versions(space,issuer,id,version,author,actor,graph,policy,state,seal)
        values(${s},${issuer},${x.id},${version},${member},${actor},${tx.json(x.graph)},${policy},'draft',${seal})`
        await log(tx, x.id, version, 'draft')
        return { id: x.id, version, seal }
      }
      const r = await fetchRow(tx, x)
      if (x.action === 'prepare') {
        ensure(
          !stale(d, r) && d.blank && r.state === 'published' && r.trial === x.trial && r.author === member,
          '只能由发起人转交已审核版本',
        )
        const [saved] =
          await tx`select body,fingerprint from composition_previews where space=${s} and issuer=${issuer} and flow=${r.id} and version=${r.version} and trial=${x.trial}`
        if (!saved) {
          const [existing] =
            await tx`select id from solution_installs where space=${s} and issuer=${issuer} and body->'composition'->>'run'=${x.trial} and state in ('preview','pending')`
          ensure(existing, '无可用的初始化候选，请重新运行')
          return { state: 'preview' }
        }
        ensure(hash([s, issuer, r.id, x.trial, r.seal, saved.body]) === saved.fingerprint, '候选校验未通过')
        const graph = blueprint.parse(saved.body.graph)
        verify(graph)
        await stage(
          tx,
          s,
          u,
          member,
          d,
          r,
          { request: x.trial },
          { graphs: [graph], workers: saved.body.workers, trace: [] },
        )
        await tx`delete from composition_previews where space=${s} and issuer=${issuer} and flow=${r.id} and version=${r.version}`
        return { state: 'preview' }
      }
      let next = 'draft',
        reason: string | null = null,
        reviewer: string | null = null
      if (x.action === 'withdraw') {
        ensure(r.author === member || stale(d, r), '仅发起人可以撤回', 403)
        if (r.state === 'draft') return { state: r.state }
        ensure(r.state === 'pending', '该版本已处理')
      } else {
        ensure(!stale(d, r), '版本、授权或服务已变化，请重新保存并试跑')
        ensure(x.trial === r.trial, '试跑结果已变化')
        const [ok] =
          await tx`select 1 from composition_runs where space=${s} and issuer=${issuer} and id=${x.trial} and mode='simulate' and state='done'`
        ensure(ok, '请先成功试跑')
        if (x.action === 'submit') {
          ensure(member === r.author, '仅发起人可以提交', 403)
          if (r.state === 'pending') return { state: r.state }
          ensure(r.state === 'draft', '请先保存草稿')
          next = 'pending'
        } else {
          ensure(member !== r.author && actor !== r.actor, '请由独立审核人处理', 403)
          reviewer = member
          reason = x.reason
          next = x.approve ? 'published' : 'rejected'
          if (r.state === next && r.reason === reason && r.reviewer === member) return { state: next }
          ensure(r.state === 'pending', '该版本已处理')
          if (x.approve)
            await tx`update composition_versions set state='archived' where space=${s} and issuer=${issuer} and id=${x.id} and state='published'`
        }
      }
      await tx`update composition_versions set state=${next},reason=${reason},reviewer=${reviewer},changed_at=now()
      where space=${s} and issuer=${issuer} and id=${x.id} and version=${x.version}`
      if (r.optimization && next !== 'pending') {
        const start = next === 'published'
        if (start) await queueRoom(tx, s, issuer)
        await tx`update flow_tasks set queued_at=clock_timestamp(),state=${start ? 'queued' : 'cancelled'},revision=revision+1,changed_at=now(),
          note=${start ? '优化已批准，等待执行' : '本次修订未发布'} where space=${s} and issuer=${issuer}
          and flow=${r.id} and edition=${r.version} and trial=${r.trial} and state='approval'`
        if (next === 'draft')
          await tx`update composition_versions set optimization=null where space=${s} and issuer=${issuer} and id=${r.id} and version=${r.version}`
      }
      await log(tx, r.id, r.version, next)
      return { state: next }
    })
  return dispatch(x)

  async function dispatch(req: Run) {
    const trial = req.action === 'simulate',
      expected = trial ? 'draft' : 'published'
    const authorized = async (tx: DB) => {
      const d = await resources(tx),
        r = await fetchRow(tx, req)
      await guard?.(tx)
      ensure(!stale(d, r) && r.state === expected, '版本已变化，请刷新后重新校验')
      ensure(!trial || member === r.author, '仅发起人可以试跑', 403)
      ensure(!!req.input === r.graph.nodes.some((n) => n.use === 'upload'), '请核对本次运行的输入资料', 400)
      ensure(
        req.remote || !r.graph.nodes.some((n) => d.hub.entries.get(n.use)?.remote),
        '请确认向已绑定的独立服务发送节点输入',
        400,
      )
      if (req.action === 'stage')
        ensure(d.blank && !r.graph.nodes.some((n) => n.use === 'workspace'), '仅空白工作区可生成初始化预览')
      return { d, r }
    }
    const digest = hash({ member, req })
    const claim = await db.begin(async (tx) => {
      const { r, d } = await authorized(tx)
      const [existing] =
        await tx`select * from composition_runs where space=${s} and issuer=${issuer} and id=${req.request}`
      if (existing) {
        ensure(existing.digest === digest, '请求编号已使用')
        return { existing: output(existing) }
      }
      const allocation = req.action === 'run' ? await routeRun(tx, s, u, d, r.id, r.version) : undefined
      const selected = allocation?.edition ?? r
      if (trial) {
        const [busy] =
          await tx`select 1 from composition_runs where space=${s} and issuer=${issuer} and flow=${r.id} and version=${r.version} and state='running' and created_at>now()-interval '10 minutes'`
        ensure(!busy, '试跑中，请稍候')
        await tx`update composition_versions set trial=null,planning=null where space=${s} and issuer=${issuer} and id=${r.id} and version=${r.version}`
      }
      await tx`insert into composition_runs(space,issuer,flow,version,id,mode,member,digest,state,rollout)
        values(${s},${issuer},${r.id},${selected.version},${req.request},${req.action},${member},${digest},'running',${allocation?.id ?? null})`
      return { r: selected, d, allocation }
    })
    if ('existing' in claim) return claim.existing
    const finish = async (tx: DB, steps: Trace['steps'], error?: string) => {
      const [result] =
        await tx`update composition_runs set state=${error ? 'failed' : 'done'},steps=${tx.json(steps)},error=${error ?? null}
        where space=${s} and issuer=${issuer} and id=${req.request} and state='running' and created_at>now()-interval '10 minutes' returning *`
      ensure(result, '运行已过期')
      if (req.action === 'run') {
        await recordHealth(tx, s, issuer, req.id, claim.r.version)
        if (result.rollout)
          await observeRun(tx, s, issuer, req.request, result.rollout, claim.r, steps, !!error)
      }
      await log(tx, req.id, claim.r.version, req.action + '-' + result.state)
      return output(result)
    }
    try {
      const out = await execute(db, s, u, member, claim.d, claim.r.graph, req.input, async () => {
        await db.begin((tx) => authorized(tx))
      })
      return await db.begin(async (tx) => {
        const { d, r } = await authorized(tx)
        if (claim.allocation) {
          const [active] =
            await tx`select 1 from flow_rollouts where space=${s} and issuer=${issuer} and id=${claim.allocation.id} and state in ('canary','full','watch')`
          ensure(active && stamp(d, s, issuer, policy, claim.r) === claim.r.seal, '灰度已停止或版本已变化')
        }
        if (!out.error) {
          if (trial)
            await tx`update composition_versions set trial=${req.request},changed_at=now()
           where space=${s} and issuer=${issuer} and id=${r.id} and version=${r.version}`
          if (req.action === 'stage') await stage(tx, s, u, member, d, r, req, out)
        }
        return finish(tx, out.trace, out.error)
      })
    } catch (error) {
      await db.begin(async (tx) => {
        await lock(tx, s)
        const [missed] =
          await tx`update composition_runs set state='failed',error='结果未写入，请刷新后重试' where space=${s} and issuer=${issuer} and id=${req.request} and state='running' returning rollout`
        if (missed?.rollout) await observeRun(tx, s, issuer, req.request, missed.rollout, claim.r, [], true)
      })
      throw error
    }
  }
}

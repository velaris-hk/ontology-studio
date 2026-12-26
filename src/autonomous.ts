import { randomUUID } from 'node:crypto'
import { autoRequest, propose, type Request } from './flow-planner.ts'
import { diagram, directory, type Resources } from './capabilities.ts'
import { organize, type Diagram, type Planning } from '../modules/flow.ts'
import { execute, modelingText, type Position } from './flow-runtime.ts'
import { intakeMaterial } from './module-intake.ts'
import { stamp } from './compositions.ts'
import { hash, workspaceAccess } from './module-access.ts'
import { checkRequest } from './permissions.ts'
import { lock, model } from './catalog.ts'
import { audit, type DB, type Pool } from './db.ts'
import type { Access } from './access.ts'
import type { Flow } from './routing.ts'
import { ensure, Problem } from './shared.ts'

type Result = Awaited<ReturnType<typeof execute>>
type Reply = { id: string; version: number; seal: string }
const pending = new Map<string, { digest: string; job: Promise<Reply> }>()

async function impact(
  tx: DB,
  s: string,
  d: Resources,
  graph: Diagram,
  result: Result,
  mode: Planning['impact']['mode'],
): Promise<Planning['impact']> {
  const baseline = d.space.model_rev
  const old = baseline ? (await model(tx, s)).definition : { types: [], links: [] }
  const b = result.graphs?.[0]
  const types = b?.definition.types ?? [],
    links = b?.definition.links ?? []
  const fields = types.reduce((count, t) => {
    const known = old.types.find((a) => a.label === t.label)
    return (
      count +
      t.fields.filter((f) => !known?.fields.some((k) => k.label === f.label && k.type === f.type)).length
    )
  }, 0)
  const node = (key: string) => result.trace.find((t) => t.id === graph.nodes.find((n) => n.use === key)?.id)
  const matched = links.filter((l) =>
    old.links.some(
      (o) =>
        o.label === l.label &&
        old.types.find((t) => t.key === o.from)?.label === types.find((t) => t.key === l.from)?.label &&
        old.types.find((t) => t.key === o.to)?.label === types.find((t) => t.key === l.to)?.label,
    ),
  )
  return {
    baseline,
    mode,
    types: types.filter((t) => !old.types.some((o) => o.label === t.label)).length,
    fields,
    links: links.length - matched.length,
    records: mode === 'workspace' ? (node('workspace')?.items[1]?.value ?? 0) : (b?.nodes.length ?? 0),
    scenarios: node('compare')?.items[0]?.value ?? 0,
    warnings: result.trace
      .filter((t) => graph.nodes.find((n) => n.id === t.id)?.use !== 'gate')
      .reduce((sum, t) => sum + t.warnings.length, 0),
    services: graph.nodes.filter((n) => d.hub.entries.get(n.use)?.remote).length,
  }
}
export async function autonomous(
  db: Pool,
  s: string,
  u: Access,
  body: unknown,
  host: Flow | null = null,
  send: typeof fetch = fetch,
) {
  const x = autoRequest.parse(body)
  checkRequest(u.view.current, '/api/compose-ai', x)
  const { member, current } = workspaceAccess(s, u)
  await current(db)
  const key = hash([s, u.identity.issuer, x.id]),
    digest = hash([member, u.view.version, x])
  const busy = pending.get(key)
  if (busy) {
    ensure(busy.digest === digest, '生成请求已被占用')
    const result = await busy.job
    await current(db)
    return result
  }
  const job = generate(db, s, u, x, host, send, digest)
  pending.set(key, { digest, job })
  try {
    return await job
  } finally {
    pending.delete(key)
  }
}
export type Checkpoint = {
  proposal: Awaited<ReturnType<typeof propose>>
  pin: string
  baseline: number
  cursor?: Position
}
export type Control = {
  saved?: Checkpoint
  guard: (tx: DB) => Promise<void>
  save: (point: Checkpoint, completed: number) => Promise<void>
  finish: (tx: DB, trial: string) => Promise<void>
}
export async function generate(
  db: Pool,
  s: string,
  u: Access,
  x: Request,
  host: Flow | null,
  send: typeof fetch,
  digest: string,
  control?: Control,
): Promise<Reply> {
  const { current, member } = workspaceAccess(s, u)
  const issuer = u.identity.issuer,
    policy = u.view.version,
    actor = u.actor.id
  const check = async (tx: DB) => {
    await lock(tx, s)
    await current(tx)
    await control?.guard(tx)
    const [row] =
      await tx`select id,version,seal,request_hash from composition_versions where space=${s} and issuer=${issuer} and id=${x.id} order by version desc limit 1`
    if (row) {
      ensure(row.request_hash === digest, '该编号已有不同的编排')
      return { id: row.id, version: row.version, seal: row.seal }
    }
  }
  const start = await db.begin(async (tx) => {
    const old = await check(tx)
    if (old) return { old }
    return { resources: await directory(tx, s, u, host) }
  })
  if (start.old) {
    ensure(!control, '编号已占用，请重新提交')
    return start.old
  }
  const d = start.resources!
  // Parse once on the host. Only a consistent multi-row delimiter mismatch can rename a file in memory.
  let corrected = false
  for (const f of x.files) {
    if (!/\.(csv|tsv)$/i.test(f.name)) continue
    const rows = Buffer.from(f.data, 'base64').toString('utf8').trimEnd().split(/\r?\n/).filter(Boolean)
    const csv = /\.csv$/i.test(f.name),
      expected = csv ? ',' : '\t',
      alternate = csv ? '\t' : ','
    const count = rows[0]?.split(alternate).length
    if (
      rows.length > 1 &&
      count > 1 &&
      rows.every(
        (row) => !row.includes(expected) && !row.includes('"') && row.split(alternate).length === count,
      )
    ) {
      f.name = f.name.replace(/\.(csv|tsv)$/i, csv ? '.tsv' : '.csv')
      corrected = true
    }
  }
  const prepared =
    !control?.saved && x.files.length
      ? await intakeMaterial({ question: modelingText(x.question), files: x.files, ai: false }).catch(
          () => undefined,
        )
      : undefined
  const fields = prepared?.intent.types.flatMap((t) => [t.label, ...t.fields]).join('\n')
  if (control && !control.saved && x.useModel) await db.begin((tx) => control.guard(tx))
  const proposal = control?.saved?.proposal ?? (await propose(d, x, send, fields))
  const { source, info } = proposal
  if (corrected && !control?.saved) info.corrections.push('表格扩展名与分隔符不一致，已按各行列数修正解析方式')
  let graph = diagram.parse(proposal.graph)
  const row = () => ({ id: x.id, author: member, version: 1, graph })
  const recheck = async (tx: DB) => {
    const old = await check(tx)
    ensure(!old, '该编排已经生成，请刷新')
    const fresh = await directory(tx, s, u, host)
    ensure(
      fresh.space.model_rev === d.space.model_rev &&
        stamp(fresh, s, issuer, policy, row()) === stamp(d, s, issuer, policy, row()),
      '能力、授权或本体已改变，请重新生成',
    )
  }
  const beforeExternal = async () => {
    await db.begin((tx) => recheck(tx))
  }
  await beforeExternal()
  const snapshot = (cursor?: Position): Checkpoint => ({
    proposal: { ...proposal, graph },
    pin: stamp(d, s, issuer, policy, row()),
    baseline: d.space.model_rev,
    cursor,
  })
  let saved = control?.saved
  if (saved)
    ensure(
      saved.baseline === d.space.model_rev && saved.pin === snapshot().pin,
      '能力或本体已变化，请接管并重新规划',
    )
  const run = async () => {
    if (control && !saved) await control.save(snapshot(), 0)
    return execute(
      db,
      s,
      u,
      member,
      d,
      graph,
      source === 'upload' ? { question: x.question, files: x.files, ai: false } : undefined,
      beforeExternal,
      prepared,
      control
        ? {
            saved: saved?.cursor,
            record: async (p) => {
              const point = snapshot(source === 'workspace' ? undefined : p)
              await control.save(point, p.trace.length)
              saved = point
            },
          }
        : undefined,
    )
  }
  let result = await run()
  const failed = graph.nodes.find((n) => n.id === result.trace.at(-1)?.id)
  if (result.error && failed) {
    const service = d.hub.entries.get(failed.use)
    if (failed.use === 'extract' && !proposal.explicitExtract) {
      saved = undefined
      const from = graph.edges.find((e) => e.to === failed.id)!.from
      graph = organize({
        ...graph,
        nodes: graph.nodes.filter((n) => n.id !== failed.id),
        edges: graph.edges
          .filter((e) => e.to !== failed.id)
          .map((e) => (e.from === failed.id ? { ...e, from } : e)),
      })
      info.corrections.push('联合提取未完成，改用基础解析重新试跑。请人工核对语义覆盖。')
    } else if (service?.remote) {
      info.corrections.push('独立服务首次调用未通过，核对绑定后重试同一版本')
    }
    if (service?.remote || (failed.use === 'extract' && !proposal.explicitExtract)) {
      info.attempts++
      await beforeExternal()
      result = await run()
    }
  }
  if (control && result.error) throw new Problem(422, result.error)
  return db.begin(async (tx) => {
    await recheck(tx)
    const planning: Planning = { ...info, impact: await impact(tx, s, d, graph, result, source) }
    const seal = stamp(d, s, issuer, policy, row())
    const id = randomUUID(),
      state = result.error ? 'failed' : 'done'
    await tx`insert into composition_versions(space,issuer,id,version,author,actor,graph,policy,state,seal,planning,request_hash)
    values(${s},${issuer},${x.id},1,${member},${actor},${tx.json(graph)},${policy},'draft',${seal},${tx.json(planning)},${digest})`
    await tx`insert into composition_runs(space,issuer,flow,version,id,mode,member,digest,state,steps,error)
   values(${s},${issuer},${x.id},1,${id},'simulate',${member},${digest},${state},${tx.json(result.trace)},${result.error ?? null})`
    if (!result.error)
      await tx`update composition_versions set trial=${id} where space=${s} and issuer=${issuer} and id=${x.id} and version=1`
    if (
      !result.error &&
      x.prepare &&
      d.blank &&
      source === 'upload' &&
      result.graphs?.length === 1 &&
      result.workers
    ) {
      const body = { graph: result.graphs[0], workers: result.workers }
      const fingerprint = hash([s, issuer, x.id, id, seal, body])
      await tx`insert into composition_previews(space,issuer,flow,version,trial,body,fingerprint) values(${s},${issuer},${x.id},1,${id},${tx.json(body)},${fingerprint})`
    }
    await control?.finish(tx, id)
    await audit(tx, s, actor, '智能编排试跑', x.id, {
      state,
      attempts: info.attempts,
      nodes: graph.nodes.length,
    })
    return { id: x.id, version: 1, seal }
  })
}

import { span } from './runtime-metrics.ts'
import { sandboxMode } from '../modules/sandbox.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Registry } from '../modules/registry.ts'
import { inventory, type Product } from './market.ts'
import { audit, type Pool, type DB } from './db.ts'
import type { Access } from './access.ts'
import { lock } from './catalog.ts'
import { workspaceAccess, hash } from './module-access.ts'
import { ensure, text, Problem } from './shared.ts'
import { checkRequest } from './permissions.ts'

const limits = z.strictObject({
  mode: z.enum(['enabled', 'paused', 'retired']),
  uploads: z.boolean(),
  packages: z.boolean(),
  workspace: z.boolean(),
  probes: z.boolean(),
  concurrent: z.int().min(1).max(16),
  perMinute: z.int().min(1).max(600),
  timeout: z.int().min(100).max(12000),
  bytes: z.int().min(1024).max(3000000),
})
export type Limits = z.infer<typeof limits>
const defaults: Limits = {
  mode: 'enabled',
  uploads: true,
  packages: true,
  workspace: true,
  probes: true,
  concurrent: 2,
  perMinute: 60,
  timeout: 12000,
  bytes: 3000000,
}
type Policy = {
  revision: number
  rules: Limits
  state: string
  author: string
  actor: string
  policy: number
  binding: string
  reason: string
}
const ref = { digest: z.string().regex(/^[0-9a-f]{64}$/), revision: z.int().nonnegative() }
const commands = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('propose'), ...ref, rules: limits, impact: z.string().length(64) }),
  z.strictObject({ action: z.literal('review'), ...ref, approve: z.boolean(), reason: text }),
  z.strictObject({ action: z.literal('withdraw'), ...ref }),
])
async function policies(tx: DB, s: string, issuer: string, digest: string) {
  const rows = await tx<
    Policy[]
  >`select * from partner_policies where space=${s} and issuer=${issuer} and digest=${digest} order by revision desc`
  const active = rows.find((p) => p.state === 'approved')
  return { last: rows[0], active, rules: active?.rules ?? defaults }
}
export type LimitsView = {
  title: string
  digest: string
  version: string
  family: string
  external: boolean
  installed: boolean
  revision: number
  rules: Limits
  pending?: Limits
  impact: string
  affected: string[]
  stale: boolean
  note: string
  calls: number
  running: number
  failed: number
  denied: number
}
export async function partnerLimits(db: Pool, s: string, u: Access, body: unknown) {
  const x = commands.parse(body)
  checkRequest(u.view.current, '/api/limits', x)
  const { member, current } = workspaceAccess(s, u),
    issuer = u.identity.issuer,
    policy = u.view.version,
    actor = u.actor.id
  return db.begin(async (tx) => {
    await lock(tx, s)
    await current(tx)
    const inv = await inventory(tx, s, issuer)
    const products = inv.products.filter((v) => v.r.item.kind === 'module')
    const graphs =
      await tx`select id,version,graph,state from composition_versions v where space=${s} and issuer=${issuer} and (state in ('published','pending')
      or exists(select 1 from flow_rollouts r where (r.space,r.issuer,r.flow,r.baseline)=(v.space,v.issuer,v.id,v.version) and r.state in ('full','blocked'))) order by id,version`
    const [pipe] = await tx`select pins,revision from module_pipelines where space=${s} and issuer=${issuer}`
    const impact = (v: Product) => {
      const refs = graphs.filter((r) => r.graph.nodes.some((n: { use: string }) => n.use === v.alias))
      const pipeline = pipe?.pins.some((p: { alias: string }) => p.alias === v.alias) ? pipe.revision : null
      const deps = inv.active.filter((t) => t.r.requires.some((r) => r.publisher + '/' + r.id === v.family))
      return {
        affected: [
          ...refs.map(
            (r) => r.graph.title + ' · V' + r.version + (r.state === 'archived' ? '（回滚保留）' : ''),
          ),
          ...deps.map((r) => r.title + ' ' + r.version),
          ...(pipeline !== null ? ['工作区初始化组合'] : []),
        ],
        impact: hash([
          policy,
          v.binding,
          refs.map((r) => [r.id, r.version, r.state]),
          pipeline,
          deps.map((t) => t.digest),
          inv.active.includes(v),
        ]),
      }
    }
    if (x.action === 'status') {
      const items: LimitsView[] = []
      const counts =
        await tx`select digest,count(*) filter(where state<>'denied')::int calls,count(*) filter(where state='running' and expires_at>clock_timestamp())::int running,
       count(*) filter(where state='denied')::int denied,count(*) filter(where state in ('failed','expired') or (state='running' and expires_at<=clock_timestamp()))::int failed
       from partner_calls where space=${s} and issuer=${issuer} and started>clock_timestamp()-interval '1 minute' group by digest`
      const revisions = await tx<
        (Policy & { digest: string })[]
      >`select * from partner_policies where space=${s} and issuer=${issuer} order by revision desc`
      for (const v of products) {
        const history = revisions.filter((p) => p.digest === v.digest),
          last = history[0],
          active = history.find((p) => p.state === 'approved')
        const pending = last?.state === 'pending' ? last : undefined,
          view = impact(v)
        const c = counts.find((a) => a.digest === v.digest)
        items.push({
          digest: v.digest,
          title: v.title,
          version: v.version,
          family: v.family,
          external: v.external,
          installed: inv.active.includes(v),
          revision: last?.revision ?? 0,
          rules: active?.rules ?? defaults,
          pending: pending?.rules,
          ...view,
          stale: !!pending && (pending.policy !== policy || pending.binding !== view.impact),
          note: last?.reason ?? '',
          calls: c?.calls ?? 0,
          running: c?.running ?? 0,
          denied: c?.denied ?? 0,
          failed: c?.failed ?? 0,
        })
      }
      return { items }
    }
    const v = products.find((t) => t.digest === x.digest)
    ensure(v, '无此授权版本', 404)
    const { last, rules } = await policies(tx, s, issuer, v.digest)
    const binding = impact(v).impact
    ensure((last?.revision ?? 0) === x.revision, '配置版本已变化')
    if (x.action === 'propose') {
      ensure(last?.state !== 'pending' && rules.mode !== 'retired', '已有待审配置或版本已退役')
      ensure(binding === x.impact && hash(x.rules) !== hash(rules), '影响已变化或未修改权限')
      await tx`insert into partner_policies(space,issuer,digest,revision,policy,binding,actor,author,rules,state)
       values(${s},${issuer},${x.digest},${x.revision + 1},${policy},${binding},${actor},${member},${tx.json(x.rules)},'pending')`
      await audit(tx, s, actor, '提交模块运行策略', x.digest, { revision: x.revision + 1, mode: x.rules.mode })
      return { state: 'pending' }
    }
    ensure(last?.state === 'pending', '申请已处理')
    if (x.action === 'review') {
      ensure(last.actor !== actor && last.author !== member, '请由独立审核人处理', 403)
      if (x.approve) ensure(last.policy === policy && last.binding === binding, '依赖或影响已变化，需重新提交')
    } else ensure(last.author === member || last.policy !== policy, '只允许发起人撤回', 403)
    const state = x.action === 'withdraw' ? 'withdrawn' : x.approve ? 'approved' : 'rejected'
    await tx`update partner_policies set state=${state},reviewer=${x.action === 'review' ? member : null},reason=${x.action === 'review' ? x.reason : null}
    where space=${s} and issuer=${issuer} and digest=${x.digest} and revision=${x.revision}`
    await audit(tx, s, actor, '模块运行策略 · ' + state, x.digest, {
      revision: x.revision,
      mode: last.rules.mode,
    })
    return { state }
  })
}

export class LimitError extends Problem {}
type Origin = 'uploads' | 'packages' | 'workspace' | 'probes'
// Check the install and policy again at dispatch and completion. Reservations commit before work starts.
export function governCalls(db: Pool, s: string, u: Access, hub: Registry, origin: Origin, aliases: string[]) {
  const issuer = u.identity.issuer,
    { current } = workspaceAccess(s, u)
  hub.admission = async (e, input, work) => {
    if (!aliases.includes(e.alias))
      return span('module', e.remote ? 'remote' : e.pin.stage, () => work({ timeout: 12000, bytes: 3000000 }))
    const id = randomUUID(),
      bytes = Buffer.byteLength(JSON.stringify(input))
    const read = async (tx: DB) => {
      await lock(tx, s)
      await current(tx)
      checkRequest(u.view.current, '/api/limits', { action: 'propose' })
      const inv = await inventory(tx, s, issuer)
      const v = (origin === 'probes' ? inv.products : inv.active).find((v) => v.alias === e.alias)
      ensure(v && v.r.item.kind === 'module', '该模块版本已停用', 403)
      if (v.external) {
        ensure(v.route && e.binding === hash([new URL(v.route.url).origin, v.route.tokenEnv]), '服务绑定已更新')
      }
      const { active, rules } = await policies(tx, s, issuer, v.digest)
      return { digest: v.digest, binding: v.binding, revision: active?.revision ?? 0, rules }
    }
    const call = await db.begin(async (tx) => {
      const p = await read(tx),
        r = p.rules
      await tx`update partner_calls set state='expired',ended=clock_timestamp() where space=${s} and issuer=${issuer} and digest=${p.digest} and state='running' and expires_at<=clock_timestamp()`
      const [hits] =
        await tx`select count(*) filter(where state='running')::int busy,count(*)::int n from partner_calls
       where space=${s} and issuer=${issuer} and digest=${p.digest} and state<>'denied' and started>clock_timestamp()-interval '1 minute'`
      const denied =
        r.mode !== 'enabled'
          ? '该版本已暂停或退役'
          : !r[origin]
            ? '未授权此输入来源'
            : bytes > r.bytes
              ? '模块输入超过字节上限'
              : hits.busy >= r.concurrent
                ? '模块并发已满'
                : hits.n >= r.perMinute
                  ? '模块每分钟配额已用完'
                  : ''
      await tx`insert into partner_calls(space,issuer,digest,id,revision,origin,bytes,state,note,expires_at,ended)
      values(${s},${issuer},${p.digest},${id},${p.revision},${origin},${bytes},${denied ? 'denied' : 'running'},${denied},
      clock_timestamp()+(${r.timeout + 2000}::int*interval '1 millisecond'),case when ${!!denied} then clock_timestamp() else null end)`
      return { ...p, denied }
    })
    if (call.denied) throw new LimitError(403, call.denied)
    try {
      const out = await span('module', e.remote ? 'remote' : sandboxMode(), async (details) => {
        details.evidence = call.digest
        return work(call.rules)
      })
      if (Buffer.byteLength(JSON.stringify(out)) > call.rules.bytes)
        throw new LimitError(413, '模块输出超过字节上限')
      await db.begin(async (tx) => {
        const fresh = await read(tx)
        ensure(fresh.binding === call.binding && fresh.revision === call.revision, '运行策略已变化，请重试')
        const [ok] = await tx`update partner_calls set state='done',ended=clock_timestamp()
         where space=${s} and issuer=${issuer} and digest=${call.digest} and id=${id} and state='running'
         and started+${call.rules.timeout}::int*interval '1 millisecond'>clock_timestamp() returning id`
        ensure(ok, '模块已超时')
      })
      return out
    } catch (error) {
      await db`update partner_calls set state='failed',ended=clock_timestamp() where space=${s} and issuer=${issuer} and digest=${call.digest} and id=${id} and state='running'`
      throw error
    }
  }
}

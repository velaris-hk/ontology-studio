import { compatibility, sandbox } from './compatibility.ts'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import {
  authenticate,
  compareVersion,
  digestOf,
  envelope,
  partnerId,
  validateRelease,
  type Release,
} from '../modules/market.ts'
import { registry, remote, Registry } from '../modules/registry.ts'
import { examples } from '../solutions/market.ts'
import { catalog } from '../solutions/catalog.ts'
import { lock } from './catalog.ts'
import { audit, type DB, type Pool } from './db.ts'
import { hash, workspaceAccess } from './module-access.ts'
import { checkRequest } from './permissions.ts'
import { ensure, text } from './shared.ts'
import type { Access } from './access.ts'

const publisher = z.strictObject({
  id: partnerId.refine((v) => v !== 'studio'),
  name: text,
  publicKey: z.string().min(40).max(1024),
  spaces: z.array(text).min(1),
  routes: z
    .array(remote.pick({ url: true, tokenEnv: true }).extend({ id: text, version: text }))
    .max(64)
    .default([]),
})
type Publisher = z.infer<typeof publisher>
async function trusted() {
  const file = process.env.STUDIO_MARKET
  const list = file
    ? publisher
        .array()
        .max(64)
        .parse(JSON.parse(await readFile(file, 'utf8')))
    : []
  ensure(new Set(list.map((t) => t.id)).size === list.length, '发布者标识重复')
  return list
}
function describe(r: Release, p?: Publisher) {
  const digest = digestOf(r),
    item = r.item
  const { id, version, title } = item.kind === 'solution' ? item.pack : item.manifest
  const family = r.publisher + '/' + id,
    alias = 'addon-' + digest.slice(0, 28)
  const route = p?.routes.find((t) => t.id === id && t.version === version)
  const external = item.kind === 'module' && !item.metrics
  const stage = item.kind === 'module' ? item.manifest.stage : 'solution'
  const binding = hash([digest, p?.publicKey, external ? route : null])
  return {
    r,
    digest,
    family,
    alias,
    binding,
    stage,
    version,
    title,
    id,
    author: p?.name ?? 'Velaris Studio',
    external,
    route,
  }
}
export type Product = ReturnType<typeof describe>
async function registered(body: unknown) {
  const data = envelope.parse(body)
  const p = (await trusted()).find((p) => p.id === data.release.publisher)
  ensure(p, '未登记的发布者', 403)
  const r = authenticate(data, p.publicKey)
  return { r, data, v: describe(r, p) }
}
export async function partnerSandbox(body: unknown) {
  return sandbox((await registered(body)).r)
}
export async function publishRelease(db: Pool, body: unknown) {
  const { data, r, v } = await registered(body)
  const p = { id: r.publisher }
  return db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${v.family}))`
    const rows =
      await tx`select stage,version,digest from market_releases where publisher=${p.id} and product=${v.id}`
    if (rows.find((t) => t.digest === v.digest)) return { digest: v.digest, version: v.version }
    ensure(!rows.some((t) => t.version === v.version), '已发布版本不可替换')
    ensure(
      rows.every((t) => t.stage === v.stage),
      '请为不同能力使用新的模块标识',
    )
    ensure(rows.length < 64, '单个产品的版本数量已达上限')
    await tx`insert into market_releases(publisher,product,version,kind,stage,digest,envelope)
   values(${p.id},${v.id},${v.version},${r.item.kind},${v.stage},${v.digest},${tx.json(data)})`
    return { digest: v.digest, version: v.version }
  })
}

type Order = {
  family: string
  id: string
  digest: string
  binding: string
  author: string
  actor: string
  state: string
  previous: string | null
  policy: number
  reviewer: string | null
  reason: string | null
}
export async function inventory(tx: DB, s: string, issuer: string) {
  const allowed = (await trusted()).filter((p) => p.spaces.includes(s))
  const products =
    process.env.STUDIO_BUILTIN_SOLUTIONS === 'off' ? [] : examples().map((r) => describe(validateRelease(r)))
  if (allowed.length) {
    const rows =
      await tx`select envelope,digest,publisher from market_releases where publisher in ${tx(allowed.map((p) => p.id))}`
    for (const row of rows) {
      const p = allowed.find((t) => t.id === row.publisher)!
      try {
        const data = envelope.parse(row.envelope)
        const r = authenticate(data, p.publicKey)
        if (r.publisher === p.id && digestOf(r) === row.digest) products.push(describe(r, p))
      } catch {
        continue
      } // A revoked publisher key cannot keep a previously approved artifact active.
    }
  }
  products.sort((a, b) => a.family.localeCompare(b.family) || compareVersion(b.version, a.version))
  const orders = await tx<
    Order[]
  >`select * from market_orders where space=${s} and issuer=${issuer} order by created_at desc`
  const installed = orders.filter((o) => o.state === 'installed')
  const stopped =
    await tx`select distinct on(digest) digest,rules->>'mode' as mode from partner_policies where space=${s} and issuer=${issuer} and state='approved' order by digest,revision desc`
  const off = (v: Product) => stopped.some((r) => r.digest === v.digest && r.mode !== 'enabled')
  const active: Product[] = []
  // Resolve the dependency closure against explicitly reviewed, still-trusted versions.
  const missing = (v: Product) =>
    v.r.requires.filter(
      (d) =>
        !active.some((x) => x.family === d.publisher + '/' + d.id && compareVersion(x.version, d.minimum) >= 0),
    )
  let changed = true
  while (changed) {
    changed = false
    for (const v of products) {
      if (
        !active.includes(v) &&
        !off(v) &&
        installed.some((o) => o.digest === v.digest && o.binding === v.binding) &&
        !missing(v).length
      ) {
        active.push(v)
        changed = true
      }
    }
  }
  const latest = (family: string) => products.find((t) => t.family === family && active.includes(t))
  const bindingFor = (v: Product) =>
    hash(['lab1', v.binding, v.r.requires.map((r) => latest(r.publisher + '/' + r.id)?.binding)])
  const blocked = (v: Product) => {
    const prev = latest(v.family)
    if (off(v)) return '该版本已暂停或退役'
    if (installed.some((o) => o.digest === v.digest))
      return active.includes(v) ? '已安装' : '信任或服务绑定已变更，需发布新版'
    if (prev && compareVersion(v.version, prev.version) <= 0) return '已有更新版本'
    if (v.external && !v.route) return '等待管理员绑定服务地址'
    if (v.external && (process.env[v.route!.tokenEnv]?.length ?? 0) < 24) return '等待管理员配置服务凭据'
    const deps = missing(v)
    return deps.length
      ? '需先安装 ' + deps.map((t) => t.publisher + '/' + t.id + ' ≥ ' + t.minimum).join('、')
      : ''
  }
  return { orders, products, active, latest, blocked, bindingFor }
}
export function route(s: string, v: Product) {
  const item = v.r.item
  ensure(v.route && item.kind === 'module', '服务未绑定')
  return remote.parse({
    alias: v.alias,
    spaces: [s],
    url: v.route.url,
    tokenEnv: v.route.tokenEnv,
    pin: item.manifest,
  })
}
export async function installedCatalog(tx: DB, s: string, issuer: string) {
  const { active, latest, products } = await inventory(tx, s, issuer)
  const hub = await registry(
      s,
      active.filter((x) => x.external).map((v) => route(s, v)),
    ),
    packs = await catalog()
  const addons = active.map((v) => {
    const i = v.r.item
    if (i.kind === 'solution') {
      ensure(!packs.some((p) => p.id === v.alias), '方案包别名冲突')
      packs.push({ ...i.pack, id: v.alias })
    } else if (i.metrics) hub.registerMetrics(v.alias, i.manifest, i.metrics)
    return {
      alias: v.alias,
      family: v.family,
      title: v.title,
      tags: v.r.tags,
      stage: v.stage,
      version: v.version,
      latest: latest(v.family) === v,
    }
  })
  const families = new Set<string>()
  const offers = products
    .filter((v) => {
      if (families.has(v.family) || latest(v.family)) return false
      families.add(v.family)
      return true
    })
    .map((v) => ({ digest: v.digest, title: v.title, tags: v.r.tags }))
  return { hub, packs, addons, offers }
}
const key = { id: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/) }
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('request'), ...key, previous: z.string().nullable() }),
  z.strictObject({ action: z.literal('review'), ...key, approve: z.boolean(), reason: text }),
  z.strictObject({ action: z.literal('withdraw'), ...key }),
])
function details(v: Product) {
  const item = v.r.item
  if (item.kind === 'module')
    return item.metrics
      ? ['本地指标计算', item.metrics.length + ' 项统计']
      : ['独立服务', '运行前确认数据发送范围']
  const b = item.pack.blueprint
  return [
    b.definition.types.length + ' 种对象',
    b.definition.links.length + ' 种关联',
    b.nodes.length + ' 条示例',
    (b.checks?.length ?? 0) + ' 项规则',
  ]
}
export type MarketItem = {
  digest: string
  family: string
  title: string
  version: string
  author: string
  tags: string[]
  notes: string
  details: string[]
  stage: string
  certified: boolean
  installed: boolean
  current: string | null
  previous: string | null
  blocked: string
  affected: number
  request?: { id: string; mine: boolean; stale: boolean }
  lastReason?: string
}
export async function market(db: Pool, s: string, u: Access, body: unknown) {
  const x = command.parse(body)
  checkRequest(u.view.current, '/api/market', x)
  const { member, current } = workspaceAccess(s, u)
  const issuer = u.identity.issuer,
    policy = u.view.version,
    actor = u.actor.id
  return db.begin(async (tx) => {
    await lock(tx, s)
    await current(tx)
    const { products, orders, active, latest, blocked: problem, bindingFor } = await inventory(tx, s, issuer)
    const certificates =
      await tx`select digest,fingerprint from partner_checks where space=${s} and issuer=${issuer} and policy=${policy} and state='certified'`
    const certified = (v: Product) =>
      certificates.some((t) => t.digest === v.digest && t.fingerprint === bindingFor(v))
    const blocked = (v: Product) => {
      const base = problem(v)
      if (base) return base
      if (compatibility(latest(v.family)?.r, v.r).issues.length) return '升级存在不兼容变更，请在开发者中心检查'
      return process.env.STUDIO_REQUIRE_CERTIFICATE === '1' && !certified(v)
        ? '请先在开发者中心完成版本认证'
        : ''
    }
    const pending = orders.filter((t) => t.state === 'pending')
    if (x.action === 'status') {
      const rows =
        await tx`select graph from composition_versions where space=${s} and issuer=${issuer} and state='published'`
      const items: MarketItem[] = products.map((v) => {
        const before = latest(v.family)
        const request = pending.find((t) => t.digest === v.digest)
        const affected = before
          ? rows.filter((r) =>
              r.graph.nodes.some((n: { use: string; pack?: string }) => [n.use, n.pack].includes(before.alias)),
            ).length
          : 0
        return {
          digest: v.digest,
          family: v.family,
          title: v.title,
          version: v.version,
          author: v.author,
          tags: v.r.tags,
          notes: v.r.notes,
          stage: v.stage,
          details: details(v),
          certified: certified(v),
          installed: active.includes(v),
          current: before?.version ?? null,
          previous: before?.digest ?? null,
          affected,
          blocked: blocked(v) || (pending.some((o) => o.family === v.family) ? '已有版本待审' : ''),
          ...(request
            ? {
                request: {
                  id: request.id,
                  mine: member === request.author,
                  stale: request.policy !== policy || v.binding !== request.binding || !!blocked(v),
                },
              }
            : {}),
          lastReason: orders.find((o) => o.digest === v.digest)?.reason ?? undefined,
        }
      })
      return {
        items,
        orphaned: pending
          .filter((o) => !products.some((v) => v.digest === o.digest))
          .map((o) => ({ id: o.id, digest: o.digest })),
      }
    }
    const order = orders.find((t) => t.id === x.id)
    if (x.action === 'withdraw') {
      ensure(order && order.digest === x.digest, '未找到工作区申请', 404)
      ensure(order.state === 'pending' || order.state === 'withdrawn', '申请已处理')
      if (order.state === 'withdrawn') return { state: order.state }
      await tx`update market_orders set state='withdrawn',decided_at=now() where space=${s} and issuer=${issuer} and id=${x.id}`
      await audit(tx, s, actor, '撤回市场申请', order.family, { id: order.id })
      return { state: 'withdrawn' }
    }
    const v = products.find((p) => p.digest === x.digest)
    ensure(v, '该版本不在本企业的授权市场中', 404)
    const previous = latest(v.family)?.digest ?? null
    if (x.action === 'request') {
      if (order) {
        ensure(
          order.digest === v.digest && order.author === member && order.previous === x.previous,
          '请求编号已使用',
        )
        return { state: order.state }
      }
      ensure(!pending.some((o) => o.family === v.family) && previous === x.previous, '申请或安装版本已变更')
      ensure(!blocked(v), blocked(v))
      if (v.external) new Registry(s, [route(s, v)])
      await tx`insert into market_orders(space,issuer,id,family,digest,previous,binding,policy,author,actor,state)
       values(${s},${issuer},${x.id},${v.family},${v.digest},${previous},${v.binding},${policy},${member},${actor},'pending')`
      await audit(tx, s, actor, '提交市场安装申请', v.family, { version: v.version, id: x.id })
      return { state: 'pending' }
    }
    ensure(order && order.digest === v.digest, '未找到工作区申请', 404)
    ensure(order.author !== member && actor !== order.actor, '请由另一位审核人确认', 403)
    const next = x.approve ? 'installed' : 'rejected'
    if (order.state === next && order.reviewer === member && order.reason === x.reason) return { state: next }
    ensure(order.state === 'pending', '申请已处理')
    if (x.approve)
      ensure(
        !blocked(v) && order.binding === v.binding && order.policy === policy && order.previous === previous,
        '授权、依赖或绑定发生变化，请重新申请',
      )
    await tx`update market_orders set state=${next},reason=${x.reason},reviewer=${member},decided_at=now() where space=${s} and issuer=${issuer} and id=${x.id}`
    if (x.approve) await installedCatalog(tx, s, issuer)
    await audit(tx, s, actor, x.approve ? '审核安装市场版本' : '退回市场申请', v.family, {
      version: v.version,
      id: x.id,
    })
    return { state: next }
  })
}

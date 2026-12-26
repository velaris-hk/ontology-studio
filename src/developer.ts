import { governCalls } from './partner-limits.ts'
import { z } from 'zod'
import { inventory, route, type Product } from './market.ts'
import { Registry } from '../modules/registry.ts'
import { release, validateRelease } from '../modules/market.ts'
import { compatibility, sandbox, type LabResult } from './compatibility.ts'
import { workspaceAccess, hash } from './module-access.ts'
import { checkRequest } from './permissions.ts'
import { lock } from './catalog.ts'
import { audit, type DB, type Pool } from './db.ts'
import type { Access } from './access.ts'
import { ensure, text } from './shared.ts'
import type { Diagram } from '../modules/flow.ts'

const digest = z.string().regex(/^[0-9a-f]{64}$/)
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('preview'), source: release }),
  z.strictObject({ action: z.literal('probe'), digest, remote: z.boolean() }),
  z.strictObject({ action: z.literal('submit'), digest, remote: z.boolean(), receipt: digest, id: z.uuid() }),
  z.strictObject({ action: z.literal('withdraw'), id: z.uuid() }),
  z.strictObject({ action: z.literal('review'), id: z.uuid(), approve: z.boolean(), reason: text }),
])
type Report = { test: LabResult; impact: string; receipt: string }
type Certification = {
  id: string
  digest: string
  author: string
  actor: string
  reviewer: string | null
  policy: number
  fingerprint: string
  state: string
  reason: string | null
  report: Report
}
export type CatalogView = {
  digest: string
  title: string
  version: string
  family: string
  author: string
  detail: string
  stage: string
  remote: boolean
  baseline: string | null
  changes: string[]
  issues: string[]
  affected: string[]
  users: string[]
  blocked: string
  status: string
  pending?: string
  own: boolean
  stale: boolean
  reason?: string
  report?: Report
}
export async function developer(db: Pool, s: string, u: Access, body: unknown) {
  const x = command.parse(body)
  checkRequest(u.view.current, '/api/developer', x)
  const { member, current } = workspaceAccess(s, u)
  const issuer = u.identity.issuer,
    policy = u.view.version,
    actor = u.actor.id
  async function catalog(tx: DB) {
    await lock(tx, s)
    await current(tx)
    const inv = await inventory(tx, s, issuer)
    const rows = await tx<
      { id: string; version: number; graph: Diagram }[]
    >`select id,version,graph from composition_versions where space=${s} and issuer=${issuer} and state='published' order by id`
    const orders = await tx<
      Certification[]
    >`select * from partner_checks where space=${s} and issuer=${issuer} order by created_at desc`
    const report = (v: Product) => {
      const old = inv.latest(v.family)
      const affected = old
        ? rows.filter((row) => row.graph.nodes.some((n) => n.use === old.alias || n.pack === old.alias))
        : []
      const dependents = inv.active.filter((item) =>
        item.r.requires.some((dep) => dep.publisher + '/' + dep.id === v.family),
      )
      const diff = compatibility(old?.r, v.r)
      const impact = hash([
        old?.digest ?? null,
        affected.map((a) => [a.id, a.version]),
        dependents.map((a) => a.digest),
      ])
      const fingerprint = inv.bindingFor(v)
      const record = orders.find((c) => c.digest === v.digest && c.state !== 'withdrawn')
      const pending = record?.state === 'pending'
      const invalid =
        !!record &&
        (record.policy !== policy ||
          record.fingerprint !== fingerprint ||
          (pending && record.report.impact !== impact))
      const blocker = inv.blocked(v)
      const blocked = blocker === '已安装' ? '' : blocker || diff.issues[0] || ''
      const view: CatalogView = {
        digest: v.digest,
        title: v.title,
        version: v.version,
        author: v.author,
        family: v.family,
        stage: v.stage,
        detail: v.r.notes,
        baseline: old?.version ?? null,
        changes: diff.changes,
        issues: diff.issues,
        remote: v.external,
        affected: affected.map((r) => r.graph.title + ' · V' + r.version),
        users: dependents.map((d) => d.title + ' ' + d.version),
        blocked,
        status: invalid ? 'stale' : (record?.state ?? 'open'),
        pending: pending ? record.id : undefined,
        own: record?.author === member,
        stale: invalid,
        reason: record?.reason ?? undefined,
        report: record?.report,
      }
      return { impact, fingerprint, view }
    }
    return { inv, report, orders }
  }
  if (x.action === 'preview') {
    const r = validateRelease(x.source)
    await current(db)
    const test = await sandbox(r)
    return db.begin(async (tx) => {
      const { inv } = await catalog(tx)
      const old = inv.latest(
        r.publisher + '/' + (r.item.kind === 'module' ? r.item.manifest.id : r.item.pack.id),
      )
      return { test, ...compatibility(old?.r, r), baseline: old?.version ?? null }
    })
  }
  if (x.action === 'probe' || x.action === 'submit') {
    const target = async (tx: DB) => {
      const { inv, report } = await catalog(tx)
      const product = inv.products.find((t) => t.digest === x.digest)
      ensure(product, '本企业无此发行版', 404)
      const v = report(product)
      ensure(!product.external || x.remote, '需要确认发送固定合成样本', 403)
      return { product, ...v }
    }
    const { product, impact, fingerprint } = await db.begin(target)
    const worker = product.external
      ? { hub: new Registry(s, [route(s, product)]), alias: product.alias }
      : undefined
    if (worker) governCalls(db, s, u, worker.hub, 'probes', [product.alias])
    const test = await sandbox(product.r, worker)
    const receipt = hash([s, issuer, policy, impact, fingerprint, test])
    const result = { test, impact, receipt }
    return db.begin(async (tx) => {
      const fresh = await target(tx)
      ensure(impact === fresh.impact && fingerprint === fresh.fingerprint, '授权或升级影响已变化，请重测')
      if (x.action === 'probe') return result
      ensure(x.receipt === receipt, '测试样本或版本已变化，请重测')
      const view = fresh.view
      ensure(!view.blocked && !view.pending && view.status !== 'certified', view.blocked || '请刷新认证状态')
      await tx`insert into partner_checks(space,issuer,id,digest,fingerprint,author,actor,policy,report,state)
     values(${s},${issuer},${x.id},${x.digest},${fingerprint},${member},${actor},${policy},${tx.json(result)},'pending')`
      await audit(tx, s, actor, '提交版本认证', product.family, { version: product.version, id: x.id })
      return { state: 'pending' }
    })
  }
  return db.begin(async (tx) => {
    const { inv, report, orders } = await catalog(tx)
    if (x.action === 'status')
      return {
        items: inv.products.map((p) => report(p).view),
        required: process.env.STUDIO_REQUIRE_CERTIFICATE === '1',
        revoked: orders
          .filter(
            (o) =>
              o.state === 'pending' && !inv.products.some((p) => p.digest === o.digest) && o.author === member,
          )
          .map((o) => o.id),
      }
    const row = orders.find((o) => o.id === x.id)
    ensure(row, '未找到本工作区申请', 404)
    if (x.action === 'withdraw') {
      ensure(row.author === member && row.state === 'pending', '只能撤回自己的待审申请', 403)
      await tx`update partner_checks set state='withdrawn',decided_at=now() where space=${s} and issuer=${issuer} and id=${row.id}`
      await audit(tx, s, actor, '撤回版本认证', row.id)
      return { state: 'withdrawn' }
    }
    const v = inv.products.find((t) => t.digest === row.digest)
    ensure(v, '该版本已撤销授权', 403)
    ensure(row.actor !== actor && row.author !== member, '请由另一人认证', 403)
    const state = x.approve ? 'certified' : 'rejected'
    if (row.state === state && row.reviewer === member && row.reason === x.reason) return { state }
    ensure(row.state === 'pending', '申请已处理')
    const { view } = report(v)
    if (x.approve)
      ensure(!view.stale && !view.blocked && view.pending === row.id, '兼容性、影响范围或授权已变化，请重测')
    await tx`update partner_checks set state=${state},reason=${x.reason},reviewer=${member},decided_at=now()
    where space=${s} and issuer=${issuer} and id=${row.id}`
    await audit(tx, s, actor, x.approve ? '通过版本认证' : '退回版本认证', v.family, {
      version: v.version,
      id: x.id,
    })
    return { state }
  })
}

import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { lock, model, uuid } from './catalog.ts'
import { ensure, text, key, type Facts, type Actor } from './shared.ts'
import { audit, type DB } from './db.ts'

const context = { purpose: text, consumerRef: text }
const request = z.strictObject({
  ...context,
  object: z.strictObject({ type: key, namespace: text, key: text }),
  paths: z
    .array(key)
    .min(1)
    .max(40)
    .refine((p) => new Set(p).size === p.length),
  modelRelease: text,
})
const proof = z.strictObject({ ...context, bindingId: uuid, snapshotId: uuid })
const open = proof.extend({ evidenceId: uuid })
export type Proof = z.infer<typeof proof>

async function live(db: DB, s: string, a: Actor, id: string, paths: string[]) {
  const rows = await db`select f.id,f.property,f.val,u.ref,u.content_rev,u.policy_rev,u.valid_until,
    e.id as eid,e.locator,e.excerpt from facts f join evidence e on f.space=e.space and f.id=e.fact_id
    join sources u on u.space=e.space and u.id=e.source_id where f.space=${s} and f.object_id=${id}
    and f.property in ${db(paths)} and u.state='published' and f.superseded_by is null
    and (${a.role !== 'viewer'} or u.audience='business') and (u.valid_until is null or u.valid_until>clock_timestamp())
    order by e.id`
  for (const p of paths) {
    const values = new Set(rows.filter((r) => r.property === p).map((r) => r.val))
    ensure(values.size === 1, values.size ? '事实冲突，请先裁定' : '缺少有效依据或无权使用字段 ' + p, 409)
  }
  return rows
}
export async function resolve(db: DB, s: string, a: Actor, input: unknown) {
  const x = request.parse(input)
  await lock(db, s)
  const m = await model(db, s)
  ensure(x.modelRelease === 'v' + m.rev, '模型已变化，需要重新核对')
  const [o] =
    await db`select * from objects where space=${s} and kind=${x.object.type} and namespace=${x.object.namespace} and code=${x.object.key}`
  ensure(o, '对象不存在', 404)
  const rows = await live(db, s, a, o.id, x.paths)
  const until = new Date(
    Math.min(Date.now() + 900000, ...rows.filter((r) => r.valid_until).map((r) => r.valid_until.getTime())),
  )
  const [b] = await db`insert into bindings(space,actor,consumer,purpose,object_id,paths,rev,valid_until)
    values(${s},${a.id},${x.consumerRef},${x.purpose},${o.id},${x.paths},${m.rev},${until}) returning id,snapshot`
  for (const r of rows)
    await db`insert into bound_evidence(space,binding_id,evidence_id,policy_rev) values(${s},${b.id},${r.eid},${r.policy_rev})`
  const fields = m.definition.types.find((t) => t.key === o.kind)!.fields
  const facts = x.paths.map((path) => {
    const list = rows.filter((r) => r.property === path)
    return {
      factId: list[0].id,
      path,
      value: list[0].val,
      unit: fields.find((f) => f.key === path)?.type === 'money' ? 'CNY_fen' : undefined,
      evidence: list.map((r) => ({
        evidenceId: r.eid,
        sourceRef: r.ref,
        contentRev: r.content_rev,
        policyRev: r.policy_rev,
        locator: r.locator,
      })),
    }
  })
  const traceId = randomUUID()
  await audit(db, s, a.id, '绑定事实', o.code, { traceId, binding: b.id })
  return {
    bindingId: b.id as string,
    snapshotId: b.snapshot as string,
    modelRelease: x.modelRelease,
    validUntil: until.toISOString(),
    facts,
    traceId,
  }
}
async function verify(db: DB, s: string, a: Actor, x: Proof) {
  const space = await lock(db, s)
  const [b] = await db`select b.*,o.kind from bindings b join objects o on o.space=b.space and o.id=b.object_id
    where b.space=${s} and b.id=${x.bindingId} and b.snapshot=${x.snapshotId}
    and b.consumer=${x.consumerRef} and b.actor=${a.id} and b.purpose=${x.purpose} and b.valid_until>clock_timestamp()`
  ensure(b, '绑定不可用或已过期', 403)
  ensure(b.rev === space.model_rev, '模型版本已变化')
  const rows = await live(db, s, a, b.object_id, b.paths)
  const original =
    await db`select * from bound_evidence where space=${s} and binding_id=${b.id} order by evidence_id`
  ensure(
    original.length === rows.length &&
      rows.every((r, i) => original[i].evidence_id === r.eid && original[i].policy_rev === r.policy_rev),
    '事实或授权发生变化，需要重新取证',
  )
  let correction: Facts = {}
  if (b.supplement_id) {
    const [source] =
      await db`select p.* from receipt_supplements p join runs r on r.space=p.space and r.id=p.run_id
      where p.space=${s} and p.id=${b.supplement_id} and p.state='approved' and r.case_id::text=${x.consumerRef}
      and (p.attempt=r.attempt or (p.attempt<r.attempt and exists(select 1 from run_steps t join bindings bx on bx.space=t.space and bx.id=t.binding_id where t.space=p.space and t.run_id=p.run_id and bx.supplement_id=p.id and t.action in ('confirm','supply'))))`
    ensure(source && (source.materials || b.kind === 'Receipt'), '补证与当前案件轮次不一致', 403)
    if (source.materials) correction = source.materials.values
    if (b.kind === 'Receipt')
      correction = {
        ...(source.paid_back !== null ? { 'Receipt.paidBack': Number(source.paid_back) } : {}),
        'Receipt.voucher': source.voucher,
        ...(source.payment_status ? { 'Receipt.status': source.payment_status } : {}),
        'Receipt.matchedPay': source.payment,
        'Receipt.matchedRefund': source.refund,
      }
  }
  return { b, rows, correction }
}
// Internal use only. Resolve from the same authorized snapshot that is being checked.
export async function boundValues(db: DB, s: string, a: Actor, x: Proof) {
  const { b, rows, correction } = await verify(db, s, a, proof.parse(x))
  return Object.fromEntries(
    rows.map((r) => {
      const k = b.kind + '.' + r.property
      return [k, correction[k] ?? r.val]
    }),
  )
}
// Reauthorization on a new receipt creates a fresh proof, retaining the exact original evidence.
export async function renew(db: DB, s: string, a: Actor, oldId: string, consumer: string, purpose: string) {
  const [b] =
    await db`select b.*,o.namespace,o.code,o.kind from bindings b join objects o on b.space=o.space and b.object_id=o.id
    where b.space=${s} and b.id=${oldId} and b.actor=${a.id} and b.consumer=${consumer} and b.purpose=${purpose}`
  ensure(b, '原始取证记录与岗位或案件不符', 403)
  const fresh = await resolve(db, s, a, {
    consumerRef: consumer,
    purpose,
    paths: b.paths,
    modelRelease: 'v' + b.rev,
    object: { type: b.kind, namespace: b.namespace, key: b.code },
  })
  const snapshots = async (id: string) =>
    db`select evidence_id,policy_rev from bound_evidence where space=${s} and binding_id=${id} order by evidence_id`
  ensure(
    JSON.stringify(await snapshots(oldId)) === JSON.stringify(await snapshots(fresh.bindingId)),
    '上游取证已变更，不能沿用原裁定',
  )
  await db`update bindings set renewed_from=${oldId},supplement_id=${b.supplement_id} where space=${s} and id=${fresh.bindingId}`
  return fresh
}
export async function check(db: DB, s: string, a: Actor, input: unknown) {
  const { b } = await verify(db, s, a, proof.parse(input))
  return { valid: true, validUntil: b.valid_until, checkedAt: new Date(), traceId: randomUUID() }
}
export async function openEvidence(db: DB, s: string, a: Actor, input: unknown) {
  const x = open.parse(input),
    { rows } = await verify(db, s, a, x)
  const r = rows.find((r) => r.eid === x.evidenceId)
  ensure(r, '凭据未包含此项证据', 403)
  const traceId = randomUUID()
  await audit(db, s, a.id, '查阅证据', r.ref, { traceId })
  return { evidenceId: r.eid, excerpt: r.excerpt, traceId }
}

import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { configured } from './policy-engine.ts'
import { resolveSource } from './proof-config.ts'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Connection } from '../integrations/zhimai/client.ts'
import { audit, type DB, type Pool } from './db.ts'
import { lock, uuid } from './catalog.ts'
import { ensure, type Actor } from './shared.ts'
import { target, original, context } from './holds.ts'
import { ledger, compare, fingerprint, limits, readVoucher, type Original } from './recognition.ts'

type Run = Awaited<ReturnType<typeof target>>
type Prior = Awaited<ReturnType<typeof original>>
const input = context.extend({
  name: z
    .string()
    .min(1)
    .max(140)
    .regex(/^[^/\\\p{C}]+$/u),
  base64: z
    .string()
    .max(Math.ceil(limits / 3) * 4)
    .base64(),
})
const source = (r: Run, p: Prior): Original => ({
  scenario: r.scenario,
  entry: r.entry,
  code: p.code,
  vals: p.vals,
  node: r.current_step,
  plan: r.recovery.plan,
})
async function readable(tx: DB, s: string, binding: string) {
  const [invalid] =
    await tx`select 1 from bound_evidence be join evidence e on e.space=be.space and e.id=be.evidence_id
  join sources u on u.space=e.space and u.id=e.source_id join facts f on f.space=e.space and f.id=e.fact_id
  where be.space=${s} and be.binding_id=${binding} and (f.superseded_by is not null or u.state<>'published' or u.policy_rev<>be.policy_rev or u.valid_until<=now())`
  ensure(!invalid, '原始材料已撤回、过期或失效', 403)
}
async function availableForUpload(tx: DB, s: string, id: string) {
  const [hold] =
    await tx`select 1 from proof_issues where space=${s} and run_id=${id} and action='hold' and resolved_at is null`
  ensure(!hold, '原案验真异常，请由指定复核岗处理后重新上传')
}
export async function resolveIssue(db: Pool, s: string, c: Connection, a: Actor, input: unknown) {
  const x = context.extend({ issue: uuid, note: z.string().trim().min(5).max(300) }).parse(input)
  return db.begin(async (tx) => {
    await lock(tx, s)
    const r = await target(tx, s, c, x)
    ensure(
      a.post && a.role === 'reviewer' && r.recovery?.plan?.reviewer === a.post && a.id !== r.actor,
      '仅指定复核岗位可处理',
      403,
    )
    const [row] = await tx`update proof_issues set resolver=${a.id},resolved_at=now(),decision=${x.note}
     where space=${s} and id=${x.issue} and run_id=${x.id} and node=${r.current_step} and attempt=${x.attempt} and case_rev=${x.rev} and review_post=${a.post} and action='hold' and resolved_at is null returning id`
    ensure(row, '异常已处理或不属于当前案件')
    await audit(tx, s, a.id, '退回补交凭证', r.scenario, { run: r.id, issue: x.issue })
    return { id: x.issue, state: 'retry' }
  })
}
async function eligible(tx: DB, s: string, c: Connection, a: Actor, x: z.infer<typeof context>) {
  const r = await target(tx, s, c, x)
  ensure(
    a.role === 'owner' && r.actor === a.id && r.recovery?.plan?.verification === 'required',
    '仅本案办理人可在验真节点上传凭证',
    403,
  )
  const [pending] =
    await tx`select 1 from receipt_supplements where space=${s} and run_id=${x.id} and state='pending'`
  ensure(!pending, '请先处理待审凭证')
  await availableForUpload(tx, s, x.id)
  const prior = await original(tx, s, x.id, r.current_step)
  await readable(tx, s, prior.binding_id)
  return { r, prior }
}

export async function inspectFile(db: Pool, s: string, c: Connection, a: Actor, payload: unknown) {
  const x = input.parse(payload)
  await eligible(db, s, c, a, x)
  const bytes = Buffer.from(x.base64, 'base64')
  const lines = await readVoucher(x.name, bytes)
  return db.begin(async (tx) => {
    await lock(tx, s)
    const { r, prior } = await eligible(tx, s, c, a, x)
    const orig = source(r, prior)
    const report = orig.plan.policy
      ? configured(orig, x.name, bytes, lines, await resolveSource(tx, s, orig.node, orig.plan))
      : compare(orig, x.name, bytes, lines, await ledger())
    const fail = report.exception
    if (fail && fail.action !== 'retry') {
      await tx`insert into proof_issues(space,run_id,node,attempt,case_rev,review_post,category,action,message,digest,author)
        values(${s},${x.id},${orig.node},${x.attempt},${x.rev},${orig.plan.reviewer},${fail.category},${fail.action},${fail.message},${report.digest},${a.id})`
    }
    if (orig.plan.policy && !report.verified)
      await tx`delete from voucher_files f where f.space=${s} and f.run_id=${x.id} and not exists(select 1 from receipt_supplements p where p.space=f.space and p.file_id=f.id)`
    if (report.verified) {
      report.id = randomUUID()
      await tx`update proof_issues set resolver=${a.id},resolved_at=now(),decision='补交原件通过核验'
        where space=${s} and run_id=${x.id} and node=${orig.node} and attempt=${x.attempt} and action='track' and resolved_at is null`
      // Only the most recent unsubmitted clean original is retained. Reviewed files are immutable.
      await tx`delete from voucher_files f where f.space=${s} and f.run_id=${r.id} and f.author=${a.id}
       and not exists(select 1 from receipt_supplements p where p.space=f.space and p.file_id=f.id)`
      await tx`insert into voucher_files(space,id,run_id,node,attempt,case_rev,author,original_binding,filename,digest,content,lines,report)
       values(${s},${report.id},${r.id},${r.current_step},${r.attempt},${x.rev},${a.id},${prior.binding_id},${x.name},${report.digest},${bytes},${tx.json(lines)},${tx.json(report)})`
    }
    await audit(tx, s, a.id, report.verified ? '演练凭证验真通过' : '凭证核验拦截', r.scenario, {
      run: r.id,
      node: r.current_step,
      digest: report.digest,
      reason: report.checks
        .filter((k) => !k.ok)
        .map((k) => k.label)
        .join('、'),
    })
    return report
  })
}

export async function recheck(
  tx: DB,
  s: string,
  r: Run,
  prior: Prior,
  fileId: string | undefined,
  materials: unknown,
) {
  if (!r.recovery?.plan?.verification) {
    ensure(!fileId, '此节点未启用凭证验真', 400)
    return
  }
  ensure(fileId, '请先上传凭证并通过核验', 400)
  await readable(tx, s, prior.binding_id)
  const [f] =
    await tx`select * from voucher_files where space=${s} and id=${fileId} and run_id=${r.id} and node=${r.current_step}
  and attempt=${r.attempt} and case_rev=${r.external_rev} and original_binding=${prior.binding_id} and author=${r.actor} for share`
  ensure(f && fingerprint(f.content) === f.digest, '原件缺失、文件已替换或凭证与本案不符')
  await availableForUpload(tx, s, r.id)
  const orig = source(r, prior)
  const fresh = orig.plan.policy
    ? configured(orig, f.filename, f.content, f.lines, await resolveSource(tx, s, orig.node, orig.plan))
    : compare(orig, f.filename, f.content, f.lines, await ledger())
  ensure(
    fresh.verified &&
      isDeepStrictEqual({ ...fresh, id: fileId }, f.report) &&
      isDeepStrictEqual(fresh.materials, materials),
    '签发状态、原案或识别字段发生变化，请重新上传',
  )
}

export async function exampleFile(db: DB, s: string, c: Connection, a: Actor, payload: unknown) {
  const { r } = await eligible(db, s, c, a, context.parse(payload))
  const item = (await ledger()).find(
    (i) =>
      i.entry === r.entry && i.node === r.current_step && i.scenario === r.scenario && i.status === 'valid',
  )
  ensure(item && /^[A-Za-z0-9.-]+$/.test(item.name), '此演练没有已签发的对应样例', 404)
  const bytes = await readFile(new URL('../examples/vouchers/' + item.name, import.meta.url))
  ensure(fingerprint(bytes) === item.sha256, '样例与台账不匹配')
  return { base64: bytes.toString('base64'), name: item.name }
}
export async function downloadFile(db: DB, s: string, c: Connection, a: Actor, id: unknown, preview = false) {
  ensure(
    s === pilotSpace && (a.role === 'owner' || (a.role === 'reviewer' && a.post)),
    '仅经办人与对应复核岗可查阅原件',
    403,
  )
  const [f] = await db`select f.*,p.review_post,r.actor from voucher_files f
 join runs r on r.space=f.space and r.id=f.run_id left join receipt_supplements p on p.space=f.space and p.file_id=f.id
 where f.id=${uuid.parse(id)} and f.space=${s} and r.company=${c.companyId} and r.version=${c.version} and r.source_mode='synthetic'`
  ensure(
    f && (a.role === 'owner' ? f.actor === a.id && f.author === a.id : f.review_post === a.post),
    '没有此凭证的访问权限',
    403,
  )
  await readable(db, s, f.original_binding)
  ensure(fingerprint(f.content) === f.digest, '凭证摘要异常')
  await audit(db, s, a.id, preview ? '预览补证原件' : '下载补证原件', f.id, { run: f.run_id, node: f.node })
  return { name: f.filename, content: f.content, lines: f.lines }
}

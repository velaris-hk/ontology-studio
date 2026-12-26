import { mapping, pilotSpace } from '../integrations/zhimai/pilot.ts'
import { originalPlan, requireDuty } from './org-access.ts'
import { context, target, original } from './holds.ts'
import { recheck } from './proof-store.ts'
export { target } from './holds.ts'
import { capabilities, validValue, type Plan } from '../examples/recovery.ts'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { available, call, type Connection, type View } from '../integrations/zhimai/client.ts'
import { audit, type Pool, type DB } from './db.ts'
import { lock, uuid } from './catalog.ts'
import { renew, boundValues } from './bindings.ts'
import { purpose } from './apply-rules.ts'
import { activeRule, type Spec } from './rulebook.ts'
import { validateFlow, matches } from './routing.ts'
import { ensure, type Actor, type Facts } from './shared.ts'
import type { Prior } from './review.ts'

const ref = z
  .string()
  .trim()
  .min(1)
  .max(96)
  .regex(/^[A-Za-z0-9._-]+$/)
const note = z.string().trim().min(5).max(300)
const intake = context.extend({
  requestKey: uuid,
  payment: ref,
  refund: ref,
  voucher: ref,
  paidBack: z.number().int().min(0).lt(1e12),
  status: z.enum(['已到账', '处理中', '失败']),
  evidence: note,
})
const materials = z.strictObject({
  values: z.record(
    z.string().regex(/^[A-Za-z]\w*\.[A-Za-z]\w*$/),
    z.union([z.boolean(), z.number().int(), z.string().trim().max(96)]),
  ),
  documents: z.array(ref).min(1).max(5),
})
const generic = context.extend({
  requestKey: uuid,
  node: z.string(),
  fileId: uuid.optional(),
  materials,
  evidence: note,
})
export function checkMaterials(node: string, plan: Plan, prior: Facts, data: z.infer<typeof materials>) {
  const { documents, values } = data
  ensure(
    documents.length === plan.documents.length && new Set(documents).size === documents.length,
    '请补齐各份不同的凭证编号',
    400,
  )
  const cap = capabilities[node]
  ensure(
    Object.keys(values).length === plan.fields.length &&
      plan.fields.every((k) => validValue(cap.fields[k], values[k])),
    '材料缺失、类型错误或包含额外字段',
    400,
  )
  const status = values['Receipt.status']
  if (status !== undefined) ensure(['已到账', '处理中', '失败'].includes(String(status)), '未知到账状态', 400)
  if (node === 'R12') {
    if ('Allocation.variable' in values)
      ensure(
        Number(values['Allocation.variable']) + Number(values['Allocation.unallocated']) ===
          Number(prior.variable) + Number(prior.unallocated),
        '分摊前后费用总额不一致',
        400,
      )
    if ('Allocation.estimate' in values)
      ensure(['是', '否'].includes(String(values['Allocation.estimate'])), '未知暂估状态', 400)
    if ('Allocation.version' in values)
      ensure(values['Allocation.version'] !== prior.version, '请使用新的分摊版本', 400)
  }
}
export const decision = context.extend({ proposal: uuid, accept: z.boolean(), note })
export type Decision = z.infer<typeof decision>
export async function submitSupplement(db: Pool, s: string, c: Connection, a: Actor, input: unknown) {
  ensure(a.role === 'owner' && s === pilotSpace, '仅办理人可以补证', 403)
  const x = z.union([generic, intake]).parse(input)
  const voucher = 'materials' in x ? x.materials.documents[0] : x.voucher
  return db.begin(async (tx) => {
    await lock(tx, s)
    const [existing] =
      await tx`select p.*,r.case_id from receipt_supplements p join runs r on r.space=p.space and r.id=p.run_id
      where p.space=${s} and p.request_key=${x.requestKey}`
    if (existing) {
      ensure(
        existing.run_id === x.id &&
          existing.case_id === x.caseId &&
          existing.case_rev === x.rev &&
          existing.author === a.id &&
          existing.attempt === x.attempt + 1 &&
          existing.voucher === voucher &&
          existing.evidence === x.evidence &&
          ('materials' in x
            ? (existing.file_id ?? undefined) === x.fileId &&
              existing.node === x.node &&
              isDeepStrictEqual(existing.materials, x.materials)
            : !existing.plan &&
              Number(existing.paid_back) === x.paidBack &&
              existing.payment === x.payment &&
              existing.refund === x.refund &&
              existing.payment_status === x.status),
        '请求标识已用于其他补证',
      )
      return { id: existing.id, state: existing.state, replay: true }
    }
    const r = await target(tx, s, c, x)
    ensure(r.actor === a.id, '无权为该案件提交补证', 403)
    const node = r.current_step
    const prior = await original(tx, s, x.id, node)
    const plan: Plan | undefined = r.recovery?.plan
    ensure(voucher !== prior.vals.voucher, '请使用新的凭证编号', 400)
    if ('materials' in x) {
      ensure(plan && node === x.node, '补证节点与案件不一致', 400)
      checkMaterials(node, plan, prior.vals, x.materials)
      await recheck(tx, s, r, prior, x.fileId, x.materials)
    } else {
      ensure(
        !plan && node === 'O09' && x.payment === prior.vals.payment && x.refund === prior.vals.refund,
        '支付单或退款号与原案不一致',
        400,
      )
    }
    const values = 'materials' in x ? x.materials.values : {}
    const [row] =
      await tx`insert into receipt_supplements(space,run_id,request_key,attempt,case_rev,original_binding,payment,refund,voucher,paid_back,payment_status,evidence,author,state,node,plan,review_post,materials,file_id)
      values(${s},${x.id},${x.requestKey},${x.attempt + 1},${x.rev},${prior.binding_id},${prior.vals.payment ?? null},${prior.vals.refund ?? null},${voucher},
      ${'materials' in x ? (values['Receipt.paidBack'] ?? null) : x.paidBack},${'materials' in x ? (values['Receipt.status'] ?? null) : x.status},${x.evidence},${a.id},'pending',${node},${plan ? tx.json(plan) : null},${plan?.reviewer ?? null},${'materials' in x ? tx.json(x.materials) : null},${'materials' in x ? (x.fileId ?? null) : null})
      on conflict do nothing returning id`
    ensure(row, '该案件已有待审补证或凭证号已使用')
    await audit(tx, s, a.id, '提交节点补证', r.scenario, {
      run: x.id,
      proposal: row.id,
      attempt: x.attempt + 1,
    })
    return { id: row.id, state: 'pending' }
  })
}
export async function decideSupplement(tx: DB, s: string, c: Connection, a: Actor, x: Decision) {
  ensure(a.role === 'reviewer', '需要资料审核员复核回执', 403)
  if (a.post) await requireDuty(tx, s, a.post, 'review', 'native', c.companyId)
  const r = await target(tx, s, c, x)
  ensure(a.post === r.recovery?.plan?.reviewer, '请由配置的审核岗位复核', 403)
  const [p] =
    await tx`update receipt_supplements set reviewer=${a.id},review_note=${x.note},reviewed_at=clock_timestamp(),
    state=${x.accept ? 'approved' : 'rejected'} where space=${s} and id=${x.proposal} and run_id=${x.id} and author=${r.actor} and author<>${a.id}
    and node=${r.current_step} and review_post is not distinct from ${a.post ?? null} and state='pending' and case_rev=${x.rev} and attempt=${x.attempt + 1} returning *`
  ensure(p, '补证已处理、与原案不匹配或提交人自审')
  if (x.accept && (r.recovery?.plan?.verification || p.file_id)) {
    const prior = await original(tx, s, x.id, r.current_step)
    ensure(prior.binding_id === p.original_binding, '原案取证已变更')
    await recheck(tx, s, r, prior, p.file_id, p.materials)
    checkMaterials(p.node, p.plan, prior.vals, p.materials)
  }
  await audit(tx, s, a.id, x.accept ? '审核补证并触发续办' : '驳回节点补证', r.scenario, {
    proposal: p.id,
    run: r.id,
    attempt: p.attempt,
  })
  return { r, p }
}

// A persisted hold has sent no action. Only re-open it after a matching live readback.
export async function recoverHolds(db: Pool, c: Connection) {
  const holds =
    await db`select r.* from runs r where r.space=${pilotSpace} and r.company=${c.companyId} and r.version=${c.version} and r.resumable
 and r.state in ('blocked','error') and r.error in ('案件状态待复核','服务重启，回执待人工核对')
 and r.current_step=r.recovery->>'node'
 and exists(select 1 from run_steps t where t.space=r.space and t.run_id=r.id and t.step=r.current_step and t.action='rule_need'
 and t.attempt=r.attempt and t.remote_rev=r.external_rev and t.ordinal=(select max(ordinal) from run_steps x where x.space=r.space and x.run_id=r.id))`
  if (!holds.length || !(await available(c))) return
  for (const r of holds) {
    const v = await call(c, 'detail', { caseId: r.case_id }).catch(() => null)
    if (
      !v ||
      v.case.rev !== r.external_rev ||
      v.currentStep?.code !== r.current_step ||
      !['review', 'need'].includes(v.case.state) ||
      v.case.delivery ||
      v.case.manualTransfer
    )
      continue
    await db.begin(async (tx) => {
      await lock(tx, r.space)
      const [row] =
        await tx`update runs set state='need',error=null,changed_at=now() where space=${r.space} and id=${r.id} and state=${r.state} and external_rev=${r.external_rev} and resumable returning id`
      if (row)
        await audit(tx, r.space, 'rule-engine', '核实原案并恢复待补证', r.scenario, {
          id: r.id,
          node: r.current_step,
          rev: r.external_rev,
        })
    })
  }
}

// Verify the pinned step and renew upstream proofs without replaying prior actions.
export async function claimSupplement(
  tx: DB,
  s: string,
  c: Connection,
  a: Actor,
  x: Decision,
  view: View,
  actors: (role: string) => Actor,
  modelRev: number,
) {
  ensure(
    x.accept &&
      view.case.id === x.caseId &&
      view.case.rev === x.rev &&
      ['need', 'review'].includes(view.case.state) &&
      view.currentStep &&
      !view.case.delivery &&
      !view.case.manualTransfer,
    '智脉原案已变化，不能自动续办',
  )
  const { r, p } = await decideSupplement(tx, s, c, a, x)
  const v = await activeRule(tx, s, modelRev, r.rule_rev)
  const program = v.program as Spec[]
  validateFlow(program, c)
  const node = r.current_step
  const rule = program.find((t) => matches(t.binding, r.entry, node) && t.binding?.pass === 'resume')
  ensure(
    rule &&
      isDeepStrictEqual(await originalPlan(tx, s, r, node, rule.binding?.recovery ?? null), p.plan) &&
      (!p.plan || r.recovery.key === rule.step) &&
      view.currentStep.code === node &&
      view.currentStep.role === rule.binding?.role,
    '未授权在该节点续办',
  )
  const [other] =
    await tx`select 1 from runs where space=${s} and scenario=${r.scenario} and state in ('running','waiting')`
  ensure(!other, '该订单另有在办案件，请稍后再试')
  const steps = await tx`select * from run_steps where space=${s} and run_id=${r.id} order by ordinal`
  const last = steps.at(-1)
  ensure(
    last &&
      last.step === node &&
      last.state === view.case.state &&
      last.action === 'rule_need' &&
      last.attempt === x.attempt &&
      last.remote_rev === x.rev &&
      last.ordinal === steps.length &&
      steps.every(
        (t) =>
          t.action === 'rule_need' ||
          c.steps.findIndex((k) => k.code === t.step) < c.steps.findIndex((k) => k.code === node),
      ),
    '原案已越过补证节点或记录不完整',
  )
  const previous: Record<string, Facts> = {},
    proofs: Prior[] = []
  for (const t of steps) {
    if (t.action === 'rule_need' && t.binding_id !== p.original_binding) continue
    const actor = actors(t.role)
    ensure(
      c.steps.some((k) => k.code === t.step && k.role === t.role),
      '岗位定义已变化',
    )
    const fresh = await renew(tx, s, actor, t.binding_id, r.case_id, purpose)
    if (t.step === node) {
      ensure(t.binding_id === p.original_binding, '原案凭据已变化')
      continue
    }
    const [kind, , keys] = mapping[t.step]
    const values = await boundValues(tx, s, actor, {
      purpose,
      consumerRef: r.case_id,
      bindingId: fresh.bindingId,
      snapshotId: fresh.snapshotId,
    })
    previous[t.step] = Object.fromEntries(
      Object.entries(keys).map(([key, name]) => [name, values[kind + '.' + key]]),
    )
    proofs.push({
      role: t.role,
      actor,
      proof: { purpose, consumerRef: r.case_id, bindingId: fresh.bindingId, snapshotId: fresh.snapshotId },
    })
  }
  const index = c.steps.findIndex((k) => k.code === node)
  ensure(
    steps.some((t) => t.binding_id === p.original_binding && t.step === node && t.action === 'rule_need') &&
      c.steps
        .slice(0, index)
        .every(
          (t) =>
            previous[t.code] ||
            (['O03', 'O04', 'O05', 'O06'].includes(t.code) &&
              previous.O02?.['return.allowedPath'] === '仅退款'),
        ),
    '原案审批链不完整',
  )
  const [claimed] =
    await tx`update runs set state='running',attempt=${p.attempt},resumable=false,error=null,changed_at=now()
    where space=${s} and id=${r.id} and state='need' and attempt=${x.attempt} returning id,rule_rev,attempt,org_version`
  ensure(claimed, '其他人已开始续办')
  return { node, row: claimed, previous, proofs, ordinal: steps.length, next: view, stopping: false }
}

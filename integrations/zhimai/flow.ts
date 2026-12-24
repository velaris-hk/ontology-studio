import type { Recovery } from '../../examples/recovery.ts'
import type { Outcome } from '../../src/rule-gateway.ts'
import { randomUUID } from 'node:crypto'
import { mapping } from '../../examples/haohu.ts'
import { ensure, type Facts } from '../../src/shared.ts'
import { reconcile, type Connection, type View } from './client.ts'

const notes: Record<string, string> = {
  N10: '物流时限和投递轨迹已核对，交售后复核。',
  O01: '售后受理已关联订单行，等待客服裁定。',
  R02: '原成交期与退款期分别登记，冲减记录已核对。',
  E03: '对照期与样本依据齐备，交付负责人复核。',
}

export type Step = {
  code: string
  role: string
  action: string
  decision?: string
  bindingId?: string
  resumable?: boolean
  recovery?: Recovery
}
type Bridge = {
  native?: View
  previous?: Record<string, Facts>
  resumed?: boolean
  pause: (view: View, step: Step) => Promise<void>
  dispatch: (role: string, method: string, params: Record<string, unknown>) => Promise<View>
  begin: (role: string, gate: boolean) => Promise<void>
  record: (view: View, step?: Step) => Promise<void>
  read: (view: View, kind: string, paths: string[]) => Promise<{ bindingId: string; values: Facts }>
  recheck: () => Promise<void>
  rules: (node: string) => { keys: string[]; resumable: boolean; recovery?: Omit<Recovery, 'original'> }
  evaluate: (view: View, step: Step, key: string) => Promise<Outcome>
  amounts: () => Promise<{ gross: number; contribution: number }>
}
export function guard(code: string, v: Facts, prior: Record<string, Facts>) {
  if (code.startsWith('O0') && ['O03', 'O04', 'O05', 'O06'].includes(code))
    ensure(Object.values(v)[0] === true, '退件核验尚未完成')
  if (code === 'O08')
    ensure(
      Number(v.拟退分) > 0 &&
        [v.可退实付分, v.历史已退分, v.在途冻结分].every((x) => Number(x) >= 0) &&
        Number(v.拟退分) <= Number(v.可退实付分) - Number(v.历史已退分) - Number(v.在途冻结分),
      '拟退金额超过可退余额',
    )
  if (code === 'O10') ensure(v.核准单 === prior.O08.核准单 && v.历史提交数 === 0, '核准单不匹配或已提交过')
  if (code === 'O09') {
    ensure(v.核准分 === prior.O08.拟退分, '回执核准额与核准单不符')
    ensure(
      v.已退分 === v.核准分 &&
        v.支付单号 === v.回执支付单号 &&
        v.退款号 === v.回执退款号 &&
        v.渠道终态 === '已到账',
      '渠道凭据不一致，不能冲减',
    )
  }
  if (code === 'R02')
    ensure(
      v.已冲减次数 === 0 && v.对账标识 === prior.O09.退款号 && v.本次冲减分 === prior.O09.已退分,
      '重复冲减或对账不一致',
    )
  if (code === 'R10')
    ensure(v.退款分 === prior.R02.本次冲减分 && v.期间 === prior.R02.退款期, '退款和核算期间不一致')
}

export async function execute(c: Connection, key: string, bridge: Bridge) {
  let v =
    bridge.native ??
    (await bridge.dispatch('logistics', 'start', { scene: 'return', version: c.version, idempotencyKey: key }))
  if (!bridge.resumed) await bridge.record(v)
  const id = v.case.id,
    state: Record<string, Facts> = bridge.previous ?? {}
  const decisions = new Map<string, Outcome>()
  let hold: string | undefined
  let count = 0
  while (v.currentStep) {
    ensure(++count <= 32, '流程超出预期步骤数')
    const { code, role } = v.currentStep
    ensure(
      c.steps.some((t) => t.code === code && t.role === role) && Object.hasOwn(mapping, code),
      '未知步骤或岗位',
    )
    const [kind, , keys] = mapping[code]
    await bridge.begin(role, v.case.state === 'review')
    const { bindingId, values } = await bridge.read(v, kind, Object.keys(keys))
    const fields: Facts = Object.fromEntries(Object.entries(keys).map(([key, name]) => [name, values[key]]))
    const step: Step = { code, role, action: '', bindingId }
    const plan = bridge.rules(code)
    if (plan.keys.length && !decisions.has(code)) {
      const verdicts: Outcome[] = []
      for (const key of plan.keys) verdicts.push(await bridge.evaluate(v, step, key))
      decisions.set(code, verdicts[0])
      const recoverable = plan.recovery && verdicts.some((t) => t.outcome === 'need')
      ensure(
        !verdicts.some(
          (t, i) => t.outcome === 'block' && !(recoverable && code === 'O06' && plan.keys[i] === code),
        ),
        code + ' 未通过已发布规则校验，已停止办理',
      )
      if (verdicts.some((t) => t.outcome === 'need')) {
        ensure(v.case.state === 'need' || (plan.recovery && v.case.state === 'review'), '当前节点不可补证')
        hold = code
        await bridge.record(v, {
          ...step,
          action: 'rule_need',
          decision: '待补证',
          resumable: plan.resumable,
          recovery: plan.recovery ? { ...plan.recovery, original: values } : undefined,
        })
        break
      }
    }
    guard(code, fields, state)
    state[code] = fields
    const payload: Record<string, unknown> = {
      caseId: id,
      expectedRev: v.case.rev,
      idempotencyKey: randomUUID(),
    }
    if (v.latestHandoff?.deliverableHash) payload.expectedUpstreamHash = v.latestHandoff.deliverableHash
    if (v.case.state === 'need') {
      step.action = 'supply'
      payload.materials = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)]))
    } else if (v.case.state === 'draft_pending' && notes[code]) {
      step.action = 'draft'
      payload.draftText = notes[code]
    } else if (v.case.state === 'review') {
      step.action = 'confirm'
      const path = String(fields['return.allowedPath'])
      step.decision =
        code === 'O02'
          ? decisions.get('O02')?.outcome === 'pass' && ['仅退款', '退货退款'].includes(path)
            ? path
            : '转人工'
          : '通过'
      await bridge.recheck()
      await bridge.pause(v, step)
      return {
        status: 'waiting' as const,
        summary: null,
        issue: v.case.linkedIssueId ?? null,
        decision: null,
        lastState: 'review',
      }
    } else ensure(false, '当前步骤需要人工干预')
    await bridge.recheck()
    v = await bridge.dispatch(role, step.action, payload)
    await bridge.record(v, step)
    if (step.action === 'supply' && v.case.state === 'need' && v.currentStep?.code === code) break
  }
  let summary = null
  if (v.case.state === 'done' && !v.case.manualTransfer) {
    ensure(state.O09 && state.R10 && state.R12 && state.E03, '智脉跳过必需核验步骤')
    const computed = await bridge.amounts()
    const verified = reconcile(v, state)
    ensure(
      verified.gross === computed.gross && verified.contribution === computed.contribution,
      '规则计算与智脉交接凭据不符，停止签收',
    )
    summary = { ...verified, ...computed }
    await bridge.recheck()
    v = await bridge.dispatch('ops', 'deliver', {
      caseId: id,
      expectedRev: v.case.rev,
      decision: 'accept',
      idempotencyKey: randomUUID(),
      proof: '合成演练，依据与核算交接结果一致。',
    })
    await bridge.record(v, { code: 'deliver', role: 'ops', action: 'deliver', decision: 'accept' })
  }
  const last = await bridge.dispatch('ops', 'detail', { caseId: id })
  ensure(last.case.rev === v.case.rev && last.case.state === v.case.state, '智脉案件已更新，需复核')
  if (summary)
    ensure(
      last.case.delivery?.decision === 'accept' &&
        last.case.state === 'done' &&
        reconcile(last, state).R12 === summary.R12,
      '签收回读未通过',
    )
  const status = summary ? 'accepted' : last.case.manualTransfer ? 'manual' : 'need'
  ensure(
    status !== 'need' ||
      last.case.state === 'need' ||
      (hold && last.case.state === 'review' && last.currentStep?.code === hold),
    '案件状态待复核',
  )
  return {
    status,
    summary,
    issue: last.case.linkedIssueId ?? null,
    decision: last.case.delivery?.decision ?? null,
    lastState: last.case.state,
  }
}

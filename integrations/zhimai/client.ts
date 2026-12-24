import { hostRequest } from './session.ts'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import type { Facts } from '../../src/shared.ts'

const config = z.object({
  origin: z.string().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  companyId: z.uuid(),
  prefix: z.string().regex(/^[a-zA-Z0-9]+$/),
  roleSource: z.enum(['pilot', 'catalog']),
  team: z.record(z.string(), z.object({ id: z.uuid(), title: z.string() })),
  connectionId: z.uuid(),
  name: z.literal('皓湖电商 · 本体隔离联调'),
  version: z.string().startsWith('haohu-'),
  commit: z.string(),
  steps: z
    .array(z.object({ code: z.string(), role: z.string(), mode: z.string(), name: z.string() }))
    .length(14),
})
export const detail = z.object({
  case: z.object({
    id: z.uuid(),
    companyId: z.uuid(),
    definitionVersion: z.string(),
    scene: z.literal('return'),
    state: z.string(),
    rev: z.number().int(),
    materialKeys: z.array(z.string()).optional(),
    createdAt: z.string().optional(),
    manualTransfer: z.unknown(),
    linkedIssueId: z.string().nullish(),
    delivery: z.object({ decision: z.string() }).nullish(),
  }),
  currentStep: z.object({ code: z.string(), role: z.string() }).nullish(),
  latestHandoff: z.object({ deliverableHash: z.string() }).nullish(),
  steps: z.array(
    z.object({
      sanitizedSummary: z.string().optional(),
      stepCode: z.string(),
      kind: z.string(),
      handoffHash: z.string().nullish(),
    }),
  ),
})
export type View = z.infer<typeof detail>
export type Connection = z.infer<typeof config>
export function connection() {
  if (!process.env.ZHIMAI_ORIGIN) return null
  const c = config.parse(JSON.parse(readFileSync('.local/connection.json', 'utf8')))
  ensure(c.origin === process.env.ZHIMAI_ORIGIN, '联调实例地址不匹配')
  return c
}

export async function request(c: Connection, path: string, params?: object) {
  const ctx = hostRequest.getStore()
  if (ctx?.bearer) {
    const get = path === 'companies/' + c.companyId + '/org' || path === 'companies/' + c.companyId + '/members'
    const read =
      (path === 'plugins/zhimai.plugin-org/data/governance' && z.strictObject({}).safeParse(params).success) ||
      (path === 'plugins/zhimai.plugin-org/data/flows' &&
        z.strictObject({ scene: z.literal('return'), limit: z.literal(1) }).safeParse(params).success)
    ensure((get && !params) || (read && params), '后台委托不允许此智脉操作', 403)
  }
  const res = await fetch(c.origin + '/api/' + path, {
    method: params ? 'POST' : 'GET',
    headers: {
      origin: c.origin,
      'content-type': 'application/json',
      ...(ctx?.bearer ? { authorization: 'Bearer ' + ctx.bearer } : (ctx?.login ?? {})),
    },
    body: params ? JSON.stringify({ companyId: c.companyId, params }) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(params ? 45000 : 9000),
  })
  const json = await res.json()
  if (!res.ok) {
    console.warn('智脉请求未完成', res.status)
    throw Error('智脉请求失败 ' + path + ' HTTP ' + res.status)
  }
  return json
}
export async function available(c: Connection) {
  try {
    const [h, orgs] = await Promise.all([request(c, 'health'), request(c, 'companies')])
    return (
      h.deploymentMode === 'local_trusted' &&
      h.deploymentExposure === 'private' &&
      h.commit === c.commit &&
      orgs.length === 1 &&
      orgs[0].id === c.companyId &&
      orgs[0].name === c.name
    )
  } catch {
    return false
  }
}
export async function call(c: Connection, action: string, params: Record<string, unknown>) {
  const path = 'plugins/zhimai.plugin-org/' + (action === 'detail' ? 'data' : 'actions') + '/flow-' + action
  const response = await request(c, path, params)
  const result = detail.safeParse(response.data ?? response)
  if (!result.success) {
    console.warn('Invalid response', path, Object.keys(response), result.error.issues.slice(0, 3))
    throw Error('智脉返回结构异常')
  }
  const v = result.data
  ensure(
    v.case.companyId === c.companyId &&
      v.case.definitionVersion === c.version &&
      (!params.caseId || v.case.id === params.caseId),
    '智脉组织、流程版本或案件不匹配',
  )
  return v
}

// Compare the two existing plugin handoff receipts without accessing the plugin ledger.
export function reconcile(view: View, state: Record<string, Facts>) {
  const { 期间, 税费口径, 实付分, 退款分, 补贴分, 销售成本分 } = state.R10
  const { 变动费用分, 分摊版本, 未分摊分, 退款成熟度, 是否暂估 } = state.R12
  const 毛利分 = Number(实付分) - Number(退款分) + Number(补贴分) - Number(销售成本分)
  const 经营贡献分 = 毛利分 - Number(变动费用分)
  function verify(stepCode: string, summary: string, outputs: object) {
    const expected = createHash('sha256')
      .update(JSON.stringify({ stepCode, summary, outputs }))
      .digest('hex')
      .slice(0, 16)
    const step = view.steps.find((x) => x.stepCode === stepCode && x.kind === 'checked')
    ensure(step?.handoffHash === expected, stepCode + ' 的智脉交接结果与本体复算不一致')
    return expected
  }
  const R10 = verify('R10', `${期间} · ${税费口径}\n毛利分=${毛利分}`, { 毛利分, 期间, 税费口径 })
  const R12 = verify(
    'R12',
    `${期间} · ${税费口径} · ${分摊版本} 经营贡献 ${经营贡献分} 分，未分摊 ${未分摊分} 分。退款成熟度 ${退款成熟度}，暂估 ${是否暂估}`,
    { 经营贡献分, 未分摊分 },
  )
  return {
    period: 期间,
    tax: 税费口径,
    paid: 实付分,
    refund: 退款分,
    subsidy: 补贴分,
    cost: 销售成本分,
    gross: 毛利分,
    variable: 变动费用分,
    contribution: 经营贡献分,
    unallocated: 未分摊分,
    allocation: 分摊版本,
    maturity: 退款成熟度,
    estimate: 是否暂估,
    R10,
    R12,
  }
}

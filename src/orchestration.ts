import { isDeepStrictEqual } from 'node:util'
import { project, semantic, type Report } from '../integrations/engines/plan.ts'
import { advanceGraph, prepareGraph, verifyGraph, type Graph } from '../integrations/engines/plan-graph.ts'
import { ensure, Problem } from './shared.ts'
import { fingerprint, type Discovery } from './implementation.ts'
import { openFoundry, privateFile } from './engines.ts'
import type { Intent } from './config-language.ts'

type Input = {
  value: Intent
  base: unknown
  discovery?: Discovery
  report?: Report
  turns: unknown
  receipts: unknown
}
export type Dispatch = {
  phase: 'simulate' | 'semantic' | 'prepare' | 'build' | 'verify' | 'done'
  key?: string
  pendingImport?: string
  semantic?: Awaited<ReturnType<typeof semantic>>
  graph?: Graph
  verified?: Awaited<ReturnType<typeof verifyGraph>>
  seal?: string
  error?: string
  started?: number
}
type Work = Input & { dispatch: Dispatch }
export function initialDispatch(): Dispatch {
  return { phase: 'simulate' }
}

function projection(space: string, id: string, body: Input) {
  const { value, base, discovery, report, turns, receipts } = body
  ensure(report && report.passed === report.total, '请先完成规则和数据验证')
  const key = fingerprint({ space, id, base, value, discovery, report, turns, receipts })
  return project(key, value, report, discovery)
}
function seal(d: Dispatch) {
  return fingerprint([d.key, d.semantic, d.graph, d.verified])
}
export function simulated(space: string, id: string, body: Work) {
  const p = projection(space, id, body)
  const d = body.dispatch
  d.key = p.key
  if (p.rows.length) d.phase = 'semantic'
  else {
    d.phase = 'done'
    d.seal = seal(d)
  }
}
export function interrupted(d: Dispatch, error: unknown) {
  d.error = error instanceof Problem ? error.message : '引擎未响应或返回格式不符，请检查连接后重试'
}
export async function advance(
  space: string,
  id: string,
  body: Work,
  retry: boolean,
  reply?: { round: number; answers: string[] },
) {
  const p = projection(space, id, body)
  const d = body.dispatch
  ensure(p.key === d.key && p.rows.length, '方案已改变，请重新生成')
  if (d.error) {
    if (!retry) return
    if (d.phase === 'build' && d.graph && !d.graph.pending && d.error.includes('生成中断'))
      delete d.graph.generation
    d.started = Date.now()
    delete d.error
  }
  switch (d.phase) {
    case 'semantic':
      d.semantic = await semantic(p, await privateFile('nv-gateway.key'), d.pendingImport, (id) => {
        d.pendingImport = id
      })
      delete d.pendingImport
      d.phase = 'prepare'
      break
    case 'prepare':
      ensure(d.semantic, '语义建模未完成')
      d.graph = await prepareGraph(await openFoundry(), p, d.semantic.names)
      d.started = Date.now()
      d.phase = 'build'
      break
    case 'build':
      ensure(d.graph && d.started, '缺少图谱任务')
      if (reply) d.started = Date.now()
      ensure(Date.now() - d.started < 20 * 60 * 1000, '图谱生成超时，重试会先查询已有任务')
      d.graph = await advanceGraph(await openFoundry(), p, d.graph, reply)
      if (d.graph.load) d.phase = 'verify'
      break
    case 'verify':
      ensure(d.graph, '图谱尚未装载')
      d.verified = await verifyGraph(await openFoundry(), p, d.graph)
      d.phase = 'done'
      d.seal = seal(d)
      break
  }
}
export function validateReceipt(space: string, id: string, body: Work) {
  const d = body.dispatch
  ensure(d.phase === 'done' && !d.error && d.seal === seal(d), '请先完成自动验证')
  const p = projection(space, id, body)
  ensure(
    d.key === p.key &&
      (!p.rows.length || (d.verified?.links === p.rows.length && d.graph?.load && d.semantic?.database)),
    '验证结果与方案不一致，请重新生成',
  )
  return p
}
// Re-check the published references without creating a new model or regenerating a graph.
export async function liveCheck(space: string, id: string, body: Work) {
  const p = validateReceipt(space, id, body)
  if (!p.rows.length) return
  const d = body.dispatch
  try {
    const live = await semantic(p, await privateFile('nv-gateway.key'), d.semantic!.database)
    const graph = await verifyGraph(await openFoundry(), p, d.graph!)
    ensure(
      isDeepStrictEqual(d.semantic, live) && isDeepStrictEqual(d.verified, graph),
      '复核结果已变化，请重新生成',
    )
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem(502, '无法复核已验证的语义模型与方案图谱，请检查引擎后重试')
  }
}

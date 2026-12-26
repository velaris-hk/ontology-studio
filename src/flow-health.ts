import type { DB } from './db.ts'
import type { Diagram, Step } from '../modules/flow.ts'

type Run = { id: string; state: string; steps: Step[] }
export type Health = {
  count: number
  failed: number
  warnings: number
  meanMs: number
  signal: string
  modules: { id: string; n: number; errors: number; warnings: number; ms: number; max: number }[]
}
export function summarize(g: Diagram, history: Run[]): Health {
  const modules = g.nodes
    .map((n) => {
      const steps = history.flatMap((h) => h.steps.filter((t) => t.id === n.id))
      return {
        id: n.id,
        n: steps.length,
        errors: steps.filter((t) => t.error).length,
        warnings: steps.reduce((a, t) => a + t.warnings.length, 0),
        ms: steps.length ? Math.round(steps.reduce((a, t) => a + t.ms, 0) / steps.length) : 0,
        max: Math.max(0, ...steps.map((t) => t.warnings.length)),
      }
    })
    .filter((m) => m.n)
  const failed = history.filter((h) => h.state === 'failed').length
  const count = history.length
  const warnings = modules
    .filter((m) => g.nodes.find((n) => n.id === m.id)?.use !== 'gate')
    .reduce((a, m) => a + m.warnings, 0)
  const meanMs = count
    ? Math.round(history.reduce((a, h) => a + h.steps.reduce((s, t) => s + t.ms, 0), 0) / count)
    : 0
  const slow = modules.find((m) => m.ms > 1500 && m.n >= 3)
  const missing = !g.nodes.some((n) => n.use === 'studio-coverage')
  const signal = !count
    ? '运行后开始评估'
    : failed
      ? '存在失败，请核对出错模块和版本'
      : slow
        ? '有模块平均执行超过 1.5 秒，建议复核服务响应'
        : missing
          ? '建议检查孤立记录和未使用的关联'
          : warnings
            ? '发现告警，建议核对触发原因及阈值'
            : '暂未发现异常，继续观察'
  return { modules, count, failed, warnings, meanMs, signal }
}

// Called inside the original run transaction, under the same workspace lock.
export async function recordHealth(tx: DB, s: string, issuer: string, flow: string, version: number) {
  const [r] = await tx<
    { graph: Diagram }[]
  >`select graph from composition_versions where space=${s} and issuer=${issuer} and id=${flow} and version=${version}`
  const runs = await tx<
    Run[]
  >`select id,state,steps from composition_runs where space=${s} and issuer=${issuer} and flow=${flow} and version=${version}
  and mode='run' and state in ('done','failed') order by created_at desc,id limit 30`
  await tx`update composition_versions set health=${tx.json(summarize(r.graph, runs))} where space=${s} and issuer=${issuer} and id=${flow} and version=${version}`
}

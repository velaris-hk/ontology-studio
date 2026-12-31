// Optional per-host autoscaler. PostgreSQL owns the work, never the supervisor.
import { fork, type ChildProcess } from 'node:child_process'
import { pool, migrate } from './db.ts'
import { ensure } from './shared.ts'
import { defaults } from './runtime-metrics.ts'
import { sandboxReadiness } from '../modules/sandbox.ts'

const scope = process.env.STUDIO_WORKER_SPACE
const capacity = Number(process.env.STUDIO_TASK_SLOTS ?? 3)
const limit = Number(process.env.STUDIO_MAX_WORKERS ?? 4)
const cool = Number(process.env.STUDIO_SCALE_DOWN_SECONDS ?? 30)
ensure(scope === undefined || /^[a-zA-Z0-9_-]{1,96}$/.test(scope), '请核对执行器空间')
ensure(Number.isInteger(capacity) && capacity >= 1 && capacity <= 16, '执行位数量无效')
ensure(Number.isInteger(limit) && limit >= 1 && limit <= 16, '执行器上限无效')
ensure(Number.isInteger(cool) && cool >= 5 && cool <= 3600, '缩容等待时间无效')
ensure((await sandboxReadiness()).ready, '容器运行环境或固定镜像不可用；独立执行器尚未启动', 503)
const db = pool()
await migrate(db)
const children = new Set<ChildProcess>(),
  draining = new Set<ChildProcess>()
let done = false,
  timer: NodeJS.Timeout | undefined,
  idle = 0,
  retryAt = 0,
  failures = 0
function add() {
  const worker = fork(new URL('./runtime-worker.ts', import.meta.url), [], { execArgv: [] })
  children.add(worker)
  worker.once('message', (message) => {
    if (message === 'ready') failures = 0
  })
  function remove() {
    if (!children.delete(worker)) return
    if (!draining.delete(worker) && !done) {
      failures++
      retryAt = Date.now() + Math.min(30000, 500 * 2 ** failures)
      console.error('Runtime worker exited. Replacement scheduled.')
    }
  }
  worker.once('exit', remove)
  worker.once('error', remove)
}
function drain(p: ChildProcess) {
  if (!draining.has(p)) {
    draining.add(p)
    if (p.connected) p.send('drain', () => {})
    else p.kill('SIGTERM')
  }
}
async function tick() {
  try {
    // Saturated tenants can only add their approved parallelism to the capacity target.
    const [row] =
      await db`select coalesce(sum(least(t.demand,coalesce((select (rules->>'slots')::int from runtime_policies p
    where p.space=t.space and p.issuer=t.issuer and state='approved' order by revision desc limit 1),${defaults.slots}))),0)::int as demand
    from (select space,issuer,count(*) as demand from flow_tasks where (${scope ?? null}::text is null or space=${scope ?? null})
      and state in ('queued','running') group by space,issuer) t`
    if (done) return
    const target = Math.min(limit, Math.max(1, Math.ceil(row.demand / capacity)))
    const running = [...children].filter((p) => !draining.has(p))
    if (children.size < target && Date.now() >= retryAt) add()
    idle = running.length > target ? idle + 1 : 0
    if (idle >= cool) {
      drain(running[running.length - 1])
      idle = 0
    }
  } catch {
    if (!done) console.error('Runtime fleet could not read queue')
  }
  if (!done) timer = setTimeout(tick, 1000)
}
async function stop() {
  if (done) return
  done = true
  clearTimeout(timer)
  for (const p of children) drain(p)
  await db.end({ timeout: 3 })
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
await tick()

import { connection } from '../integrations/zhimai/client.ts'
import { pool, migrate } from './db.ts'
import { startFlowTasks } from './flow-tasks.ts'
import { ensure } from './shared.ts'
import { sandboxReadiness } from '../modules/sandbox.ts'

const scope = process.env.STUDIO_WORKER_SPACE
ensure(scope === undefined || /^[a-zA-Z0-9_-]{1,96}$/.test(scope), '请核对执行器空间')
ensure(Number(process.env.STUDIO_TASK_SLOTS ?? 3) > 0, '独立执行器至少需要一个执行位')
ensure((await sandboxReadiness()).ready, '容器运行环境或固定镜像不可用；独立执行器尚未启动', 503)
const db = pool()
await migrate(db)
const stop = startFlowTasks(db, connection(), scope)
console.log('Runtime worker ready')
let draining = false
async function drain() {
  if (draining) return
  draining = true
  await stop()
  await db.end({ timeout: 3 })
  if (process.connected) process.disconnect()
}
process.once('SIGTERM', drain)
process.once('SIGINT', drain)
if (process.send) {
  process.on('message', (value) => {
    if (value === 'drain') void drain()
  })
  process.once('disconnect', drain)
  if (process.connected) process.send('ready')
  else await drain()
}

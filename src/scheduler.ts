import { randomUUID } from 'node:crypto'
import { sandboxMode } from '../modules/sandbox.ts'
import type { DB, Pool } from './db.ts'
import { rate, defaults } from './runtime-metrics.ts'
import { ensure } from './shared.ts'

export async function closeAttempt(
  db: DB,
  s: string,
  issuer: string,
  id: string | null,
  state: 'ok' | 'lost' | 'question' | 'cancelled' | 'failed',
) {
  if (id)
    await db`update runtime_spans set state=${state},ms=least(2147483647,greatest(0,extract(epoch from clock_timestamp()-started)*1000))::int
 where space=${s} and issuer=${issuer} and id=${id} and state='running' and kind='task'`
}

export async function reserve<
  T extends { space: string; issuer: string; attempt_id: string; trace_id: string; kind: string },
>(db: Pool, worker: string, scope?: string) {
  return db.begin(async (tx) => {
    const expired =
      await tx`update flow_tasks set state='cancelled',input=null,checkpoint=null,lease=null,expires_at=null,note='暂存资料已过期',revision=revision+1,changed_at=now()
     where (${scope ?? null}::text is null or space=${scope ?? null}) and kind='plan' and input is not null and created_at<=now()-interval '7 days'
     returning space,issuer,attempt_id`
    for (const row of expired) await closeAttempt(tx, row.space, row.issuer, row.attempt_id, 'cancelled')
    // Skip saturated tenants before locking. Re-read capacity in the next statement after the lock.
    const [lane] = await tx`select l.space,l.issuer from runtime_lanes l
    join lateral (select min(queued_at) as oldest from flow_tasks t where t.space=l.space and t.issuer=l.issuer
      and (state='queued' or (state='running' and expires_at<=clock_timestamp()))) q on q.oldest is not null
    where (${scope ?? null}::text is null or l.space=${scope ?? null})
    and (select count(*) from flow_tasks where space=l.space and issuer=l.issuer and state='running' and expires_at>clock_timestamp())<
    coalesce((select (rules->>'slots')::int from runtime_policies where space=l.space and issuer=l.issuer and state='approved' order by revision desc limit 1),${defaults.slots})
    order by l.last_served nulls first,q.oldest,l.space,l.issuer for update of l skip locked limit 1`
    if (!lane) return
    const { space, issuer } = lane
    const pricing = await rate(tx, space, issuer)
    const [busy] =
      await tx`select count(*)::int n from flow_tasks where space=${space} and issuer=${issuer} and state='running' and expires_at>clock_timestamp()`
    if (busy.n >= pricing.rules.slots) return
    const [task] =
      await tx`select id,attempt_id,case when state='running' then expires_at else queued_at end as waiting
    from flow_tasks where space=${space} and issuer=${issuer} and (state='queued' or (state='running' and expires_at<=clock_timestamp()))
    order by queued_at,id for update skip locked limit 1`
    if (!task) return
    if (task.attempt_id) {
      await closeAttempt(tx, space, issuer, task.attempt_id, 'lost')
      // In-flight children whose process disappeared have no reliable receipt or price.
      await tx`update runtime_spans set state='lost',ms=least(2147483647,greatest(0,extract(epoch from clock_timestamp()-started)*1000))::int
       where space=${space} and issuer=${issuer} and trace_id=(select trace_id from flow_tasks where space=${space} and issuer=${issuer} and id=${task.id})
       and state='running' and parent is not null`
    }
    const [j] = await tx<
      T[]
    >`update flow_tasks set state='running',lease=${randomUUID()},expires_at=clock_timestamp()+interval '45 seconds',
    worker_id=${worker},attempt_id=${randomUUID()},note='正在核对身份和版本',attempts=attempts+1,revision=revision+1,changed_at=now()
    where space=${space} and issuer=${issuer} and id=${task.id} returning *`
    await tx`update runtime_lanes set last_served=clock_timestamp() where space=${space} and issuer=${issuer}`
    await tx`insert into runtime_spans(space,issuer,trace_id,id,worker,kind,label,state,revision,wait_ms)
     values(${space},${issuer},${j.trace_id},${j.attempt_id},${worker},'task',${j.kind},'running',${pricing.revision},
     least(2147483647,greatest(0,extract(epoch from clock_timestamp()-${task.waiting}::timestamptz)*1000))::int)`
    return { ...j, pricing }
  })
}

export function scale(slots: number, busy: number, waiting: number, idleTicks: number, capacity: number) {
  if (waiting) return Math.min(capacity, Math.max(slots, busy + waiting))
  return idleTicks >= 5 ? Math.max(1, busy, slots - 1) : slots
}
export function scheduleTasks(
  db: Pool,
  run: (id: string) => Promise<boolean>,
  scope?: string,
  capacity = Number(process.env.STUDIO_TASK_SLOTS ?? 3),
) {
  ensure(scope === undefined || /^[a-zA-Z0-9_-]{1,96}$/.test(scope), '请核对执行器空间')
  ensure(Number.isInteger(capacity) && capacity >= 0 && capacity <= 16, '每进程执行位须为 0 到 16 个')
  const id = randomUUID(),
    active = new Set<Promise<void>>()
  let slots = 1,
    idle = 0,
    maintenance = 0,
    done = false,
    timer: NodeJS.Timeout | undefined,
    cycle: Promise<void> | undefined
  const update = () => db`insert into runtime_workers(id,scope,slots,busy,capacity,sandbox,draining)
  values(${id},${scope ?? null},${slots},${active.size},${capacity},${sandboxMode()},${done})
  on conflict(id) do update set heartbeat=clock_timestamp(),slots=excluded.slots,busy=excluded.busy,draining=excluded.draining`
  async function pump() {
    try {
      if (maintenance++ % 60 === 0) {
        await db`delete from runtime_workers where heartbeat<clock_timestamp()-interval '24 hours'`
        await db`update runtime_spans set state='lost' where state='running' and kind<>'task'
         and started<clock_timestamp()-interval '24 hours' and (${scope ?? null}::text is null or space=${scope ?? null})`
        await db`update flow_tasks set state='cancelled',input=null,checkpoint=null,lease=null,expires_at=null,
        note='暂存资料已过期',revision=revision+1,changed_at=now()
        where (${scope ?? null}::text is null or space=${scope ?? null}) and kind='plan' and input is not null
        and state not in ('running','queued') and created_at<=clock_timestamp()-interval '7 days'`
      }
      const [row] =
        await db`select count(*)::int n from (select 1 from flow_tasks where (${scope ?? null}::text is null or space=${scope ?? null})
       and (state='queued' or (state='running' and expires_at<=clock_timestamp())) limit ${capacity}) tasks`
      idle = row.n ? 0 : idle + 1
      slots = scale(slots, active.size, row.n, idle, capacity)
      await update()
      if (!done)
        for (let n = Math.min(row.n, slots - active.size); n > 0; n--) {
          const work = run(id)
            .then(() => {})
            .catch(() => console.error('runtime worker interrupted', id))
            .finally(() => active.delete(work))
          active.add(work)
        }
    } catch {
      console.error('runtime scheduler unavailable', id)
    }
    if (!done) timer = setTimeout(start, 1000)
  }
  function start() {
    cycle = pump()
  }
  if (capacity) start()
  return async () => {
    done = true
    clearTimeout(timer)
    if (!capacity) return
    await cycle
    await update().catch(() => {})
    await Promise.allSettled([...active])
    await db`delete from runtime_workers where id=${id}`.catch(() => {})
  }
}

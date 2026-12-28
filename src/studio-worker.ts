import { withLanguage } from './response-language.ts'
import { startTrace } from './runtime-metrics.ts'
import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import type { ServerResponse } from 'node:http'
import { hostRequest } from '../integrations/zhimai/session.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { jobAccess } from './access.ts'
import { center } from './config-center.ts'
import type { Pool } from './db.ts'
import { proposalEnginesEnabled as enginesEnabled } from './engines.ts'
import { claim, fail, type Claim } from './studio-jobs.ts'
import { ensure } from './shared.ts'

export async function executeJob(db: Pool, c: Connection | null, j: Claim, send: typeof fetch = fetch) {
  await hostRequest.run({}, async () => {
    const a = await jobAccess(db, c, j.space, j)
    const link = j.space === pilotSpace ? c : null
    if (j.engines) ensure(enginesEnabled(j.space, a, !!link), '请先恢复原工作区的引擎绑定', 503)
    const action = j.phase === 'interpret' ? j.kind : 'orchestrate'
    const { _language, ...input } = j.input ?? {}
    const x = j.phase === 'interpret' ? input : { id: j.plan, revision: j.revision }
    await startTrace(
      db,
      j.space,
      j.issuer,
      'request',
      'center',
      () => withLanguage(_language, () => center(db, j.space, a, link, action, x, send, j)),
      j.id,
    )
  })
}
export async function runOne(db: Pool, run: (j: Claim) => Promise<void>) {
  const j = await claim(db)
  if (!j) return false
  const heartbeat = setInterval(() => {
    void db`update studio_jobs set expires_at=clock_timestamp()+interval '30 seconds' where space=${j.space} and id=${j.id} and lease=${j.lease} and expires_at>clock_timestamp()`.catch(
      () => {},
    )
  }, 8000)
  try {
    await run(j)
  } catch (error) {
    await db.begin(async (tx) => {
      const [owned] =
        await tx`select 1 from studio_jobs where space=${j.space} and id=${j.id} and lease=${j.lease} and expires_at>clock_timestamp() for update`
      if (owned) await fail(tx, j, error)
    })
  } finally {
    clearInterval(heartbeat)
  }
  return true
}
// Two bounded workers share a durable queue with other server instances.
export function startWorker(db: Pool, c: Connection | null) {
  let closed = false
  const timers = new Set<NodeJS.Timeout>()
  async function pump() {
    if (closed) return
    const more = await runOne(db, (j) => executeJob(db, c, j)).catch(() => false)
    if (closed) return
    const timer = setTimeout(
      () => {
        timers.delete(timer)
        void pump()
      },
      more ? 40 : 1200,
    )
    timers.add(timer)
  }
  void pump()
  void pump()
  return () => {
    closed = true
    for (const timer of timers) clearTimeout(timer)
  }
}

// Only send wakeups. Fetching progress and decisions always requires a fresh authorized request.
export async function jobStreams(db: Pool) {
  const subscribers = new Map<ServerResponse, string>()
  const listener = await db.listen('studio_progress', (audience) => {
    for (const [res, owner] of subscribers) if (owner === audience) res.write('data: changed\n\n')
  })
  const timer = setInterval(() => {
    for (const res of subscribers.keys()) res.write(': keepalive\n\n')
  }, 18000)
  return {
    subscribe(res: ServerResponse, owner: string) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      })
      res.write('retry: 4000\ndata: ready\n\n')
      subscribers.set(res, owner)
      res.once('close', () => subscribers.delete(res))
    },
    close() {
      clearInterval(timer)
      for (const res of subscribers.keys()) res.end()
      void listener.unlisten().catch(() => {})
    },
  }
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { runtime, type RuntimeStatus } from '../src/runtime.ts'
import { defaults, span, startTrace } from '../src/runtime-metrics.ts'
import { askModel } from '../src/model-gateway.ts'
import { scale, scheduleTasks } from '../src/scheduler.ts'
import { flowTasks, claimTask, performTask } from '../src/flow-tasks.ts'
import { principal, jobAccess } from '../src/access.ts'
import { alpha, beta, db, policy, prompt, reviewer, status, user } from './market-fixture.ts'
const owner = user(alpha)
owner.view.mode = 'demo'
const view = async (s = alpha, u = owner, trace?: string) =>
  (await runtime(db, s, u, { ...status, trace })) as RuntimeStatus
const rates = { ...defaults, slots: 1, queue: 2, tokenMicros: 2, callMicros: 120, dailyYuan: 1 }
const submit = (revision: number, rules = rates) =>
  runtime(db, alpha, owner, { action: 'propose', revision, rules })
const vote = (revision: number, u = reviewer) =>
  runtime(db, alpha, u, { action: 'review', approve: true, revision, reason: '核对成本与并发' })
const enqueue = (s = alpha, u = owner) =>
  flowTasks(db, s, u, { action: 'enqueue', input: prompt('设备包含编号和名称') })

test('service changes require an independent current reviewer and cannot alter another workspace', async () => {
  await assert.rejects(submit(0, { ...rates, slots: 0 }))
  await assert.rejects(submit(0, { ...rates, queue: 501 }))
  await submit(0)
  await assert.rejects(submit(0))
  assert.deepEqual((await view()).rules, defaults)
  await assert.rejects(vote(1, owner))
  await assert.rejects(vote(1, user(alpha, 'reviewer', 'owner')))
  await assert.rejects(vote(0))
  await vote(1)
  await assert.rejects(vote(1))
  assert.deepEqual((await view()).rules, rates)
  assert.deepEqual((await view(beta, user(beta))).rules, defaults)
  await assert.rejects(view(alpha, user(beta)))
  await assert.rejects(view(alpha, user(alpha, 'viewer')))
})
test('store only sanitized evidence and actual provider counts, retain old prices and flag missing usage', async (t) => {
  const old = { ...process.env }
  t.after(() => {
    process.env = old
  })
  process.env.STUDIO_AI_PROVIDER = '97api'
  process.env.API97_GEMINI_KEY = 'test-only'
  process.env.STUDIO_AI_MODEL = 'gemini-4-hydrogen'
  const trace = randomUUID()
  await startTrace(
    db,
    alpha,
    alpha,
    'request',
    'tuning',
    async () => {
      const send = async () =>
        Response.json({
          usage: { total_tokens: 500000 },
          choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
        })
      await askModel('secret-ABC', 'secret-ABC', z.object({ ok: z.boolean() }), send, 'planning')
      await assert.rejects(
        askModel('secret-ABC', 'secret-ABC', z.object({}), async () => new Response('', { status: 401 })),
      )
      await span('step', 'partner', () => span('module', 'container', async () => 42))
    },
    trace,
  )
  const report = await view(alpha, reviewer, trace)
  assert.equal(report.metrics.micros, '1000120')
  assert.equal(report.metrics.models, 2)
  assert.equal(report.metrics.unknown, 1)
  assert.equal(report.metrics.failedCalls, 1)
  assert.equal(report.detail.find((d) => d.state === 'failed')?.evidence, 'HTTP 401')
  assert.ok(report.alerts.some((a) => a.includes('费用')))
  assert.equal(report.detail.length, 5)
  assert.equal(
    report.detail.find((d) => d.kind === 'module')!.parent,
    report.detail.find((d) => d.kind === 'step')!.id,
  )
  assert.doesNotMatch(JSON.stringify(report), /secret-ABC|test-only/)
  await assert.rejects(view(beta, user(beta), trace))
  await submit(1, { ...rates, callMicros: 500 })
  await vote(2)
  assert.equal((await view()).metrics.micros, '1000120')
})
test('parallel reservations enforce queue capacity, issuer isolation, expired-lease fencing and the SLA denominator', async () => {
  const second = user(beta)
  second.view.mode = 'demo'
  await enqueue()
  await enqueue()
  await assert.rejects(enqueue(), /排队/)
  await enqueue(beta, second)
  const rows = (await Promise.all(Array.from({ length: 6 }, () => claimTask(db, alpha)))).filter(Boolean)
  assert.equal(rows.length, 1)
  const first = rows[0]!
  assert.ok(!(await claimTask(db, alpha)))
  await db`insert into runtime_spans(space,issuer,trace_id,id,parent,kind,label,state,revision)
 values(${alpha},${alpha},${first.trace_id},${randomUUID()},${first.attempt_id},'step','workspace','running',2)`
  const next = await claimTask(db, beta)
  assert.ok(next)
  await performTask(db, next, second, null)
  await db`update flow_tasks set expires_at=now()-interval '1 second' where space=${alpha} and id=${first.id}`
  const replacement = await claimTask(db, alpha)
  assert.ok(replacement)
  assert.equal(replacement.id, first.id)
  assert.notEqual(replacement.lease, first.lease)
  await assert.rejects(performTask(db, first, owner, null))
  await performTask(db, replacement, owner, null)
  const last = await claimTask(db, alpha)
  assert.ok(last)
  await performTask(db, last, owner, null)
  const v = await view(alpha, owner, first.trace_id)
  assert.deepEqual(
    v.detail.map((d) => d.state),
    ['lost', 'lost', 'ok'],
  )
  assert.equal(v.metrics.total, 3)
  assert.equal(v.metrics.ok, 2)
  assert.equal(v.metrics.lost, 1)
  assert.ok(v.alerts.some((a) => a.includes('成功率')))
  assert.equal((await view(beta, second)).metrics.total, 1)
})
async function until(condition: () => Promise<boolean>, ms = 14000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await condition()) return
    await delay(160)
  }
  assert.fail('worker did not reach expected condition')
}
test('elastic workers increase slots on backlog, shrink when idle, and unregister on drain', async (t) => {
  assert.equal(scale(1, 1, 100, 0, 3), 3)
  assert.equal(scale(3, 2, 0, 8, 4), 2)
  await enqueue()
  await enqueue()
  const stop = scheduleTasks(db, async () => false, alpha, 2)
  t.after(stop)
  await until(async () => (await view()).slots === 2)
  for (let i = 0; i < 2; i++) {
    const item = await claimTask(db, alpha)
    assert.ok(item)
    await performTask(db, item, owner, null)
  }
  await until(async () => (await view()).slots === 1)
  await stop()
  assert.equal((await view()).workers, 0)
})
test('a real worker process recovers a crashed claim and two standalone workers share one queue', async (t) => {
  const scope = randomUUID(),
    i = await principal(null)
  await db`insert into spaces(id,title) values(${scope},'空白企业')`
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${scope},1,'demo',${db.json(policy)},'owner','test')`
  const actor = policy.profiles.find((p) => p.key === 'owner')!.label
  const u = await jobAccess(db, null, scope, { issuer: 'demo', member: i.user.key, author: actor })
  await enqueue(scope, u)
  const dead = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
  import {pool} from './src/db.ts'
  import {claimTask} from './src/flow-tasks.ts'
  const job=await claimTask(pool(),process.env.STUDIO_WORKER_SPACE)
  process.stdout.write(job.id,()=>process.exit(0))
 `,
    ],
    { encoding: 'utf8', env: { ...process.env, STUDIO_WORKER_SPACE: scope } },
  )
  assert.ok(z.uuid().safeParse(dead).success)
  await db`update flow_tasks set expires_at=now()-interval '1 second' where space=${scope} and id=${dead}`
  for (let n = 0; n < 4; n++) await enqueue(scope, u)
  const workers = [1, 2].map(() =>
    spawn(process.execPath, ['src/runtime-worker.ts'], {
      env: { ...process.env, STUDIO_WORKER_SPACE: scope, STUDIO_TASK_SLOTS: '1' },
      stdio: ['ignore', 'ignore', 'inherit'],
    }),
  )
  t.after(async () => {
    await Promise.all(
      workers.map(async (p) => {
        if (p.exitCode === null && p.signalCode === null) {
          const exit = once(p, 'exit')
          p.kill('SIGTERM')
          await exit
        }
      }),
    )
  })
  await until(async () => (await view(scope, u)).workers === 2)
  await until(async () => (await view(scope, u)).metrics.ok === 5)
  const result = await view(scope, u)
  assert.equal(result.metrics.lost, 1)
  assert.equal(new Set(result.traces.filter((r) => r.state === 'ok').map((r) => r.worker)).size, 2)
  assert.equal(result.traces.length, 5)
  const [row] =
    await db`select count(distinct flow)::int n,sum(attempts)::int tries from flow_tasks where space=${scope} and state='ready'`
  assert.equal(row.n, 5)
  assert.equal(row.tries, 6)
  assert.equal((await view()).workers, 0)
})

test('a host scales from one process to two under load and drains back to one', async (t) => {
  const scope = randomUUID(),
    i = await principal(null)
  await db`insert into spaces(id,title) values(${scope},'弹性测试')`
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${scope},1,'demo',${db.json(policy)},'owner','test')`
  const u = await jobAccess(db, null, scope, {
    issuer: 'demo',
    member: i.user.key,
    author: policy.profiles.find((p) => p.key === 'owner')!.label,
  })
  const p = spawn(process.execPath, ['src/runtime-fleet.ts'], {
    env: {
      ...process.env,
      STUDIO_WORKER_SPACE: scope,
      STUDIO_TASK_SLOTS: '1',
      STUDIO_MAX_WORKERS: '2',
      STUDIO_SCALE_DOWN_SECONDS: '5',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  t.after(async () => {
    if (p.exitCode === null && p.signalCode === null) {
      const exit = once(p, 'exit')
      p.kill('SIGTERM')
      await exit
    }
  })
  await until(async () => (await view(scope, u)).workers === 1)
  for (let n = 0; n < 5; n++) await enqueue(scope, u)
  await until(async () => (await view(scope, u)).workers === 2)
  await until(async () => (await view(scope, u)).metrics.ok === 5)
  await until(async () => (await view(scope, u)).workers === 1)
  const exit = once(p, 'exit')
  p.kill('SIGTERM')
  await exit
  assert.equal((await view(scope, u)).workers, 0)
})

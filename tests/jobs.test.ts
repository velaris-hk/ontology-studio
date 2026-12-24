import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { firstPolicy } from '../examples/access.ts'
import { principal, jobAccess, type Access } from '../src/access.ts'
import { pool, migrate } from '../src/db.ts'
import { center } from '../src/config-center.ts'
import { Problem } from '../src/shared.ts'
import { claim, checkpoint, failure, jobCommand, impactQuestion, readJob } from '../src/studio-jobs.ts'
import { executeJob, runOne } from '../src/studio-worker.ts'
import type { Report } from '../integrations/engines/plan.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool()
const org = 'jobs-' + randomUUID()
let owner: Access
const mock =
  (v: unknown): typeof fetch =>
  async () =>
    Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(v) }] } }],
    })
const goal = {
  title: '供应商准入',
  summary: '记录供应商的合作天数',
  types: [
    {
      key: 'Supplier',
      label: '供应商',
      fields: [{ key: 'days', label: '合作天数', type: 'integer', required: true }],
    },
  ],
}
const start = async (input: object = {}, background: string = randomUUID()) => {
  const result = await center(db, org, owner, null, 'describe', {
    text: '增加供应商的合作天数',
    background,
    ...input,
  })
  assert.ok('job' in result)
  return result.job
}
const detail = (id: string) => readJob(db, org, owner, id)
const list = async () => {
  const r = await jobCommand(db, org, owner, 'jobs', {})
  assert.ok('jobs' in r && r.jobs)
  return r.jobs
}
const act = (id: string, seq: string, action: string) =>
  jobCommand(db, org, owner, 'job-action', { id, seq, action })
const run = async (id: string, value: unknown) => {
  assert.ok(
    await runOne(db, async (j) => {
      assert.equal(j.id, id)
      await executeJob(db, null, j, mock(value))
    }),
  )
  return detail(id)
}
before(async () => {
  await migrate(db)
  const i = await principal(null)
  const policy = firstPolicy(i.directory, i.user, true)
  await db`insert into spaces(id,title) values(${org},'Task tests')`
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${org},1,'demo',${db.json(policy)},'owner','test')`
  owner = await jobAccess(db, null, org, {
    issuer: 'demo',
    member: i.user.key,
    author: policy.profiles.find((p) => p.key === 'owner')!.label,
  })
  Object.assign(process.env, {
    STUDIO_AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'fixture',
    ZHIMAI_GEMINI_KEY: '',
    STUDIO_AI_MODEL: 'fixture',
  })
})
after(async () => {
  await db`delete from studio_job_events where space=${org}`
  await db`delete from studio_jobs where space=${org}`
  await db.end()
})
test('a worker takes a clarification back to simulation without a browser or a publish capability', async () => {
  const id = randomUUID()
  assert.deepEqual(await Promise.all([start({}, id), start({}, id)]), [id, id])
  const asked = await run(id, { questions: ['合作期限用什么单位？'] })
  assert.ok(asked.revision && asked.plan)
  assert.equal(asked.state, 'waiting', asked.error ?? '')
  assert.equal(asked.question?.kind, 'clarify')
  assert.equal(await claim(db), undefined)
  assert.ok((await list())[0].unread)
  const seq = asked.events[0].seq
  await assert.rejects(act(id, seq, 'confirm'), /待确认/)
  await act(id, seq, 'seen')
  assert.ok(!(await list())[0].unread)
  assert.equal(await start({ id: asked.plan, revision: asked.revision, text: '天' }), id)
  const drafted = await run(id, goal)
  assert.equal(drafted.state, 'queued', drafted.error ?? '')
  assert.equal(drafted.phase, 'simulate')
  assert.equal(drafted.plan, asked.plan)
  assert.equal(drafted.revision, asked.revision + 1)
  const ref = { id: drafted.plan, revision: drafted.revision }
  await assert.rejects(center(db, org, owner, null, 'submit', ref), /后台任务/)
  const finished = await run(id, null)
  assert.equal(finished.state, 'done', finished.error ?? '')
  const [p] = await db`select stage,body from configuration_plans where space=${org} and id=${drafted.plan}`
  assert.equal(p.stage, 'draft')
  assert.ok(p.body.report)
  assert.equal((await db`select model_rev from spaces where id=${org}`)[0].model_rev, 0)
  await assert.rejects(center(db, org, owner, null, 'publish', ref), /独立审核/)
  await act(id, seq, 'seen')
  assert.ok((await list()).find((t) => t.id === id)?.unread)
  await act(id, finished.events[0].seq, 'seen')
  assert.ok(!(await list()).find((t) => t.id === id)?.unread)
})
test('credentials stop, network failures back off, manual retry reuses the saved input', async () => {
  assert.equal(failure(new Problem(502, '拒绝认证 401')).retry, false)
  assert.equal(failure(new Problem(429, '稍后重试')).retry, true)
  assert.ok(!failure(new Error('private')).message.includes('private'))
  const id = await start()
  for (let i = 0; i < 4; i++) {
    assert.ok(
      await runOne(db, async (j) => {
        assert.equal(j.id, id)
        await executeJob(db, null, j, async () => new Response(null, { status: 503 }))
      }),
    )
    const j = await detail(id)
    assert.equal(j.attempt, i + 1)
    assert.equal(j.state, i === 3 ? 'failed' : 'retrying')
    assert.equal(await claim(db), undefined)
    if (i < 3) {
      assert.match(j.events[0].message, new RegExp(' ' + [5, 15, 45][i] + ' 秒'))
      await db`update studio_jobs set due_at=now() where space=${org} and id=${id}`
    }
  }
  const last = await detail(id)
  assert.equal(last.retries, 3)
  assert.equal(last.events[0].notice, true)
  await assert.rejects(act(id, last.events[1].seq, 'retry'), /已变化/)
  await act(id, last.events[0].seq, 'retry')
  await assert.rejects(act(id, last.events[0].seq, 'retry'), /已变化/)
  assert.equal((await run(id, goal)).phase, 'simulate')
  assert.equal((await run(id, null)).state, 'done')
})
test('only the new lease may save a checkpoint after a crash, jobs never cross identities', async () => {
  const id = await start()
  const [original, other] = await Promise.all([claim(db), claim(db)])
  const old = original ?? other
  assert.ok(old && old.id === id && !(original && other))
  await db`update studio_jobs set expires_at=now()-interval '1 second' where space=${org} and id=${id}`
  const fresh = await claim(db)
  assert.ok(fresh && fresh.id === id && fresh.lease !== old.lease)
  await assert.rejects(
    db.begin((tx) => checkpoint(tx, old, { phase: 'done' })),
    /接管/,
  )
  const hidden = {
    ...owner,
    identity: { ...owner.identity, user: { ...owner.identity.user, key: 'elsewhere' } },
  }
  await assert.rejects(jobCommand(db, org, hidden, 'job', { id }), /不存在/)
  await assert.rejects(jobCommand(db, org + '2', owner, 'job', { id }), /不存在/)
  await assert.rejects(jobCommand(db, org, hidden, 'job-action', { id, seq: '1', action: 'retry' }), /不存在/)
  await assert.rejects(jobAccess(db, null, org, { ...fresh, member: 'revoked' }), /已变化/)
  await db.begin((tx) =>
    checkpoint(tx, fresh, { phase: 'done', question: { kind: 'confirm', message: '确认权限调整？' } }),
  )
  const pending = await detail(id)
  assert.equal(pending.state, 'waiting')
  await act(id, pending.events[0].seq, 'confirm')
  assert.equal((await detail(id)).state, 'done')
  assert.ok((await detail(id)).events.some((e) => /恢复/.test(e.message)))
})
test('ask about tighter cost limits, replay impact or changed access even with local validation', () => {
  const report = { routes: [], diff: [], affected: 0 } as unknown as Report
  assert.equal(impactQuestion(report), undefined)
  const cost = {
    node: 'R12',
    before: 'Allocation.unallocated <= 1200',
    expression: 'Allocation.unallocated <= 1000',
  }
  assert.match(impactQuestion({ ...report, routes: [cost] } as Report)!.message, /12 元降至 10 元/)
  const relaxed = { ...cost, before: cost.expression, expression: cost.before }
  assert.match(
    impactQuestion({
      ...report,
      routes: [relaxed],
      replay: { history: { compared: 48, before: 96, after: 84 } },
    } as Report)!.message,
    /10 元提高至 12 元.*减少 12 次/,
  )
  assert.match(
    impactQuestion({ ...report, replay: { history: { compared: 20, before: 0, after: 4 } } } as Report)!
      .message,
    /增加 4 次/,
  )
  assert.match(
    impactQuestion({ ...report, diff: [{ target: 'A', before: 'B', after: 'C', field: 'D' }], affected: 2 })!
      .message,
    /2 名成员/,
  )
})

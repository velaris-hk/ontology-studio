// Requires the synthetic dual-entry host. This script never creates cases or sends notifications.
import { state, api, browser } from './knowledge-browser.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { exercise } from './rollout-pilot.mjs'
const runtime = process.argv.includes('--runtime')
const rollout = runtime || process.argv.includes('--rollout')
const prefix = runtime ? 'runtime37-' : rollout ? 'governance36-' : 'autonomy35-'
const { checks } = JSON.parse(await readFile('.local/' + prefix + 'recovery-verified.json', 'utf8'))
const a = 'haohu',
  b = 'plant25',
  useModel = process.env.STUDIO_MARKET_AI === '1'
const role = (s, profile) => api(s, 'identity', { role: profile, profile })
const current = (s) => api(s, 'compositions', { action: 'status' })
const queue = async (s) => (await api(s, 'flow-tasks', { action: 'status' })).tasks
const metrics = async (s) => (await api(s, 'tuning', { action: 'status' })).items
const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const wait = async (s, id) => {
  for (let i = 0; i < 180; i++) {
    const task = (await queue(s)).find((r) => r.id === id)
    if (task && !['queued', 'running'].includes(task.state)) return task
    await new Promise((r) => setTimeout(r, 750))
  }
  throw Error('No worker result')
}
const ref = (e) => ({ id: e.id, version: e.version, seal: e.seal })
const review = async (s, e) => {
  await role(s, 'reviewer')
  await api(s, 'flow-tasks', { action: 'status' }, 403)
  await api(s, 'tuning', { action: 'status' }, 403)
  await api(s, 'compositions', {
    ...ref(e),
    action: 'review',
    approve: true,
    trial: e.trial.id,
    reason: '隔离环境核对后台执行、版本和输出',
  })
  await role(s, 'owner')
}
function verify(s, saved, result) {
  const node = (key) => result.steps.find((t) => t.id === saved.graph.nodes.find((n) => n.use === key)?.id)
  assert.equal(result.state, 'done')
  if (s === a) {
    for (const entry of ['native', 'agent']) {
      const expected = checks
        .filter((c) => c.entry === entry)
        .map((c) => c.id)
        .sort()
      assert.equal(expected.length, 3)
      assert.equal(node(entry).evidence, digest(expected))
    }
    assert.deepEqual(
      node('compare').items.map((i) => i.value),
      [3, 12],
    )
    assert.equal(node('helix').items[0].value, 1)
    assert.ok(node('rules').items[1].value > 0)
    assert.ok(node('feeds').items[0].value >= 3)
  } else {
    assert.equal(node('workspace').items[1].value, 2)
    assert.equal(node('knowledge').items[0].value, 1)
    assert.equal(node('knowledge').items[2].value, 0)
  }
}
try {
  const m = await state(a),
    n = await state(b)
  assert.equal(m.integration.name, '皓湖电商 · 本体隔离联调')
  assert.match(n.space.title, /长青制造/)
  for (const d of [m, n]) assert.equal(d.access.mode, 'local_implicit')
  assert.equal(checks.length, 6)
  if (runtime) {
    await role(a, 'owner')
    await role(b, 'owner')
    let calls = 0,
      recomputes = 0
    for (const check of checks) {
      const q = { action: 'status', trace: check.id }
      const { detail } = await api(a, 'runtime', q)
      assert.ok(detail.some((d) => d.kind === 'request' && d.label === check.entry))
      assert.ok(detail.every((d) => d.trace_id === check.id && d.state === 'ok'))
      calls += detail.filter((d) => d.label === 'rule').length
      recomputes += detail.filter((d) => d.label === 'recompute').length
      await api(b, 'runtime', q, 404)
    }
    assert.deepEqual([calls, recomputes], [68, 6])
    console.log('PASS 6 scoped traces, 68 rule calls, 6 recompute batches, 6 cross-tenant denials')
  }
  const cases = [
    [
      a,
      b,
      '对在用本体的退货物流、退款到账和成本分摊做原生工作流与 Agent 双入口对账，同时核对规则、数据源、知识采纳和 Helix 装载。',
    ],
    [b, a, '巡检已发布本体的知识治理和采纳情况。'],
  ]
  const journal =
    '.local/' +
    prefix +
    digest([
      useModel,
      cases,
      checks.map((c) => c.id).sort(),
      ...(rollout && process.env.STUDIO_ROLLOUT_ROUND ? [process.env.STUDIO_ROLLOUT_ROUND] : []),
    ]).slice(0, 12) +
    '.json'
  const ids = existsSync(journal) ? JSON.parse(await readFile(journal, 'utf8')) : [randomUUID(), randomUUID()]
  if (!existsSync(journal)) await writeFile(journal, JSON.stringify(ids), { flag: 'wx', mode: 0o600 })
  for (const [i, [s, t, question]] of cases.entries()) {
    await role(s, 'owner')
    await role(t, 'owner')
    const id = ids[i],
      cmd = { action: 'enqueue', input: { action: 'generate', question, files: [], useModel, id } }
    const request = await api(s, 'flow-tasks', cmd)
    assert.deepEqual(request, await api(s, 'flow-tasks', cmd))
    const ticket = await wait(s, id)
    console.log('background', ticket.state, ticket.completed, ticket.total, ticket.note)
    assert.equal(ticket.state, 'ready')
    assert.equal(ticket.completed, ticket.total)
    if (runtime) {
      const q = { action: 'status', trace: ticket.trace_id }
      const { detail, workers, sandbox } = await api(s, 'runtime', q)
      assert.ok(workers > 0)
      assert.ok(detail.some((d) => d.kind === 'task' && d.state === 'ok' && d.worker))
      assert.ok(detail.some((d) => d.kind === 'step'))
      if (useModel) assert.ok(detail.some((d) => d.kind === 'model' && d.state === 'ok'))
      if (s === a)
        for (const entry of ['native', 'agent'])
          assert.ok(
            detail.some(
              (d) =>
                d.label === entry &&
                d.evidence ===
                  digest(
                    checks
                      .filter((c) => c.entry === entry)
                      .map((c) => c.id)
                      .sort(),
                  ),
            ),
          )
      else assert.ok(!detail.some((d) => ['native', 'agent'].includes(d.label)))
      await api(t, 'runtime', q, 404)
      console.log(
        'PASS',
        s,
        sandbox,
        detail.length,
        'spans',
        detail.filter((d) => d.kind === 'model').map((d) => d.tokens),
        'reported tokens',
      )
    }
    const list = async () =>
      (await current(s)).editions.filter((e) => e.id === ticket.flow).sort((a, b) => b.version - a.version)
    let e = (await list())[0]
    assert.ok(e && !e.stale)
    assert.ok(!(await queue(t)).some((j) => j.id === id))
    await api(t, 'flow-tasks', { action: 'take', id, revision: ticket.revision }, 404)
    await api(t, 'compositions', { ...ref(e), action: 'run', request: randomUUID() }, 404)
    assert.ok(!(await metrics(t)).some((o) => o.id === ticket.flow))
    if (s === a) await api(t, 'compositions', { action: 'validate', graph: e.graph }, 403)
    if (rollout) {
      if (e.state === 'draft') await api(s, 'compositions', { action: 'submit', ...ref(e), trial: e.trial.id })
      if (!e.active) await review(s, e)
      await exercise({ api, s, t, e, role, metrics, useModel, list, ref, verify, delivery: s === a })
      continue
    }
    if (e.version === 1) {
      verify(s, e, e.trial)
      if (useModel) assert.match(e.planning.engine, /gemini/i)
      console.log('planner', e.planning.engine, e.graph.nodes.length)
      if (e.state === 'draft') await api(s, 'compositions', { action: 'submit', ...ref(e), trial: e.trial.id })
      if (!e.active) await review(s, e)
      verify(s, e, await api(s, 'compositions', { action: 'run', ...ref(e), request: randomUUID() }))
      const assessment = (await metrics(s)).find((o) => o.id === ticket.flow)
      assert.ok(assessment.count > 0 && assessment.metrics.length > 0)
      if (assessment.tips.length) {
        const draft = await api(s, 'tuning', {
          action: 'trial',
          id: e.id,
          evidence: assessment.evidence,
          model: useModel,
        })
        e = (await list())[0]
        assert.equal(e.version, 2)
        assert.equal(e.state, 'pending')
        assert.equal((await queue(s)).find((j) => j.id === draft.id).state, 'approval')
        assert.equal((await list()).find((j) => j.version === 1).active, true)
        await api(s, 'compositions', { action: 'run', ...ref(e), request: randomUUID() }, 409)
      }
    }
    if (s === a) assert.equal(e.version, 2)
    if (e.version === 2) {
      if (!e.active) await review(s, e)
      const next = (await queue(s)).find((j) => j.flow === ticket.flow && j.kind === 'run')
      const outcome = await wait(s, next.id)
      assert.equal(outcome.state, 'ready', outcome.note)
      e = (await list())[0]
      assert.ok(e.active)
      assert.equal(e.latest.mode, 'run')
      verify(s, e, e.latest)
      if (!e.health) {
        verify(s, e, await api(s, 'compositions', { action: 'run', ...ref(e), request: randomUUID() }))
        e = (await list())[0]
      }
      const actual = (await metrics(s)).find((v) => v.id === e.id)
      assert.equal(actual.count, e.health.count)
      assert.equal(actual.previous.source, 1)
      assert.ok(e.health.modules.length > 0)
      if (useModel) assert.match(e.optimization.engine, /gemini/i)
      console.log(
        'PASS reviewed optimization',
        e.optimization.engine,
        e.optimization.reason,
        actual.count,
        'post-review runs',
      )
    }
    console.log(
      s === a
        ? 'PASS all 6 current receipts, 12 recalculations, rule and graph readbacks'
        : 'PASS isolated manufacturing graph, knowledge and enterprise permissions',
    )
  }
} finally {
  await browser.close()
}

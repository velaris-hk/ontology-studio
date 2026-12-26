// Explicit local pilot only. Replay a previously verified set, never open new business cases here.
import { state, api, browser } from './knowledge-browser.mjs'
import { readFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
const { checks } = JSON.parse(await readFile('.local/market34-recovery-verified.json', 'utf8'))
const a = 'haohu',
  b = 'plant25'
const call = (s, body, status = 200) => api(s, 'compositions', body, status)
const load = (s) => call(s, { action: 'status' })
const switchTo = (s, profile) =>
  api(s, 'identity', { role: profile === 'reviewer' ? 'reviewer' : 'owner', profile })
try {
  const m = await state(a),
    n = await state(b)
  assert.equal(m.integration.name, '皓湖电商 · 本体隔离联调')
  assert.match(n.space.title, /长青制造/)
  for (const v of [m, n]) assert.equal(v.access.mode, 'local_implicit')
  assert.equal(checks.length, 6)
  const useModel = process.env.STUDIO_MARKET_AI === '1'
  const cases = [
    [
      a,
      b,
      '对在用本体的退货物流、退款到账和成本分摊做原生工作流与 Agent 双入口对账，同时核对规则、数据源、知识采纳和 Helix 装载。',
    ],
    [b, a, '请巡检已发布本体的设备与车间关联覆盖率和知识治理情况。'],
  ]
  const batch = createHash('sha256')
    .update(JSON.stringify([checks.map((c) => c.id).sort(), cases, useModel]))
    .digest('hex')
    .slice(0, 16)
  const journal = '.local/market34-pilot-' + batch + '.json'
  const ids = existsSync(journal) ? JSON.parse(await readFile(journal, 'utf8')) : [randomUUID(), randomUUID()]
  if (!existsSync(journal)) await writeFile(journal, JSON.stringify(ids), { flag: 'wx', mode: 0o600 })
  for (const [index, [s, t, question]] of cases.entries()) {
    const id = ids[index]
    await switchTo(s, 'owner')
    await switchTo(t, 'owner')
    const req = { id, action: 'generate', question, files: [], useModel }
    const key = await api(s, 'compose-ai', req)
    assert.deepEqual(await api(s, 'compose-ai', req), key)
    const saved = (await load(s)).editions.find((e) => e.id === id)
    const g = saved.graph
    assert.equal(saved.trial?.state, 'done', saved.latest?.error)
    assert.equal(saved.stale, false)
    console.log(
      'planner',
      saved.planning.engine,
      'steps',
      g.nodes.length,
      'corrections',
      saved.planning.corrections.length,
    )
    if (useModel) assert.match(saved.planning.engine, /gemini/i)
    assert.equal(saved.planning.impact.scenarios, s === a ? 3 : 0)
    if (s === a) {
      await call(t, { action: 'validate', graph: g }, 403)
      await api(t, 'compose-ai', { ...req, id: randomUUID(), useModel: false }, 403)
    }
    assert.equal(
      (await load(t)).editions.some((x) => x.id === key.id),
      false,
    )
    await call(t, { action: 'run', ...key, request: randomUUID() }, 404)
    if (!saved?.active) {
      let trial = saved?.trial
      if (saved?.state !== 'pending') {
        trial = saved.trial
        assert.equal(trial.state, 'done', trial.error + ' ' + trial.steps.at(-1)?.id)
        await call(s, { ...key, action: 'submit', trial: trial.id })
      }
      await switchTo(s, 'reviewer')
      await api(s, 'compose-ai', { ...req, id: randomUUID() }, 403)
      assert.ok((await load(s)).editions.some((e) => e.id === key.id && e.trial?.id === trial.id))
      await call(s, {
        ...key,
        action: 'review',
        approve: true,
        trial: trial.id,
        reason: '本机合成回执与跨工作区隔离验证',
      })
      await call(s, { ...key, action: 'run', request: randomUUID() }, 403)
      await switchTo(s, 'owner')
    }
    const result = await call(s, { ...key, action: 'run', request: randomUUID() })
    assert.equal(result.state, 'done', result.error)
    const step = (use) => result.steps.find((v) => v.id === g.nodes.find((n) => n.use === use).id)
    if (s === a) {
      for (const entry of ['native', 'agent']) {
        const expected = checks
          .filter((c) => c.entry === entry)
          .map((c) => c.id)
          .sort()
        assert.equal(expected.length, 3)
        assert.equal(step(entry).evidence, createHash('sha256').update(JSON.stringify(expected)).digest('hex'))
      }
      assert.deepEqual(
        step('compare').items.map((i) => i.value),
        [3, 12],
      )
      assert.equal(step('helix').items[0].value, 1)
      assert.ok(step('rules').items[1].value > 0)
      console.log('PASS all 6 exact receipts, 12 recalculations, Helix, rules, source health')
    } else {
      assert.equal(step('workspace').items[1].value, 2)
      assert.equal(step('knowledge').items[0].value, 1)
      assert.equal(step('knowledge').items[2].value, 0)
      console.log('PASS independent manufacturing graph, knowledge and negative access probes')
    }
    assert.equal((await load(s)).editions.find((e) => e.id === key.id).latest.id, result.id)
  }
} finally {
  await browser.close()
}

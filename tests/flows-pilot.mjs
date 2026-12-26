// Explicit local pilot only. Replay a previously verified set, never open new business cases here.
import { state, api, browser } from './knowledge-browser.mjs'
import { readFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { recipe, organize } from '../modules/flow.ts'
const { checks } = JSON.parse(await readFile('.local/capabilities33-recovery-verified.json', 'utf8'))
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
  const pair = recipe('pair'),
    other = recipe('workspace')
  for (const use of ['helix', 'knowledge']) {
    pair.nodes.push({ id: use, use, x: 0, y: 0 })
    pair.edges.push({ from: 'n1', to: use }, { from: use, to: pair.nodes.find((n) => n.use === 'summary').id })
  }
  for (const [s, t, g] of [
    [a, b, organize(pair)],
    [b, a, other],
  ]) {
    await switchTo(s, 'owner')
    await switchTo(t, 'owner')
    const status = await load(s)
    if (s === b) {
      assert.ok(status.capabilities.find((c) => c.key === 'agent').disabled)
      await call(s, { action: 'validate', graph: pair }, 403)
    }
    const title = g.title + ' · 隔离联调'
    const previous = status.editions.find((e) => e.graph.title === title)
    const saved = previous && previous.graph.nodes.every((n, i) => n.y === g.nodes[i]?.y) ? previous : undefined
    assert.ok(!previous || (previous.mine && !previous.stale))
    const key = saved
      ? { id: saved.id, version: saved.version, seal: saved.seal }
      : await call(s, {
          action: 'save',
          base: previous?.version ?? 0,
          id: previous?.id ?? randomUUID(),
          graph: { ...g, title },
        })
    assert.equal(
      (await load(t)).editions.some((x) => x.id === key.id),
      false,
    )
    await call(t, { action: 'run', ...key, request: randomUUID() }, 404)
    if (!saved?.active) {
      let trial = saved?.trial
      if (saved?.state !== 'pending') {
        trial = await call(s, { ...key, action: 'simulate', request: randomUUID() })
        assert.equal(trial.state, 'done', trial.error + ' ' + trial.steps.at(-1)?.id)
        await call(s, { ...key, action: 'submit', trial: trial.id })
      }
      await switchTo(s, 'reviewer')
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

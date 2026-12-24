import { test } from 'node:test'
import assert from 'node:assert/strict'
import { definition } from '../examples/haohu.ts'
import { routeRule } from '../src/config-compiler.ts'
import { conflictFields, followUp, measure, type Episode, type Inputs } from '../src/insight-metrics.ts'
import { explain } from '../src/insights.ts'

function data(): Inputs {
  const rule = routeRule(
    {
      node: 'R12',
      thresholdFen: 1200,
      entries: ['native', 'agent'],
      targets: ['R12'],
      source: 'existing',
      reviewer: 'ops',
    },
    [],
    { version: 'tests', steps: [{ code: 'R12', role: 'finance' }] },
  )
  const samples = Array.from({ length: 8 }, (_, i): Episode => ({
    trace: {
      entry: i % 2 ? 'native' : 'agent',
      label: 'private-order-' + i,
      issue: '',
      visited: ['R12', 'R12'],
      observed: i < 6 ? ['R12'] : [],
      facts: {
        'Allocation.variable': 9000,
        'Allocation.unallocated': i < 4 ? 2700 : 1200,
        'Allocation.estimate': '否',
      },
    },
    gross: 34000,
    variable: i < 6 ? 9500 : 9000,
    signed: i < 6 ? 24500 : 25000,
    reviews: [{ node: 'R12', seconds: i === 0 ? 1800 : 10, rejected: i < 2 }],
  }))
  return {
    program: [rule],
    model: definition,
    samples,
    backlog: [],
    sources: [{ node: 'R12', every: 30, enabled: true, fault: false }],
    previous: { rev: 1, cap: 1000 },
  }
}
test('mapped conditions conflict only inside a shared hard gate and entry', () => {
  const { program } = data()
  const other = structuredClone(program[0])
  const b = other.binding!
  b.entries = ['agent']
  b.pass = 'continue'
  b.fail = 'block'
  delete b.recovery
  b.map = { 'Allocation.variable': 'Allocation.unallocated' }
  other.expression = 'Allocation.variable > 1200'
  const rules = [...program, other]
  assert.deepEqual(conflictFields(rules, 'R12', 'agent'), ['Allocation.unallocated'])
  assert.deepEqual(conflictFields(rules, 'R12', 'native'), [])
  assert.deepEqual(measure({ ...data(), program: rules }).options, [])
  b.fail = 'record'
  assert.deepEqual(conflictFields(rules, 'R12', 'agent'), [])
  b.fail = 'block'
  other.expression = 'Allocation.variable >= 1200'
  assert.deepEqual(conflictFields(rules, 'R12', 'agent'), [])
  other.expression = 'Allocation.variable > 1200 || Allocation.variable == 10'
  assert.deepEqual(conflictFields(rules, 'R12', 'agent'), [])
})
test('contradictory recovery predicates are reported even without history', () => {
  const input = data()
  input.samples = []
  input.program[0].binding!.recovery!.conditions.push({ field: 'Allocation.estimate', op: 'eq', value: '是' })
  const m = measure(input)
  assert.equal(m.stats[2].conflicts.length, 2)
  assert.equal(m.stats[2].high, false)
  assert.equal(m.options.length, 0)
})
test('the denominator counts visited cases once, excludes invalid evidence and preserves entry totals', () => {
  const input = data()
  input.samples[0].trace.issue = 'revoked'
  input.samples[1].trace.visited = ['O04']
  const m = measure(input)
  assert.equal(m.excluded, 1)
  const t = m.stats[2]
  assert.deepEqual(
    t.byEntry.map((r) => [r.visited, r.needs]),
    [
      [3, 2],
      [3, 2],
    ],
  )
  assert.equal(t.visited, 6)
  assert.equal(t.needs, 4)
  assert.equal(t.high, true)
  assert.equal(t.compared, 6)
  assert.equal(t.active, 2)
  assert.equal(t.missed, 2)
  assert.equal(t.conflicts.length, 0)
  assert.equal(m.money.compared, 6)
  assert.equal(m.stats[0].high, false)
})
test('late pending reviews, slow decisions and frequent rejections remain distinct', () => {
  const input = data()
  const stat = () => measure(input).stats[2].review
  assert.deepEqual(stat(), {
    p90: 1800,
    slow: true,
    rejected: 2,
    decided: 8,
    rework: true,
    overdue: 0,
    pending: 0,
  })
  input.samples[0].reviews[0].seconds = 15
  assert.equal(stat().slow, false)
  assert.equal(stat().rework, true)
  input.backlog = [{ node: 'R12', overdue: true }]
  input.samples = []
  assert.equal(stat().slow, true)
  assert.equal(stat().overdue, 1)
  assert.equal(stat().rework, false)
})
test('compare against current policy on the same cases and report extra work separately from known exposure', () => {
  const input = data()
  const before = structuredClone(input)
  const m = measure(input)
  assert.deepEqual(m.money, { compared: 8, changed: 6, lower: 6, absolute: 3000, mismatch: 0 })
  const both = m.options.find((t) => t.key === 'both')!
  assert.equal(both.extraReviews, 4)
  assert.equal(both.covered, 2)
  assert.equal(both.coveredFen, 1000)
  assert.equal(both.waitMinutes, 40)
  assert.equal(both.polls, 96)
  assert.deepEqual(input, before)
  input.samples[0].signed = 24501
  const failed = measure(input)
  assert.equal(failed.money.mismatch, 1)
  assert.equal(failed.money.changed, 5)
  assert.deepEqual(failed.options, [])
})
test('no action for unavailable evidence, insufficient data, unhealthy sources or an unproven threshold', () => {
  const input = data()
  input.previous = undefined
  input.sources[0].fault = true
  assert.equal(measure(input).options.length, 0)
  input.sources[0].fault = false
  input.samples[1].trace.facts = {}
  assert.equal(measure(input).options.length, 0)
  input.samples = input.samples.slice(0, 3)
  assert.equal(measure(input).stats[2].high, false)
  assert.equal(measure(input).money.compared, 2)
})
test('post-release comparison counts only witnessed checks that the original rule would omit', () => {
  const input = data()
  const current = structuredClone(input.program)
  current[0].expression = 'Allocation.unallocated <= 1000'
  const out = followUp(input.samples, input.model, input.program, current)
  assert.deepEqual(out, { agent: 4, native: 4, comparable: 8, newChecks: 2, changed: 2, absolute: 1000 })
  input.samples[4].trace.issue = 'revoked'
  assert.equal(followUp(input.samples, input.model, input.program, current).newChecks, 1)
  assert.equal(followUp(input.samples, input.model, current, current).changed, 0)
})
test('the model receives only aggregate signals, concurrent scans share a call and response data cannot add changes', async () => {
  const env = process.env
  const prior = { ...env }
  try {
    Object.assign(env, {
      STUDIO_AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'fixture',
      ZHIMAI_GEMINI_KEY: '',
      STUDIO_AI_MODEL: 'fixture',
    })
    const metrics = measure(data())
    const snap = { metrics, stamp: 'artifact', ruleRev: 2 }
    let calls = 0
    const answer = { focus: 'money', hypothesis: '可能有成本暂估差异', next: '核对分摊版本' }
    const send =
      (value: object): typeof fetch =>
      async (_url, req) => {
        calls++
        const body = String(req?.body)
        assert.match(body, /rework/)
        assert.doesNotMatch(
          body,
          /private-order|Allocation\.|absolute|coveredFen|24500|34000|artifact|thresholdFen/,
        )
        return Response.json({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
        })
      }
    const result = await Promise.all([explain(snap, send(answer)), explain(snap, send(answer))])
    assert.equal(calls, 1)
    assert.deepEqual(result[0]?.value, answer)
    assert.equal(await explain({ ...snap, stamp: 'new' }, send({ ...answer, changes: [{}] })), null)
    assert.equal(calls, 2)
    assert.equal(
      await explain({ ...snap, stamp: 'offline' }, async () => {
        throw Error('offline')
      }),
      null,
    )
    assert.equal(metrics.options.length, 3)
  } finally {
    for (const k of ['STUDIO_AI_PROVIDER', 'GEMINI_API_KEY', 'ZHIMAI_GEMINI_KEY', 'STUDIO_AI_MODEL']) {
      if (prior[k] === undefined) delete env[k]
      else env[k] = prior[k]
    }
  }
})

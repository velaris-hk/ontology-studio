import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projection } from '../integrations/engines/snapshot.ts'
import { checkModel, semanticModel } from '../integrations/engines/nvidia.ts'
import { exercises } from '../integrations/engines/feed.ts'
import { reconcile } from '../integrations/engines/verify.ts'
import { generate, lifecycle, objective, read, stage } from '../integrations/engines/lifecycle.ts'
import type { Foundry } from '../integrations/engines/foundry.ts'
import { checkRequest } from '../src/permissions.ts'
import { demoDirectory } from '../examples/organization.ts'
import { templates } from '../examples/access.ts'
const scenarios = {
  'D1010-L1': ['O09', 'R12'],
  'D1011-L1': ['O04', 'R12'],
  'D1012-L1': ['R12'],
  'D1013-L1': ['O04', 'O09', 'R12'],
}
const cases = () =>
  Object.entries(scenarios).flatMap(([scenario, steps]) =>
    ['native', 'agent'].map((entry) => ({
      id: 'secret-id-' + entry + scenario,
      actor: 'private-actor',
      entry,
      scenario,
      rule_rev: 11,
      state: 'accepted',
      source_mode: 'synthetic',
      invalid: false,
      resumable: false,
      calls: [{ rule_rev: 11, model_rev: 1 }],
      summary: { gross: 34000, variable: 9500, contribution: 24500, unallocated: 700, refund: 18000 },
      supplements: [
        { state: 'rejected', node: steps[0] },
        ...steps.map((node) => ({ state: 'approved', node, proof: 'private-attachment' })),
      ],
    })),
  )
const snap = projection(cases(), 1, 11)
test('signed pair projection is deterministic, strips identifiers and keeps rejection counts', () => {
  assert.equal(snap.rows.length, 8)
  assert.equal(snap.key, projection(cases().reverse(), 1, 11).key)
  assert.equal(snap.rows[0].returned, 1)
  assert.doesNotMatch(JSON.stringify(snap), /secret-id|private-actor|private-attachment/)
  const newer = cases()
  newer[1].id = 'next'
  assert.notEqual(snap.key, projection(newer, 1, 11).key)
})
test('the 12 yuan ceiling passes equality while provisional costs still need evidence', () => {
  const data = cases()
  for (const item of data.slice(0, 4)) item.supplements.pop()
  assert.throws(() => projection(data, 1, 11, 1199))
  assert.equal(projection(data, 1, 11, 1200).rows.filter((t) => t.approved_steps.endsWith('R12')).length, 4)
  data[4].supplements.pop()
  assert.throws(() => projection(data, 1, 11, 1200))
})
test('reject scope, signature, approval, rule, balance and missing-pair failures', () => {
  for (const invalid of [
    { invalid: true },
    { source_mode: 'production' },
    { rule_rev: 10 },
    { state: 'pending' },
    { supplements: [] },
    { calls: [] },
    { resumable: true },
    { entry: 'other' },
  ]) {
    const x = cases()
    Object.assign(x[0], invalid)
    assert.throws(() => projection(x, 1, 11))
  }
  const x = cases()
  x[0].summary.contribution++
  assert.throws(() => projection(x, 1, 11))
  assert.throws(() => projection(cases(), 2, 11))
})
test('non-owner profiles and restricted owners cannot call the engine directly', () => {
  const profiles = templates(demoDirectory())
  const route = '/api/center/engines'
  const owner = profiles.find((p) => p.key === 'owner')!
  checkRequest(owner, route)
  for (const p of profiles.filter((p) => p !== owner)) assert.throws(() => checkRequest(p, route))
  assert.throws(() => checkRequest({ ...owner, entries: ['agent'] }, route))
})
test('semantic export binds the live database, table, column, term and formula', () => {
  const model = semanticModel(snap)
  const db = model.data_layer.databases[0]
  const check = () => checkModel(snap, JSON.stringify(model), db.id)
  assert.equal(check().columns, 10)
  assert.throws(() => checkModel(snap, JSON.stringify(model), 'other'))
  const attr = model.semantic_layer.terms[0].columns_attributes[0],
    key = attr.column_id
  attr.column_id = 'orphan'
  assert.throws(check)
  attr.column_id = key
  model.semantic_layer.sql_attributes.manual[0].sql = 'SELECT 0'
  assert.throws(check)
})
test('graph reconciliation matches each independent row, relationship and graph-side calculation', () => {
  const rows = exercises(snap)
    .filter((r) => r.entry === 'native')
    .map((r) => ({
      cells: [...Object.values(r), r.contribution_fen],
      edges: [
        {
          fact: {
            link: 'of_scenario',
            subject: { type: 'Review', id: r.exercise },
            object: { type: 'Scenario', id: r.scenario },
          },
        },
      ],
    }))
  const check = () => reconcile(snap, 'native', { kind: 'query', result: { kind: 'rows', total: 4, rows } })
  assert.equal(check().length, 4)
  rows[0].cells[10] = 1
  assert.throws(check)
  rows[0].cells[10] = 24500
  rows[0].edges[0].fact.link = 'other'
  assert.throws(check)
  rows[0] = rows[1]
  assert.throws(check)
})
test('Foundry errors inside a successful HTTP response never count as graph reads', async () => {
  const h = {
    graph: async () => ({ resultJson: '{"results":[{"error":{"code":"invalid"}}]}' }),
  } as unknown as Foundry
  await assert.rejects(() => read(h, 'load', [{}]))
  await assert.rejects(() => read(h, '../other', [{}]))
})
test('a revision simulation cannot shadow a generated draft or trigger a duplicate generation', async () => {
  let created = 0,
    goal = ''
  const h = {
    ready: async () => true,
    graph: async (path: string, body: { goal: string }) => {
      const g = { id: 'draft', goal, status: 'ONTOLOGY_GENERATION_STATUS_RUNNING', documentSetIds: ['set'] }
      if (path === ':generate') {
        created++
        goal = body.goal
        return { generation: g }
      }
      if (path === '/generations')
        return { generations: goal ? [{ ...g, id: 'dry', revision: { dryRun: true } }, g] : [] }
      assert.equal(path, '/generations/draft')
      return { generation: g }
    },
  } as unknown as Foundry
  const files = { set: 'set', docs: ['data', 'guide'] }
  await generate(h, files, snap)
  assert.equal((await lifecycle(h, files, snap)).generation, 'draft')
  await generate(h, files, snap)
  assert.equal(created, 1)
})

test('the first confirmed load selects its draft once, later loads remain staged', async () => {
  const files = { set: 'set', docs: ['csv', 'guide'] }
  const generation = {
    id: 'generation',
    goal: objective + ' ' + snap.tag,
    status: 'ONTOLOGY_GENERATION_STATUS_SUCCEEDED',
    resultVersionId: 'v2',
    documentSetIds: [files.set],
  }
  for (const fresh of [true, false]) {
    const writes: string[] = []
    const h = {
      graph: async (path: string, data?: { staged: boolean }) => {
        if (path === '/generations') return { generations: [generation] }
        if (path === '/generations/generation') return { generation }
        if (path === '/loads' && !data) return { loads: [] }
        if (path === '')
          return { ontology: fresh ? {} : { currentVersionId: 'v1', currentLoad: { id: 'old' } } }
        writes.push(path)
        if (path === '/loads') {
          assert.equal(data?.staged, !fresh)
          return { load: { id: 'sandbox' } }
        }
        return {}
      },
    } as unknown as Foundry
    await assert.rejects(() => stage(h, files, snap, 'stale'))
    assert.equal(writes.length, 0)
    assert.equal(await stage(h, files, snap, 'v2'), 'sandbox')
    assert.deepEqual(writes, fresh ? [':set-current', '/loads'] : ['/loads'])
  }
})
test('a failed MCP read cannot fall back to the workspace API', async () => {
  let fallback = false
  const h = {
    graph: async () => {
      fallback = true
    },
    mcp: async () => ({ results: [{ error: { code: 'denied' } }] }),
  } as unknown as Foundry
  await assert.rejects(() => read(h, 'load', [{}], undefined, true))
  assert.equal(fallback, false)
})

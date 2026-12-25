import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projection } from '../integrations/engines/snapshot.ts'
import { checkModel, semanticModel } from '../integrations/engines/nvidia.ts'
import { exercises } from '../integrations/engines/feed.ts'
import { reconcile } from '../integrations/engines/verify.ts'
import {
  answerGeneration,
  cancelGeneration,
  cancelLoad,
  compareVersions,
  draftGoal,
  generate,
  generateSources,
  lifecycle,
  nameConflicts,
  objective,
  read,
  researchCompany,
  reviseVersion,
  ruleBreaks,
  setLoadCurrent,
  settleName,
  stage,
  startEnrichment,
  stopEnrichment,
} from '../integrations/engines/lifecycle.ts'
import { carryLoop } from '../src/engines.ts'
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

const posts = (calls: { data?: unknown }[]) => calls.filter((call) => call.data !== undefined)

test('the default generate body stays one document set with connectors off', async () => {
  let body: unknown
  const h = {
    ready: async () => true,
    graph: async (path: string, data?: unknown) => {
      if (path === ':generate') {
        body = data
        return { generation: { id: 'draft' } }
      }
      if (path === '/generations') return { generations: [] }
      return {}
    },
  } as unknown as Foundry
  await generate(h, { set: 'set', docs: ['data', 'guide'] }, snap)
  assert.deepEqual(body, {
    goal: objective + ' ' + snap.tag,
    documentSetIds: ['set'],
    noConnectors: true,
    loadWhenReady: false,
  })
})

test('explicit document sets post noConnectors and a second call does not post', async () => {
  let created = ''
  const calls: { path: string; data?: unknown }[] = []
  const view = () => ({
    id: created,
    status: 'ONTOLOGY_GENERATION_STATUS_RUNNING',
    goal: 'two sets',
    documentSetIds: ['a', 'b'],
    connectorIds: [],
  })
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      if (path === '/generations') return { generations: created ? [view()] : [] }
      if (path === ':generate') {
        created = 'gen'
        return { generation: { id: created } }
      }
      return { generation: view() }
    },
  } as unknown as Foundry
  const body = { kind: 'documents' as const, goal: 'two sets', documentSetIds: ['a', 'b'] }
  assert.equal(await generateSources(h, body), 'gen')
  assert.equal(await generateSources(h, body), 'gen')
  const sent = posts(calls)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].data, {
    goal: 'two sets',
    documentSetIds: ['a', 'b'],
    noConnectors: true,
    loadWhenReady: false,
  })
})

test('explicit connectors post connector ids and one document set is refused', async () => {
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      if (path === '/generations') return { generations: [] }
      if (path === ':generate') return { generation: { id: 'gen' } }
      return {
        generation: {
          id: 'gen',
          status: 'ONTOLOGY_GENERATION_STATUS_QUEUED',
          goal: 'linked',
          documentSetIds: ['a'],
          connectorIds: ['c1'],
        },
      }
    },
  } as unknown as Foundry
  await assert.rejects(() => generateSources(h, { kind: 'documents', goal: 'drill', documentSetIds: ['only'] }))
  assert.equal(calls.length, 0)
  assert.equal(
    await generateSources(h, { kind: 'connectors', goal: 'linked', connectorIds: ['c1'], documentSetIds: ['a'] }),
    'gen',
  )
  const sent = posts(calls)[0].data as { connectorIds: string[]; noConnectors?: boolean; loadWhenReady: boolean }
  assert.deepEqual(sent.connectorIds, ['c1'])
  assert.equal(sent.noConnectors, undefined)
  assert.equal(sent.loadWhenReady, false)
})

test('a different live generation refuses explicit generate without posting', async () => {
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      assert.equal(path, '/generations')
      return {
        generations: [
          {
            id: 'other',
            status: 'ONTOLOGY_GENERATION_STATUS_RUNNING',
            goal: 'else',
            documentSetIds: ['a'],
            connectorIds: [],
          },
        ],
      }
    },
  } as unknown as Foundry
  await assert.rejects(() =>
    generateSources(h, { kind: 'documents', goal: 'mine', documentSetIds: ['a', 'b'] }),
  )
  assert.equal(posts(calls).length, 0)
})

test('an answer posts the round and a repeated answer does not post', async () => {
  let landed = false
  const calls: { path: string; data?: unknown }[] = []
  const generation = () => ({
    id: 'g',
    status: 'ONTOLOGY_GENERATION_STATUS_NEEDS_INPUT',
    questionRound: 2,
    questions: [
      {
        id: 'q1',
        text: 'which',
        ...(landed ? { answer: { questionId: 'q1', text: 'native' } } : {}),
      },
    ],
  })
  const h = {
    graph: async (path: string, data?: { round?: number; useDefaults?: boolean }) => {
      calls.push({ path, data })
      if (path.endsWith(':answer')) {
        assert.deepEqual(data, { round: 2, answers: [{ questionId: 'q1', text: 'native' }] })
        landed = true
        return { generation: generation() }
      }
      return { generation: generation() }
    },
  } as unknown as Foundry
  const reply = [{ questionId: 'q1', text: 'native' }]
  await answerGeneration(h, 'g', 2, reply)
  await answerGeneration(h, 'g', 2, reply)
  assert.equal(calls.filter((call) => call.path.endsWith(':answer')).length, 1)
})

test('cancel generation posts once and an already cancelled generation does not post', async () => {
  let cancelled = false
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      if (path.endsWith(':cancel')) {
        assert.deepEqual(data, {})
        cancelled = true
        return {}
      }
      return {
        generation: {
          id: 'g',
          status: cancelled ? 'ONTOLOGY_GENERATION_STATUS_CANCELLED' : 'ONTOLOGY_GENERATION_STATUS_RUNNING',
        },
      }
    },
  } as unknown as Foundry
  await cancelGeneration(h, 'g')
  await cancelGeneration(h, 'g')
  assert.equal(calls.filter((call) => call.path.endsWith(':cancel')).length, 1)
})

test('revise posts operator edits only and a live revision of that parent does not post', async () => {
  const edits = [{ put: { itemId: 'Review', toml: 'name = "Review"\n' } }]
  let posted = false
  const calls: { path: string; data?: unknown }[] = []
  const revision = {
    id: 'rev',
    status: 'ONTOLOGY_GENERATION_STATUS_RUNNING',
    revision: { parentVersionId: 'v1' },
  }
  const h = {
    graph: async (path: string, data?: { edits?: unknown; dryRun?: boolean }) => {
      calls.push({ path, data })
      if (path === '/generations') return { generations: posted ? [revision] : [] }
      if (path.endsWith(':revise')) {
        assert.deepEqual(Object.keys(data ?? {}), ['edits'])
        assert.deepEqual(data?.edits, edits)
        assert.equal(data?.dryRun, undefined)
        posted = true
        return { generation: { id: 'rev' } }
      }
      return { generation: revision }
    },
  } as unknown as Foundry
  await reviseVersion(h, 'v1', edits)
  await reviseVersion(h, 'v1', edits)
  assert.equal(calls.filter((call) => call.path.endsWith(':revise')).length, 1)
})

test('version compare gets both versions and posts nothing', async () => {
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      const name = path.endsWith('/v1') ? 'Review' : 'Scene'
      const extra = path.endsWith('/v1') ? { name: 'Note', n: 1 } : { name: 'Review', n: 2 }
      return { version: { id: path.split('/').at(-1), definition: { types: [{ name, n: 1 }, extra] } } }
    },
  } as unknown as Foundry
  assert.deepEqual(await compareVersions(h, 'v1', 'v2'), {
    left: 'v1',
    right: 'v2',
    added: ['Scene'],
    removed: ['Note'],
    changed: ['Review'],
  })
  assert.equal(posts(calls).length, 0)
})

test('rule break read posts a violations query and parses that read', async () => {
  const calls: { path: string; data?: { readsJson?: string } }[] = []
  const h = {
    graph: async (path: string, data?: { readsJson?: string }) => {
      calls.push({ path, data })
      return { resultJson: JSON.stringify({ results: [{ ok: { records: [{ rule: 'cap' }] } }] }) }
    },
    mcp: async () => {
      throw new Error('mcp')
    },
  } as unknown as Foundry
  assert.deepEqual(await ruleBreaks(h, 'load'), [{ rule: 'cap' }])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/loads/load:read')
  assert.deepEqual(JSON.parse(calls[0].data?.readsJson ?? '[]'), [{ violations: { limit: 20 } }])
})

test('people enrichment skips a matching read and otherwise patches then reads back', async () => {
  let cap = '0'
  const calls: { method?: string; data?: unknown }[] = []
  const h = {
    call: async (_path: string, data?: { monthlyCreditCap?: string }, method?: string) => {
      calls.push({ method, data })
      if (method === 'PATCH') {
        cap = data?.monthlyCreditCap ?? cap
        return {}
      }
      return { enrichment: { enabled: cap === '10', monthlyCreditCap: cap } }
    },
  } as unknown as Foundry
  await startEnrichment(h, { monthlyCreditCap: '10', noticeVersion: 'notice-1' })
  await startEnrichment(h, { monthlyCreditCap: '10', noticeVersion: 'notice-1' })
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, 1)
  assert.deepEqual(calls.find((call) => call.method === 'PATCH')?.data, {
    enabled: true,
    monthlyCreditCap: '10',
    noticeVersion: 'notice-1',
  })
})

test('stop load enrichment posts once and an already stopped load does not post', async () => {
  let stopped = false
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      if (path.endsWith(':stop-enrichment')) {
        assert.deepEqual(data, {})
        stopped = true
        return {}
      }
      return { load: { id: 'load', status: 'ready', enrichment: { status: stopped ? 'cancelled' : 'running' } } }
    },
  } as unknown as Foundry
  await stopEnrichment(h, 'load')
  await stopEnrichment(h, 'load')
  assert.equal(calls.filter((call) => call.path.endsWith(':stop-enrichment')).length, 1)
})

test('company research keeps its id and draft-goal does not call generate', async () => {
  let researched = false
  const calls: string[] = []
  const h = {
    call: async (path: string, data?: { domain?: string }) => {
      calls.push(path)
      if (path === '/company-research') {
        assert.equal(data?.domain, 'globex.com')
        researched = true
        return { research: { id: 'r1', domain: 'globex.com' } }
      }
      assert.equal(path, '/company-research/r1:draft-goal')
      return { goal: 'sell parts', name: 'Globex' }
    },
    graph: async (path: string) => {
      calls.push(path)
      assert.equal(path, '/generations')
      return { generations: [{ id: 'kept' }] }
    },
  } as unknown as Foundry
  assert.deepEqual(await researchCompany(h, 'globex.com'), { id: 'r1', domain: 'globex.com' })
  assert.deepEqual(await researchCompany(h, 'globex.com', { id: 'r1', domain: 'globex.com' }), {
    id: 'r1',
    domain: 'globex.com',
  })
  assert.equal(calls.filter((path) => path === '/company-research').length, 1)
  assert.deepEqual(await draftGoal(h, 'r1', { answers: [{ questionId: 'q1', answer: 'yes' }], data: 'csv' }), {
    goal: 'sell parts',
    name: 'Globex',
  })
  assert.equal(calls.includes(':generate'), false)
  assert.equal(researched, true)
  assert.deepEqual(await draftGoal(h, 'r1', { answers: [], data: '' }, { goal: 'sell parts', name: 'Globex' }), {
    goal: 'sell parts',
    name: 'Globex',
  })
  assert.equal(calls.filter((path) => path.endsWith(':draft-goal')).length, 1)
})

test('draft goal refuses when a new generation id appears', async () => {
  let drafted = false
  const h = {
    call: async () => {
      drafted = true
      return { goal: 'sell parts', name: 'Globex' }
    },
    graph: async () => ({ generations: [{ id: drafted ? 'new' : 'kept' }] }),
  } as unknown as Foundry
  await assert.rejects(() => draftGoal(h, 'r1', { answers: [{ questionId: 'q1', answer: 'yes' }], data: 'csv' }))
})

test('settling a name posts resolve and a stored decision does not post again', async () => {
  let saved = false
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      if (path === '/review-decisions') return { decisions: saved ? [{ id: 'd1', kind: 'resolve' }] : [] }
      assert.equal(path, '/reviews/rev1:settle')
      assert.deepEqual(data, { decision: { resolve: { entityKey: 'person-1' } } })
      saved = true
      return { decision: { id: 'd1' } }
    },
  } as unknown as Foundry
  assert.equal(await settleName(h, 'rev1', { entityKey: 'person-1' }), 'd1')
  assert.equal(await settleName(h, 'rev1', { entityKey: 'person-1' }, 'd1'), 'd1')
  assert.equal(calls.filter((call) => call.path.endsWith(':settle')).length, 1)
})

test('name cards are read without posting', async () => {
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      return {
        cards: [
          { docId: 'doc', name: { reviewKey: 'rev1', type: 'Person', normName: 'ada' } },
          { docId: 'other' },
        ],
      }
    },
  } as unknown as Foundry
  assert.deepEqual(await nameConflicts(h), [{ reviewId: 'rev1', docId: 'doc', type: 'Person', normName: 'ada' }])
  assert.equal(posts(calls).length, 0)
})

test('cancel load does not cancel the current load and an already deleting load does not post', async () => {
  const current = {
    graph: async (path: string) => {
      assert.equal(path, '/loads/live')
      return { load: { id: 'live', status: 'ready', current: true } }
    },
  } as unknown as Foundry
  await assert.rejects(() => cancelLoad(current, 'live'), /当前装载/)
  let deleting = false
  const calls: { path: string; data?: unknown }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path, data })
      if (path.endsWith(':cancel')) {
        assert.deepEqual(data, {})
        deleting = true
        return {}
      }
      return { load: { id: 'old', status: deleting ? 'deleting' : 'ready', current: false } }
    },
  } as unknown as Foundry
  await cancelLoad(h, 'old')
  await cancelLoad(h, 'old')
  assert.equal(calls.filter((call) => call.path.endsWith(':cancel')).length, 1)
})

test('set current posts once for a ready load and an already current load does not post', async () => {
  let current = false
  const calls: { path: string }[] = []
  const h = {
    graph: async (path: string, data?: unknown) => {
      calls.push({ path })
      if (path.endsWith(':set-current')) {
        assert.deepEqual(data, {})
        current = true
        return {}
      }
      assert.equal(path, '/loads/load')
      return { load: { id: 'load', status: 'ready', current } }
    },
  } as unknown as Foundry
  await setLoadCurrent(h, 'load')
  await setLoadCurrent(h, 'load')
  assert.equal(calls.filter((call) => call.path.endsWith(':set-current')).length, 1)
  assert.equal(calls.every((call) => call.path.startsWith('/loads/')), true)
  const writing = {
    graph: async () => ({ load: { id: 'load', status: 'writing', current: false } }),
  } as unknown as Foundry
  await assert.rejects(() => setLoadCurrent(writing, 'load'))
})

test('sync keeps the modeling loop on the foundry receipt', () => {
  const next = carryLoop(
    { set: 'new', docs: ['a'], connector: 'c', sync: 's' },
    { loop: { research: { id: 'r', domain: 'globex.com' }, generationId: 'g' } },
  )
  assert.equal(next.loop?.research?.id, 'r')
  assert.equal(next.set, 'new')
  assert.equal(carryLoop({ set: 'new', docs: ['a'] }).loop, undefined)
})

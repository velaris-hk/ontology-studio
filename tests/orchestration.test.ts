import { summarize } from '../src/orchestration-outcome.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  planModel,
  project,
  reconcileSemantic,
  csv,
  projectionFields,
  type Report,
} from '../integrations/engines/plan.ts'
import { advanceGraph, verifyGraph } from '../integrations/engines/plan-graph.ts'
import { digest } from '../integrations/engines/snapshot.ts'
import type { Foundry } from '../integrations/engines/foundry.ts'
import { initialDispatch, interrupted, simulated, validateReceipt } from '../src/orchestration.ts'
import { resultSchema, type Intent } from '../src/config-language.ts'
import { modelInput, type Discovery } from '../src/implementation.ts'
import { checkRequest } from '../src/permissions.ts'
import { templates } from '../examples/access.ts'
import { demoDirectory } from '../examples/organization.ts'

const key = '7'.repeat(64)
const value = resultSchema.parse({
  title: '演练',
  summary: '调整成本分摊',
  routes: [
    {
      node: 'R12',
      reviewer: 'ops',
      entries: ['agent', 'native'],
      source: 'feishu',
      targets: ['R12'],
      thresholdFen: 1200,
    },
  ],
}) as Intent
const report = {
  passed: 2,
  total: 2,
  routes: [{ node: 'R12', entries: ['agent', 'native'], kind: 'feishu' }],
} as Report
const discovery = {
  clauses: [],
  tables: [
    {
      name: 'history',
      columns: [{ name: '变动费用', key: 'Allocation.variable', type: 'money' }],
      samples: [{ values: ['private-row'] }],
    },
  ],
  feeds: [],
  files: [{ name: 'private-name' }],
} as unknown as Discovery
const p = project(key, value, report, discovery)
const makeBody = () => ({
  value: structuredClone(value),
  base: { rules: 11 },
  discovery,
  turns: [],
  receipts: [],
  report,
  dispatch: initialDispatch(),
})
test('authorization is checked at every advance, including retries', () => {
  const profiles = templates(demoDirectory())
  const path = '/api/center/orchestrate'
  const owner = profiles.find((t) => t.key === 'owner')!
  checkRequest(owner, path)
  for (const profile of profiles.filter((t) => t !== owner)) assert.throws(() => checkRequest(profile, path))
  assert.throws(() => checkRequest({ ...owner, entries: ['agent'] }, path))
})
test('only changes with semantic work route to the modeling engines', () => {
  const b = makeBody()
  simulated('one', 'proposal', b)
  assert.equal(b.dispatch.phase, 'semantic')
  assert.throws(() => validateReceipt('one', 'proposal', b))
  interrupted(b.dispatch, new Error('private-token'))
  assert.doesNotMatch(b.dispatch.error!, /private-token/)
  const local = makeBody()
  local.value.routes = []
  local.value.access = ['空闲30分钟后退出']
  simulated('one', 'proposal', local)
  assert.equal(local.dispatch.phase, 'done')
  assert.equal(validateReceipt('one', 'proposal', local).rows.length, 0)
  assert.throws(() => validateReceipt('two', 'proposal', local))
  assert.throws(() => validateReceipt('one', 'other', local))
  local.value.access.push('other')
  assert.throws(() => validateReceipt('one', 'proposal', local))
})
test('projections retain typed bindings without history, names or free text', () => {
  assert.equal(p.rows.length, 3)
  const text = csv(p, projectionFields)
  assert.match(text, /agent,R12,ops_feishu_1200_R12/)
  assert.match(text, /native,R12,ops_feishu_1200_R12/)
  assert.match(text, /schema,Allocation,field_variable_money/)
  assert.doesNotMatch(
    JSON.stringify([p, planModel(p), modelInput(discovery)]),
    /private-row|private-name|调整成本分摊/,
  )
  assert.throws(() => csv(p, ['entry']))
  assert.throws(() => project(key, value, { ...report, routes: [] }))
  assert.throws(() => project(key, value, { ...report, routes: [{ ...report.routes[0], kind: 'url,other' }] }))
})
test('new fields and relations are routed even without a workbook', () => {
  const intent = {
    ...value,
    routes: [],
    types: [
      {
        key: 'Carrier',
        label: '物流方',
        fields: [{ key: 'days', label: '时长', type: 'integer' as const, required: false }],
      },
    ],
    links: [{ key: 'ships', label: '承运', from: 'Carrier', to: 'Parcel' }],
  }
  const x = project(key, intent, report)
  assert.deepEqual(
    x.rows.map((r) => r.policy),
    ['field_days_integer', 'link_ships_to_Parcel'],
  )
  assert.equal(x.objects.Carrier[0].type, 'INTEGER')
})
test('semantic export must match the selected database, type, unit and attribute', () => {
  const m = planModel(p),
    id = m.data_layer.databases[0].id
  const check = () => reconcileSemantic(p, m, id)
  assert.equal(check().columns, 5)
  assert.throws(() => reconcileSemantic(p, m, 'foreign'))
  const col = m.data_layer.databases[0].schemas[0].tables[1].columns[0]
  col.type = 'TEXT'
  assert.throws(check)
  col.type = 'INTEGER'
  col.description = 'yuan'
  assert.throws(check)
  col.description = p.objects.Allocation[0].description
  m.semantic_layer.terms[1].columns_attributes[0].column_id = 'other'
  assert.throws(check)
})
test('a retry adopts the previous graph task and never reads from a different document', async () => {
  let starts = 0,
    goal = '',
    wrong = false,
    mcp = 0
  const ref = { ontology: 'shadow', set: 'docs', document: 'doc' }
  const read = (queries: any[]) => ({
    results: queries.map((q) => {
      if (q.violations) return { ok: { records: [] } }
      if (q.evidence)
        return { ok: { items: [{ source: wrong ? 'foreign' : 'doc', row_key: q.evidence.fact.subject.id }] } }
      if (q.query.return.count) return { ok: { result: { count: q.query.start.type === 'Binding' ? 3 : 2 } } }
      const r = p.rows.find((r) => r.entry === q.query.start.where[0].value)!
      return {
        ok: {
          result: {
            total: 1,
            rows: [
              {
                cells: Object.values(r),
                edges: [
                  {
                    fact: {
                      link: 'of_subject',
                      subject: { type: 'Binding', id: r.binding_key },
                      object: { type: 'Subject', id: r.subject_key },
                    },
                  },
                ],
              },
            ],
          },
        },
      }
    }),
  })
  const target = {
    ontologyId: 'shadow',
    graph: async (path: string, data: any) => {
      const generation = {
        id: 'g',
        status: 'ONTOLOGY_GENERATION_STATUS_SUCCEEDED',
        goal,
        documentSetIds: ['docs'],
        resultVersionId: 'version',
      }
      if (path === '/generations') return { generations: goal ? [generation] : [] }
      if (path === ':generate') {
        starts++
        goal = data.goal
        return { generation }
      }
      if (path === '/generations/g') return { generation }
      if (path === '/loads')
        return { loads: [{ id: 'load', versionId: 'version', status: 'ready', current: true }] }
      assert.equal(path, '/loads/load:read')
      return { resultJson: JSON.stringify(read(JSON.parse(data.readsJson))) }
    },
    mcp: async (_: string, queries: any[]) => {
      mcp++
      return read(queries)
    },
  }
  const h = {
    sandbox: async () => target,
    call: async () => ({
      document: {
        id: 'doc',
        setId: 'docs',
        sha256: digest(csv(p, projectionFields)),
        read: { state: 'FOUNDRY_FILE_READ_STATE_READY', rows: '3' },
      },
    }),
  } as unknown as Foundry
  const first = await advanceGraph(h, p, ref)
  assert.deepEqual(await advanceGraph(h, p, ref), first)
  assert.equal(starts, 1)
  let answerCalls = 0
  let status = 'NEEDS_INPUT'
  let accepted = ''
  const prompt = { id: 'q1', text: 'Use the shipment ID?', options: [{ label: 'Shipment' }] }
  const questionHost = {
    sandbox: async () => ({
      graph: async (path: string, data?: unknown) => {
        if (path.endsWith(':answer')) {
          answerCalls++
          assert.deepEqual(data, { round: 1, answers: [{ questionId: 'q1', text: 'Shipment' }] })
          status = 'RUNNING'
          accepted = 'Shipment'
        }
        return {
          generation: {
            id: 'g',
            documentSetIds: ['docs'],
            status,
            goal,
            questionRound: 1,
            questions: [
              {
                ...prompt,
                ...(accepted ? { answer: { questionId: 'q1', text: accepted } } : {}),
              },
            ],
          },
        }
      },
    }),
  } as unknown as Foundry
  const waiting = await advanceGraph(questionHost, p, first)
  assert.equal(answerCalls, 0)
  assert.deepEqual(waiting.pending?.ids, ['q1'])
  const reply = { round: 1, answers: ['Shipment'] }
  await assert.rejects(advanceGraph(questionHost, p, waiting, { ...reply, round: 2 }), /问题已改变/)
  const answered = await advanceGraph(questionHost, p, waiting, reply)
  assert.equal(answered.pending, undefined)
  assert.deepEqual(answered.resolved, [reply])
  const recovered = await advanceGraph(questionHost, p, waiting, reply)
  assert.deepEqual(recovered.resolved, [reply])
  assert.equal(answerCalls, 1)
  accepted = 'Automatically chosen by provider'
  await assert.rejects(advanceGraph(questionHost, p, waiting, reply), /答复不符/)
  const ready = await advanceGraph(h, p, first)
  assert.equal((await verifyGraph(h, p, ready)).links, 3)
  assert.equal(mcp, 2)
  wrong = true
  await assert.rejects(verifyGraph(h, p, ready), /追溯/)
  await assert.rejects(verifyGraph(h, p, { ...ready, load: 'other' }), /版本/)
})
test('outcome excludes revoked, out-of-scope and older receipts, and checks both balances and paired results', () => {
  const host = { companyId: 'co', version: 'workflow' }
  const record = {
    source_mode: 'synthetic',
    entry: 'native',
    company: host.companyId,
    version: host.version,
    scenario: 'S1',
    state: 'accepted',
    case_id: 'one',
    created_at: new Date(2),
    invalid: false,
    resumable: false,
    rule_rev: 12,
    calls: [{ model_rev: 1, rule_rev: 12 }],
    supplements: [{ state: 'approved', node: 'R12' }],
    recalculations: [{}],
    summary: { gross: 300, variable: 50, contribution: 250, refund: 100, unallocated: 1 },
  }
  const agent = { ...record, entry: 'agent', case_id: 'two' }
  const stale = [
    { invalid: true },
    { source_mode: 'production' },
    { company: 'foreign' },
    { created_at: new Date(0) },
    { version: 'old' },
    { state: 'waiting' },
    { calls: [{ model_rev: 2, rule_rev: 12 }] },
    { rule_rev: 11 },
  ].map((v) => ({ ...record, ...v, scenario: 'bad' }))
  const check = (a: unknown) =>
    summarize(
      [...stale, record, a, { ...record, summary: { ...record.summary, contribution: 1 } }],
      { ...report, modelRev: 1, ruleRev: 12 },
      host,
      new Date(1),
    )
  assert.deepEqual(check(agent), {
    native: 1,
    agent: 1,
    pairs: 1,
    differences: 0,
    unbalanced: 0,
    calls: 2,
    recalculations: 2,
  })
  const wrong = check({ ...agent, summary: { ...agent.summary, contribution: 99 } })
  assert.equal(wrong.differences, 1)
  assert.equal(wrong.unbalanced, 1)
})

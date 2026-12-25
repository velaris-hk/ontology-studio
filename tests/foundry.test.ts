import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { founder, routeFounder, type FounderView } from '../src/founder.ts'
import { compareEntries } from '../integrations/engines/contribution.ts'
import { randomUUID } from 'node:crypto'
import { writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy } from '../examples/access.ts'
import type { Access } from '../src/access.ts'
import { pool, migrate } from '../src/db.ts'
import { workbench, type Workbench } from '../src/foundry-workbench.ts'
import { runtimeGraph } from '../src/foundry-runtime.ts'
import { allowedTargets, type Target } from '../src/foundry-targets.ts'
import type { Foundry } from '../integrations/engines/foundry.ts'
import { generationInput, selectSources } from '../integrations/engines/workbench.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool()
const file = join(tmpdir(), 'wb-' + randomUUID() + '.json')
const directory = demoDirectory(),
  user = directory.members[0],
  policy = firstPolicy(directory, user, true)
const grant = (space: string): Target => ({
  space,
  key: space,
  name: 'Inventory',
  issuer: 'demo',
  origin: 'http://localhost:39894',
  credential: 'private',
  founder: true,
  workspace: 'remote-' + space,
  ontology: 'stock',
})
const spaces = Array.from({ length: 7 }, () => randomUUID())
process.env.STUDIO_FOUNDRY_TARGETS = file
before(async () => {
  await migrate(db)
  for (const s of spaces) await db`insert into spaces(id,title) values(${s},'Empty tenant')`
  await writeFile(file, JSON.stringify(spaces.map(grant)), { mode: 0o600, flag: 'wx' })
})
after(async () => {
  await db.end()
  await unlink(file)
})

function mock(space: string, initial = true) {
  let current = initial ? 'old' : '',
    version = initial ? 'v1' : '',
    writing = false,
    live = false,
    posted = 0,
    loads = 0
  let loadKey = '',
    reads = 0,
    mcp = 0,
    tables = ['inventory'],
    fail = '',
    promotions = 0
  let settled = false
  let g: Record<string, unknown> | undefined
  const graph = async (path: string, data?: any) => {
    if (!path)
      return {
        ontology: {
          id: 'stock',
          currentVersionId: version || null,
          currentLoad: current ? { id: current } : null,
        },
      }
    if (path.startsWith('/generations?')) return { generations: g ? [g] : [] }
    if (path === ':generate') {
      posted++
      assert.deepEqual(data, {
        goal: 'stock model',
        connectorIds: ['source'],
        documentSetIds: [],
        loadWhenReady: false,
      })
      g = {
        id: 'g1',
        workspaceId: 'remote-' + space,
        ontologyId: 'stock',
        status: 'SUCCEEDED',
        goal: data.goal,
        documentSetIds: [],
        tables: [{ connectorId: 'source', table: 'inventory' }],
        loadWhenReady: false,
        resultVersionId: 'v2',
      }
      if (fail === 'generate') throw Error('response lost')
      return { generation: g }
    }
    if (path === '/generations/g1') return { generation: g }
    if (path === '/versions/v2')
      return {
        version: {
          id: 'v2',
          generationId: 'g1',
          workspaceId: 'remote-' + space,
          ontologyId: 'stock',
          definition: { ontology_toml: '[types.Stock]\n' },
        },
      }
    if (path === ':set-current') {
      assert.equal(data.expectedCurrentVersionId, '')
      version = 'v2'
      return {}
    }
    if (path === '/loads') {
      if (!data) return { loads: writing ? [{ id: 'l2', status: 'ready' }] : [] }
      assert.equal(data.staged, initial)
      if (loadKey) assert.equal(data.clientToken, loadKey)
      else {
        loads++
        loadKey = data.clientToken
      }
      writing = true
      if (!initial) {
        current = 'l2'
        live = true
      }
      if (fail === 'stage') throw Error('response lost')
      return { load: { id: 'l2' } }
    }
    if (path === '/loads/l2')
      return {
        load: {
          id: 'l2',
          versionId: 'v2',
          origin: live ? 'user' : 'staged',
          status: 'ready',
          current: live,
          sources: [{ connectorId: 'source', table: 'inventory', syncId: fail === 'batch' ? 'later' : 'sync' }],
        },
      }
    if (path === '/loads/l2:set-current') {
      current = 'l2'
      live = true
      promotions++
      version = 'v2'
      if (fail === 'publish') throw Error('response lost')
      return {}
    }
    if (path === '/loads/l2:read') {
      reads++
      return {
        resultJson: JSON.stringify({
          results: JSON.parse(data.readsJson).map((q: any) => ({
            ok: q.query ? { result: { count: 3 } } : { records: fail === 'rules' ? [{}] : [] },
          })),
        }),
      }
    }
    if (path.startsWith('/review-cards?loadId='))
      return {
        loadId: path.split('=')[1].split('&')[0],
        cards:
          fail === 'names' && !settled
            ? [{ docId: 'doc', name: { reviewKey: 'name-key', type: 'Person', normName: 'fixture' } }]
            : [],
        indexing: false,
      }
    if (path === '/reviews/name-key:settle') {
      assert.deepEqual(data, { decision: { resolve: { entityKey: 'customer' } } })
      settled = true
      return { decision: { id: 'dec' } }
    }
    if (path === '/review-decisions?ids=dec')
      return { decisions: settled ? [{ id: 'dec', kind: 'resolve', entityKey: 'customer' }] : [] }

    throw Error('Unexpected call ' + path)
  }
  const open = async (t: Target) => {
    assert.equal(t.space, space)
    return {
      workspaceId: t.workspace,
      ontologyId: t.ontology,
      graph,
      mcp: async () => {
        mcp++
        return { results: [{ ok: { records: [] } }] }
      },
      call: async (path: string) =>
        path === '/document-sets'
          ? { sets: [] }
          : {
              connectors: [
                {
                  id: 'source',
                  name: 'Stock',
                  kind: 'postgres',
                  tables: tables.map((name) => ({ name, syncId: 'sync' })),
                },
              ],
            },
    } as unknown as Foundry
  }
  function actor(profile = 'owner', who = profile): Access {
    const current = policy.profiles.find((p) => p.key === profile)!
    return {
      identity: { issuer: 'demo', mode: 'demo', user, directory },
      policy,
      spaces: [{ id: space, title: 'Inventory' }],
      actor: { id: who, role: current.role },
      session: { subject: who, issuer: 'demo', selected: new Map(), last: Date.now(), confirmed: true },
      view: { current, subject: who, version: 0, mode: 'demo', label: who, choices: [] },
    }
  }
  const status = () =>
    workbench(db, space, actor(), { seq: 0, command: { action: 'status' } }, open) as Promise<Workbench>
  const send = async (command: object, u = actor(), v?: Workbench) => {
    const b = v ?? (await status())
    return workbench(db, space, u, { seq: b.seq, revision: b.revision, command }, open)
  }
  const bind = () => send({ action: 'bind', target: space })
  const generate = () => send(start)
  return {
    open,
    actor,
    status,
    send,
    bind,
    generate,
    setFault: (f: string) => {
      fail = f
    },
    change: () => tables.push('other'),
    stats: () => ({ loads, posted, reads, mcp, promotions }),
  }
}
const start = { action: 'generate', goal: 'stock model', sets: [], connectors: ['source'] }
const review = { action: 'review', approve: true, note: 'verified' }

test('only distinct explicit sources, no unscoped connector fallback or shared workspace', () => {
  const catalog = { sets: ['a', 'b'].map((id) => ({ id, name: id, documents: 1 })), connectors: [] }
  assert.throws(() => selectSources(catalog, [], []))
  assert.throws(() => selectSources(catalog, ['a', 'a'], []))
  assert.throws(() => selectSources(catalog, ['unknown', 'b'], []))
  assert.deepEqual(generationInput('goal', selectSources(catalog, ['a', 'b'], [])), {
    goal: 'goal',
    loadWhenReady: false,
    noConnectors: true,
    documentSetIds: ['a', 'b'],
  })
  assert.throws(() => allowedTargets([grant('a'), { ...grant('b'), workspace: 'remote-a' }], 'a', 'demo'))
  assert.deepEqual(allowedTargets([grant('a')], 'a', 'other'), [])
  assert.throws(() => allowedTargets([{ ...grant('a'), origin: 'http://example.org' }], 'a', 'demo'))
})

test('independent bootstrap, verify again after release approval, immutable published graph for both entries', async () => {
  const s = spaces[0],
    w = mock(s, false)
  await w.bind()
  await w.generate()
  await assert.rejects(w.send({ action: 'stage' }), /独立审核/)
  await w.send({ action: 'submit' })
  await assert.rejects(w.send(review), /权限/)
  await assert.rejects(w.send(review, w.actor('reviewer', 'owner')), /其他审核员/)
  await w.send(review, w.actor('reviewer'))
  await w.send({ action: 'stage' })
  await assert.rejects(w.send({ action: 'publish' }), /独立审核/)
  await w.send({ action: 'submit' })
  await w.send(review, w.actor('reviewer'))
  await w.send({ action: 'publish' })
  const { published, release } = await w.status()
  assert.ok(published && published === release?.id)
  assert.equal(w.stats().promotions, 0)
  const [{ saved }] =
    await db`select count(*)::int saved from engine_receipts where space=${s} and report::text like '%stock model%'`
  assert.equal(saved, 0)
  await w.send({ action: 'reset' })
  const { reads } = w.stats()
  for (const entry of ['native', 'agent'] as const)
    assert.equal(await runtimeGraph(db, s, 'demo', entry, w.open), published)
  assert.equal(w.stats().mcp, 1)
  assert.equal(w.stats().reads, reads + 1)
  await assert.rejects(runtimeGraph(db, s, 'other', 'agent', w.open))
  w.setFault('rules')
  await assert.rejects(runtimeGraph(db, s, 'demo', 'native', w.open), /规则冲突/)
})

test('recover dropped generation, staged write and promotion acknowledgements without duplicates', async () => {
  const w = mock(spaces[1])
  await w.bind()
  w.setFault('generate')
  await assert.rejects(w.generate(), /lost/)
  await assert.rejects(w.generate(), /尚未确认/)
  await w.send({ action: 'recover' })
  assert.equal((await w.status()).state?.task.version, 'v2')
  w.setFault('stage')
  await assert.rejects(w.send({ action: 'stage' }), /lost/)
  w.setFault('')
  await w.send({ action: 'recover' })
  assert.equal((await w.status()).state?.load?.current, false)
  w.setFault('batch')
  await assert.rejects(w.send({ action: 'submit' }), /装载批次/)
  w.setFault('rules')
  await assert.rejects(w.send({ action: 'submit' }), /规则冲突/)
  w.setFault('')
  await w.send({ action: 'submit' })
  await w.send(review, w.actor('reviewer'))
  w.setFault('publish')
  await assert.rejects(w.send({ action: 'publish' }), /lost/)
  assert.equal((await w.status()).published, undefined)
  await w.send({ action: 'recover' })
  assert.ok((await w.status()).published)
  assert.deepEqual([w.stats().posted, w.stats().loads, w.stats().promotions], [1, 1, 1])
  await assert.rejects(w.send({ action: 'recover' }))
})
test('workspace, revision, permissions, changed tables and concurrent starts fail closed', async () => {
  const a = mock(spaces[2]),
    b = mock(spaces[3])
  await a.bind()
  await b.bind()
  await assert.rejects(a.send({ action: 'bind', target: spaces[3] }), /目标工作区/)
  await assert.rejects(a.send(start, a.actor(), await b.status()), /已更新/)
  await assert.rejects(a.send(start, a.actor('reviewer')), /权限/)
  await assert.rejects(a.send(start, b.actor()), /未授权/)
  await assert.rejects(a.send({ ...start, ontologyId: 'other' }))
  const pin = await a.status()
  const results = await Promise.allSettled([a.send(start, a.actor(), pin), a.send(start, a.actor(), pin)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(a.stats().posted, 1)
  assert.equal((await b.status()).draft, undefined)
  assert.ok(!JSON.stringify(await a.status()).includes('private'))
  await a.send({ action: 'stage' })
  await a.send({ action: 'submit' })
  a.change()
  await assert.rejects(a.send(review, a.actor('reviewer')), /来源文件/)
  await a.send({ ...review, approve: false }, a.actor('reviewer'))
  await assert.rejects(a.send({ action: 'publish' }))
})

test('current-load name resolutions are checked by decision ID, staged names stay read only', async () => {
  const w = mock(spaces[4])
  await w.bind()
  await w.generate()
  w.setFault('names')
  const settle = { action: 'settle', reviewKey: 'name-key', resolve: { entityKey: 'customer' } }
  await assert.rejects(w.send({ ...settle, reviewKey: 'other' }), /卡片/)
  await w.send(settle)
  assert.equal((await w.status()).decisions, 1)
  await w.send({ action: 'stage' })
  await assert.rejects(w.send(settle), /只读/)
  await w.send({ action: 'submit' })
  assert.equal((await w.status()).review?.kind, 'release')
})

test('a bootstrap response may be lost after the new graph became current', async () => {
  const w = mock(spaces[5], false)
  await w.bind()
  await w.generate()
  await w.send({ action: 'submit' })
  await w.send(review, w.actor('reviewer'))
  w.setFault('stage')
  await assert.rejects(w.send({ action: 'stage' }), /response lost/)
  w.setFault('')
  await w.send({ action: 'recover' })
  const result = await w.status()
  assert.equal(result.state?.load?.current, true)
  assert.equal(result.published, undefined)
  assert.equal(w.stats().loads, 1)
})

test('Founder routes in Chinese without giving the router publish authority', async () => {
  for (const [text, mode] of [
    ['根据这两份表建模', 'model'],
    ['查询已发布图谱，统计设备数量', 'graph'],
    ['分析经营贡献', 'graph'],
    ['修改巡检字段的显示名', 'settings'],
    ['确认发布图谱', 'clarify'],
    ['查看审核岗位', 'settings'],
  ]) {
    assert.equal((await routeFounder(text, false)).route, mode)
  }
  await assert.rejects(routeFounder('分析图谱，密码：此处是演练', false), /凭据/)
})

test('Founder keeps native threads per member and release, deduplicates, answers, stops and refuses foreign evidence', async () => {
  const s = spaces[6],
    w = mock(s)
  await w.bind()
  const owner = w.actor(),
    t = grant(s)
  const h = await w.open(t)
  const thread = { id: 'session-1', workspaceId: t.workspace }
  let sent = 0,
    stops = 0,
    foreign = false
  const turns: {
    id: string
    threadId: string
    status: string
    text?: string
    pageContext: object
    asked?: unknown
  }[] = []
  const open = async () => ({
    ...h,
    call: async (path: string, data?: any) => {
      if (path === '/agent/turns') {
        assert.equal(data.readOnly, true)
        assert.equal(data.clientToken.length, 64)
        assert.equal(data.pageContext.loadId, 'l2')
        assert.equal(data.pageContext.ontologyId, t.ontology)
        if (!sent) assert.match(data.text, /简体中文/)
        else assert.equal(data.threadId, thread.id)
        sent++
        if (sent === 2) assert.equal(data.answers.turnId, 'turn1')
        const turn = {
          id: 'turn' + sent,
          threadId: thread.id,
          text: data.text,
          status: sent === 3 ? 'running' : 'done',
          pageContext: data.pageContext,
          ...(sent === 1 ? { asked: { questions: [{ id: 'q1', text: '哪个库房？', blocking: true }] } } : {}),
        }
        turns.push(turn)
        return { thread, turn }
      }
      if (path === '/agent/threads/session-1') return { thread, turns }
      if (path === '/agent/turns/turn3:cancel') {
        stops++
        turns[2].status = 'cancelled'
        return {}
      }
      if (path.endsWith('/events?afterSeq=0')) {
        const data = [
          { type: 'tool_call', name: 'helix_foundry_ask', input: { secret: 'must-stay-remote' } },
          { type: 'text', step: 2, text: '共三件' },
          {
            type: 'tool_result',
            question: { load_id: foreign ? 'other' : 'l2' },
            output: { result: { answer: { blocks: [{ para: '三件库存' }] }, citations: [{}] } },
          },
        ]
        return {
          events: data.map((e, i) => ({ seq: i + 1, eventJson: JSON.stringify(e) })),
          lastSeq: data.length,
        }
      }
      throw Error('Unexpected ' + path)
    },
  })
  const ask = (q: object, u = owner) => founder(db, s, u, null, q, open) as Promise<FounderView>
  const state = { action: 'status' }
  const cursor = (await ask(state)).cursor
  await assert.rejects(ask({ ...state, threadId: 'other' }))
  await assert.rejects(ask(state, w.actor('reviewer')), /权限/)
  await assert.rejects(ask(state, { ...owner, identity: { ...owner.identity, issuer: 'another' } }))
  await assert.rejects(ask({ action: 'send', text: '查询图谱', token: randomUUID(), cursor }), /审核发布/)
  await w.generate()
  await w.send({ action: 'stage' })
  await w.send({ action: 'submit' })
  await w.send(review, w.actor('reviewer'))
  await w.send({ action: 'publish' })
  const pinned = await ask(state)
  assert.notEqual(pinned.cursor, cursor)
  const body = { action: 'send', text: '查询图谱中的库存品种', token: randomUUID(), cursor: pinned.cursor }
  await assert.rejects(ask({ ...body, cursor }), /刷新/)
  const [one, two] = await Promise.all([ask(body), ask(body)])
  assert.equal(one.cursor, two.cursor)
  assert.equal(sent, 1)
  assert.equal(one.messages[0].proofs[0].citations, 1)
  assert.ok(!JSON.stringify(one).includes('must-stay-remote'))
  assert.equal(one.messages[0].questions.length, 1)
  assert.equal((await ask(state, w.actor('owner', 'second'))).messages.length, 0)
  await assert.rejects(ask({ ...body, text: '查看其他图谱' }), /刷新/)
  const answer = {
    action: 'answer',
    cursor: one.cursor,
    token: randomUUID(),
    answers: [{ questionId: 'q1', text: '一号库房' }],
  }
  await assert.rejects(ask({ ...answer, answers: [{ questionId: 'wrong', text: '其他' }] }), /核对/)
  const done = await ask(answer)
  assert.equal(done.messages.length, 2)
  const running = await ask({ ...body, cursor: done.cursor, token: randomUUID() })
  await assert.rejects(ask({ action: 'new', cursor: running.cursor }), /等待/)
  const stopped = await ask({ action: 'stop', cursor: running.cursor })
  assert.equal(stopped.messages.at(-1)?.status, 'cancelled')
  assert.equal(stops, 1)
  foreign = true
  await assert.rejects(ask(state), /不同装载/)
  foreign = false
  const [receipt] = await db`select report from engine_receipts where space=${s} and engine='question'`
  assert.doesNotMatch(JSON.stringify(receipt), /库存品种|三件|一号库房|must-stay-remote/)
  const fresh = await ask({ action: 'new', cursor: stopped.cursor })
  assert.equal(fresh.messages.length, 0)
  assert.notEqual(fresh.cursor, stopped.cursor)
  await writeFile(
    file,
    JSON.stringify([
      ...spaces.map((space) => ({ ...grant(space), founder: space !== s })),
      { ...grant(s), key: 'alternate', workspace: 'alternate', ontology: 'alternate' },
    ]),
  )
  await assert.rejects(ask(state), /授权/)
  assert.ok((await w.status()).published)
})

test('the Haohu adapter joins by scenario, rejects unbalanced amounts, duplicates and missing pairs', () => {
  function rows(entry: string, delta = 0) {
    return {
      kind: 'query',
      result: {
        kind: 'rows',
        total: 3,
        rows: ['D1010-L1', 'D1011-L1', 'D1012-L1'].map((s) => ({
          edges: [{ fact: { link: 'of_scenario', subject: { type: 'Review' }, object: { type: 'Scenario' } } }],
          cells: [s + entry, s, entry, 'O04', 0, 0, 34000, 9000, 25000 + delta, 0, 25000],
        })),
      },
    }
  }
  const left = rows('native'),
    right = rows('agent')
  assert.equal(compareEntries(left, right, false).length, 3)
  assert.throws(() => compareEntries(left, rows('agent', 2), false))
  assert.throws(() => compareEntries(left, right, true))
  right.result.rows[1] = right.result.rows[0]
  assert.throws(() => compareEntries(left, right, false))
})

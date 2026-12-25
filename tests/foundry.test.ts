import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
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
  workspace: 'remote-' + space,
  ontology: 'stock',
})
const spaces = Array.from({ length: 6 }, () => randomUUID())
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

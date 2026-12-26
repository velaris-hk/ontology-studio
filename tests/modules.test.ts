import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, writeFile, rm, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalog } from '../solutions/catalog.ts'
import { Registry, defaults } from '../modules/registry.ts'
import { builtins } from '../modules/builtins.ts'
import { verify } from '../modules/contract.ts'
import { intakeMaterial } from '../src/module-intake.ts'

const file = (name: string, content: string) => ({ name, data: Buffer.from(content).toString('base64') })
const sample = async () => ({
  data: await intakeMaterial({
    ai: false,
    question: '仪器属于实验室，仪器包含保修期。',
    files: [
      file('仪器.csv', '编号,名称,运行时长,实验室编号\n002,成像仪,16,B5'),
      file('实验室.csv', '编号,名称\nB5,光学室'),
    ],
  }),
})
test('a custom package is data, no entity IDs or executable code are accepted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ontology-pack-'))
  try {
    const [shop, plant] = await catalog()
    assert.deepEqual(await catalog('dist/solutions/haohu-1.0.0.json', false), [shop])
    assert.deepEqual(await catalog('dist/solutions/changqing-1.0.0.json', false), [plant])
    assert.equal(shop.blueprint.cases.length, 7)
    assert.equal(plant.blueprint.nodes.length, 4)
    const path = join(dir, 'packages.json')
    const extra = { ...plant, id: 'precision', title: '精密工业' }
    await writeFile(path, JSON.stringify([extra]))
    assert.equal((await catalog(path)).length, 3)
    for (const items of [
      [plant],
      [{ ...extra, installer: 'do something' }],
      [{ ...extra, blueprint: { ...extra.blueprint, nodes: [] } }],
    ]) {
      await writeFile(path, JSON.stringify(items))
      await assert.rejects(catalog(path))
    }
  } finally {
    await rm(dir, { recursive: true })
  }
})
test('local pipeline validates column types, relationships and catalog invariants', async () => {
  const hub = new Registry('lab')
  const short = hub.compose(defaults.filter((s) => !s.includes('coverage')))
  const result = await hub.run(short, await sample())
  assert.equal(result.steps.length, 5)
  const b = result.blueprint
  assert.equal(b.nodes[0].code, 'T1-002')
  assert.equal(b.nodes[0].values.f3, 16)
  assert.equal(b.edges.length, 1)
  assert.equal(b.definition.types[0].fields.at(-1)?.label, '保修期')
  assert.throws(() => verify({ ...b, edges: [...b.edges, ...b.edges] }))
  assert.throws(() => hub.compose(defaults.toReversed()))
  assert.throws(() => hub.compose(defaults.filter((s) => s !== 'studio-quality')))
  const bad = await sample()
  bad.data.tables[0].rows[0][3] = 'missing'
  await assert.rejects(hub.run(short, bad), /目标记录不存在/)
  await assert.rejects(intakeMaterial({ ai: false, question: '', files: [file('a.csv', 'x,x\n1,2')] }), /重复/)
  const text = await intakeMaterial({
    ai: false,
    question: '管理设备和车间。设备属于车间，设备包含编号、工时。',
    files: [],
  })
  assert.equal(text.intent.types.length, 2)
  assert.equal(text.intent.links.length, 1)
})
test('six independent services compose like local execution, fail closed and remain tenant scoped', async (t) => {
  const secret = randomBytes(32).toString('hex')
  process.env.STUDIO_MODULE_KEY_TEST = secret
  t.after(() => {
    delete process.env.STUDIO_MODULE_KEY_TEST
  })
  const folder = await mkdtemp(join(tmpdir(), 'worker-'))
  t.after(async () => {
    await rm(folder, { recursive: true })
  })
  const children = await Promise.all(
    defaults.map(async (id) => {
      const artifact = id + '-1.0.0.mjs'
      await copyFile(join('dist/modules', artifact), join(folder, artifact))
      const child = spawn(process.execPath, [artifact], {
        cwd: folder,
        env: { MODULE_PORT: '0', MODULE_TOKEN: secret },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      t.after(() => {
        child.kill()
      })
      const first = await Promise.race([
        once(child.stdout, 'data'),
        once(child, 'exit').then(() => {
          throw Error('worker unavailable')
        }),
      ])
      const { port } = JSON.parse(first[0].toString())
      const url = 'http://127.0.0.1:' + port
      const response = await fetch(url + '/manifest')
      assert.equal(response.status, 401)
      const pin = await (
        await fetch(url + '/manifest', { headers: { authorization: 'Bearer ' + secret } })
      ).json()
      assert.deepEqual(pin, builtins.get(id)!.manifest)
      return {
        child,
        route: {
          alias: 'network-' + pin.stage,
          url,
          tokenEnv: 'STUDIO_MODULE_KEY_TEST',
          pin,
          spaces: ['alpha'],
        },
      }
    }),
  )
  const settings = children.map((c) => c.route),
    aliases = settings.map((s) => s.alias)
  const hub = new Registry('alpha', settings),
    plan = hub.compose(aliases)
  const local = await hub.run(hub.compose(defaults), await sample())
  const result = await hub.run(plan, await sample())
  assert.deepEqual(result.blueprint, local.blueprint)
  assert.deepEqual(
    result.steps.map((s) => s.report),
    local.steps.map((s) => s.report),
  )
  assert.ok(result.steps.every((s) => s.module.remote))
  assert.ok(!JSON.stringify(result).includes(secret))
  assert.throws(() => new Registry('beta', settings).compose(aliases))
  assert.throws(() => new Registry('alpha', [{ ...settings[0], url: 'http://outside.invalid' }]))
  const stale = structuredClone(settings)
  stale[0].pin.version = '9.9.9'
  const other = new Registry('alpha', stale)
  await assert.rejects(other.run(other.compose(aliases), await sample()), /版本核验/)
  const exit = once(children[2].child, 'exit')
  children[2].child.kill()
  await exit
  await assert.rejects(hub.run(plan, await sample()), /完整性校验/)
})

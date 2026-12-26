// A separate fixture DB. No external provider or host calls.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39852)
assert.notEqual(origin, 'http://127.0.0.1:39850')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
const useModel = process.env.STUDIO_MODULE_AI_CHECK === '1'
p.setDefaultTimeout(useModel ? 100000 : 9000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('dialog', (d) => d.accept())
const marker = randomUUID().slice(0, 8)
const state = async (s) => (await p.request.get(origin + '/api/state?space=' + s)).json()
async function send(s, body, code = 200, path = 'modules') {
  const res = await p.request.post(origin + '/api/' + path + '?space=' + s, { data: body, headers: { origin } })
  const result = await res.json()
  assert.equal(res.status(), code, [path, body.action, result.error].join(' '))
  return result
}
const pick = (name, v) => p.getByLabel(name, { exact: true }).selectOption(v)
const ui = p.locator('.launch')
const click = (name) => ui.getByRole('button', { name, exact: true }).click()
const waitFor = async (text) => {
  await ui.getByText(text, { exact: false }).first().waitFor()
}
const screen = async (name) => {
  for (const width of [1440, 768, 390, 360]) {
    await p.setViewportSize({ width, height: 850 })
    await p.evaluate(async () => {
      await document.fonts.ready
      scrollTo(0, 0)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
    assert.equal(await p.locator('.top').count(), 1)
    assert.ok(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          document.querySelector('.launch').getBoundingClientRect().right < innerWidth + 1,
      ),
      name + ' overflow ' + width,
    )
    if (width === 1440 || width === 390)
      await p.screenshot({
        path: '.local/screens/platform-' + name + '-' + width + '.png',
        animations: 'disabled',
      })
  }
  await p.setViewportSize({ width: 1440, height: 960 })
}
const setup = async (s, title) => {
  await send('studio', { id: s, title }, 200, 'workspaces')
  const cfg = await send(s, {}, 200, 'access/overview')
  cfg.policy.mappings.find((m) => m.member === cfg.self).profiles = ['owner', 'reviewer', 'viewer']
  await send(
    s,
    { previous: cfg.version, policy: cfg.policy, reason: '合成独立审核验证' },
    200,
    'access/publish',
  )
  await p.reload()
  await pick('切换工作区', s)
  await p.locator('.top .ws strong').filter({ hasText: title }).waitFor()
  await waitFor('生成预览')
  assert.equal((await state(s)).space.model_rev, 0)
}
const status = (s) => send(s, { action: 'status' })
const review = async (s, retry = true) => {
  await click('提交审核')
  await waitFor('请由另一位')
  const current = await status(s)
  assert.equal(current.record.state, 'pending')
  const action = {
    action: 'review',
    id: current.record.id,
    fingerprint: current.record.fingerprint,
    approve: true,
    reason: '已核对对象、关联和资料范围',
  }
  await send(s, action, 403)
  assert.equal((await state(s)).objects.length, 0)
  await pick('切换演练身份', 'reviewer')
  await waitFor('通过并发布')
  await p.getByLabel('审核意见', { exact: true }).first().fill(action.reason)
  await click('通过并发布')
  await waitFor('本体和资料已发布')
  if (retry) assert.equal((await send(s, action)).state, 'installed')
  const after = await state(s)
  assert.equal(after.space.model_rev, 1)
  assert.ok(after.sources.every((x) => x.state === 'published' && x.reviewer !== x.submitted_by))
  await pick('切换演练身份', 'owner')
  await waitFor('技术模块')
  return after
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(origin + '/#center')
  const initial = await state('studio')
  assert.equal(initial.access.mode, 'demo')
  assert.equal(initial.objects.length, 0)
  assert.equal(initial.pilot, false)
  const custom = 'data-' + marker,
    plant = 'plant-' + marker,
    shop = 'shop-' + marker
  await pick('切换工作区', '+')
  await p.locator('dialog [name=title]').fill('星桥研究院')
  await p.locator('dialog [name=id]').fill(custom)
  await p.locator('dialog [name=sandboxReview]').check()
  await p.locator('dialog').getByRole('button', { name: '新建工作区', exact: true }).click()
  await p.waitForFunction((id) => document.querySelector('[aria-label=切换工作区]')?.value === id, custom)
  await waitFor('生成预览')
  const cfg = await send(custom, {}, 200, 'access/overview')
  assert.deepEqual(
    (await state(custom)).access.choices.map((v) => v.key),
    ['owner', 'reviewer'],
  )
  cfg.policy.mappings.find((m) => m.member === cfg.self).profiles.push('viewer')
  await send(
    custom,
    { previous: cfg.version, policy: cfg.policy, reason: '只读访问验证' },
    200,
    'access/publish',
  )
  await p.reload()
  await waitFor('生成预览')
  await screen('blank')
  await click('技术模块')
  await pick('关联覆盖检查 模块', '')
  await pick('规则试算 模块', '')
  await click('注册并保存组合')
  await waitFor('组合已保存')
  const pipeline = (await status(custom)).pipeline
  assert.equal(pipeline.revision, 1)
  assert.equal(pipeline.pins.length, 4)
  await send(
    custom,
    { action: 'configure', aliases: pipeline.pins.map((x) => x.alias).reverse(), revision: 1 },
    400,
  )
  await click('描述需求')
  await p.getByLabel('需要维护哪些数据？').fill('管理仪器和实验室，仪器属于实验室。')
  if (useModel) await ui.getByLabel('仅将需求发给已配置模型').check()
  const files = [
    {
      name: '仪器.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('编号,名称,工时,实验室编号\nI4,显微镜,36,L5\nI6,光谱仪,24,L5'),
    },
    { name: '制度.md', mimeType: 'text/markdown', buffer: Buffer.from('仪器包含维保周期。') },
  ]
  if (existsSync('.local/engine/bin/python')) {
    const buffer = execFileSync('.local/engine/bin/python', [
      '-c',
      `import sys,openpyxl
w=openpyxl.Workbook()
s=w.active
s.title='实验室'
s.append(['编号','名称'])
s.append(['L5','光学实验室'])
w.save(sys.stdout.buffer)`,
    ])
    files.push({
      name: '档案.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer,
    })
  } else
    files.push({ name: '实验室.csv', mimeType: 'text/csv', buffer: Buffer.from('编号,名称\nL5,光学实验室') })
  await ui.locator('input[type=file]').setInputFiles(files)
  await click('生成预览')
  await waitFor('提交审核')
  await screen('preview')
  const draft = (await status(custom)).record
  assert.equal(draft.body.materials.ai, useModel)
  assert.equal(draft.body.steps.length, 4)
  assert.equal(draft.body.blueprint.edges.length, 2)
  assert.ok(draft.body.blueprint.definition.types.some((t) => t.fields.some((f) => f.label === '维保周期')))
  const ticket = { id: draft.id, fingerprint: draft.fingerprint }
  await send('studio', { action: 'submit', ...ticket }, 404)
  await send(custom, { action: 'submit', ...ticket, fingerprint: 'f'.repeat(64) }, 404)
  const a = await review(custom)
  assert.equal(a.objects.length, 3)
  assert.equal(a.links.length, 2)
  assert.ok(a.facts.some((f) => f.val === 36))
  await click('技术模块')
  await click('检查当前结构')
  await waitFor('已检查当前模型结构 V1')
  await screen('pipeline')
  await pick('切换演练身份', 'viewer')
  await p.waitForFunction(() => document.querySelector('[aria-label="切换演练身份"]')?.value === 'viewer')
  await send(custom, { action: 'status' }, 403)
  await pick('切换演练身份', 'owner')
  await waitFor('技术模块')
  console.log(
    'PASS blank tenant, natural language, ' + files.map((f) => f.name.split('.')[1]).join('/'),
    'three rows, two edges, four modules, independent review and readback',
  )
  for (const [s, title, label, objects, links] of [
    [shop, '青柚零售', '皓湖电商', 73, 66],
    [plant, '星航精工', '长青制造', 4, 3],
  ]) {
    await setup(s, title)
    assert.equal((await status(s)).pipeline.revision, 0)
    await click('安装方案包')
    await ui.getByRole('button', { name: new RegExp(label) }).click()
    if (s === shop) await screen('library')
    await click('预览安装')
    await waitFor('提交审核')
    assert.equal((await status(s)).record.body.blueprint.nodes.length, 0)
    await click('撤回申请')
    await waitFor('生成预览')
    await click('安装方案包')
    await ui.getByRole('button', { name: new RegExp(label) }).click()
    await ui.getByRole('checkbox').check()
    await click('预览安装')
    await waitFor('提交审核')
    const current = await status(s)
    assert.equal(current.record.body.steps.length, 4)
    const sim = current.record.body.steps.find((x) => x.module.pin.stage === 'simulation').report
    assert.equal(sim.items.find((x) => x.label === '存在差异').value, s === shop ? 6 : 0)
    await send(s, { action: 'withdraw', ...ticket }, 404)
    const after = await review(s)
    assert.equal(after.objects.length, objects)
    assert.equal(after.links.length, links)
    assert.equal(after.integration, null)
    assert.equal(after.pilot, false)
    assert.equal(after.runs.length, 0)
    assert.equal(after.scenarios.length, s === shop ? 7 : 0)
    assert.ok(!JSON.stringify(after.objects).includes('显微镜'))
    assert.equal((await state(custom)).objects.length, 3)
    await send(
      s,
      {
        action: 'preview',
        revision: 0,
        source: { kind: 'package', id: 'haohu', version: '1.0.0', samples: true },
      },
      409,
    )
    console.log(
      'PASS',
      label,
      'structure only, withdrawal, approved synthetic installation',
      objects,
      links,
      'without host transfer',
    )
  }
  assert.equal((await state('studio')).objects.length, 0)
  assert.deepEqual(errors, [])
  console.log('PASS tenant isolation, reviewer replay, viewer denial and widths 1440/768/390/360')
} catch (e) {
  console.log('UI', (await ui.innerText({ timeout: 1100 }).catch(() => '')).slice(0, 420))
  await p.screenshot({ path: '.local/screens/platform-failure.png', animations: 'disabled' })
  throw e
} finally {
  await browser.close()
}

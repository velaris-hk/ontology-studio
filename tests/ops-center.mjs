import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
const pilot = process.argv.includes('--pilot')
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const chrome = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await chrome.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1050 } })
p.setDefaultTimeout(11000)
const errors = []
p.on('pageerror', (err) => errors.push(err.message))
const button = (name) => p.getByRole('button', { name, exact: true })
const label = (name) => p.getByLabel(name, { exact: true })
const prefix = pilot ? 'pilot' : 'independent'
const ss = async (name) => {
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await p.waitForTimeout(240)
  const over = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.op,.op-stream,.op-event,.op-steps,.op-cases,.op-case-top,.op-bulk,.op-line,.op-log,.op-watch,.op-dialog',
      ),
    ]
      .filter((t) => t.clientWidth && t.scrollWidth > t.clientWidth + 2)
      .map((t) => [t.className, t.scrollWidth, t.clientWidth])
      .slice(0, 6),
  )
  await p.screenshot({ path: '.local/screens/ops-' + prefix + '-' + name + '.png', fullPage: true })
  assert.deepEqual(over, [], name)
}
const state = async () => await (await p.request.get(origin + '/api/state?space=haohu')).json()
const api = async (verb, data = {}, status = 200) => {
  const r = await p.request.post(origin + '/api/ops/' + verb + '?space=haohu', {
    data,
    headers: { origin },
    timeout: 60000,
  })
  const out = await r.json()
  assert.equal(r.status(), status, JSON.stringify(out).slice(0, 150))
  return out
}
async function operation(verb, click) {
  const response = p.waitForResponse((r) => r.url().includes('/api/ops/' + verb + '?'), { timeout: 60000 })
  await click()
  const r = await response,
    data = await r.json()
  assert.ok(r.ok(), JSON.stringify(data).slice(0, 150))
  await p.locator('.op-dialog').waitFor({ state: 'hidden' })
  await p.waitForTimeout(450)
  return { data, input: r.request().postDataJSON() }
}
const confirm = async (verb, btn, note) => {
  await btn.click()
  const submit = p.locator('dialog button[type=submit]')
  assert.ok(await submit.isDisabled())
  await label('操作原因').fill(note)
  return operation(verb, () => submit.click())
}
const go = async () => {
  await p.goto(origin + '/#ops')
  await p.locator('.op-watch').waitFor()
}
const source = (name) => p.locator('.op-stream').filter({ hasText: name })
const detail = () => p.locator('.op-event')
async function drill(f) {
  let a = (await api('overview')).alerts.find((a) => !a.closed_at && a.feed === f.id)
  if (!a) {
    const { data } = await confirm(
      'drill',
      source(f.title).getByRole('button', { name: f.node + ' 演练故障' }),
      '模拟 ' + f.node + ' 只读查询返回空结果',
    )
    assert.equal(data.failed, true)
    a = (await api('overview')).alerts.find((x) => x.id === data.alert)
  }
  assert.ok(a && !a.closed_at)
  await select(f)
  if (!a.acknowledged_at && !a.recovered_at) await operation('ack', () => button('认领告警').click())
  return a.id
}
async function select(f) {
  await source(f.title).getByText('处置告警', { exact: true }).click()
  await detail().getByRole('heading', { name: f.title, exact: true }).waitFor()
  await detail()
    .getByText(/受影响案件/)
    .waitFor()
}
const fix = async (f, id) => {
  if ((await api('overview', { alert: id })).alerts.find((a) => a.id === id).recovered_at) return
  await select(f)
  const { data } = await confirm('compensate', button('人工补偿'), '已核对查询范围，重新读取完整演练台账')
  assert.equal(data.batch, f.batch)
  assert.equal(data.changed, false)
}
async function run(f, event, expectBlocked = false) {
  await select(f)
  await label('选中可重验案件').check()
  const btn = button('批量重验与重算')
  const { data, input } = await confirm('replay', btn, '按原审批版本核对文件及两个入口的下游金额')
  assert.equal(input.alert, event)
  assert.equal(input.batch, f.batch)
  assert.ok(!data.repeated)
  const blocked = data.results.filter((r) => r.state === 'blocked')
  console.log(f.node, 'replay', data.results.length, 'blocked', blocked.length, blocked[0]?.message ?? '')
  assert.ok(data.results.some((r) => r.state === 'verified'))
  assert.equal(blocked.length > 0, expectBlocked)
  for (const item of data.results.filter((t) => t.state === 'verified')) {
    assert.ok(item.sources.some((s) => s.node === f.node && s.newBatch === f.batch))
    assert.deepEqual(
      item.targets.map((t) => t.step),
      { O04: ['R10', 'R12'], O09: ['R02', 'R10', 'R12'], R12: ['R12'] }[f.node],
    )
    assert.ok(item.targets.every((t) => t.before === t.after))
  }
  const duplicate = await api('replay', input)
  assert.equal(duplicate.repeated, true)
  assert.deepEqual(duplicate.results, data.results)
  await api('replay', { ...input, reason: '相同请求编号不得改写' }, 409)
  await api('replay', { ...input, requestKey: randomUUID() }, 409)
  return data
}
async function responsive(name) {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 995 })
    await ss(name + '-' + width)
  }
}
async function logs(f) {
  await p.locator('.op-tabs').getByText('同步日志', { exact: true }).click()
  await label('日志数据源').selectOption(f.id)
  await label('日志类型').selectOption('failed')
  await p.locator('.op-log').filter({ hasText: '故障演练' }).first().waitFor()
  await ss('failed-log')
  await label('日志类型').selectOption('compensate')
  await p.locator('.op-log').filter({ hasText: '人工补偿' }).first().waitFor()
  await p
    .locator('.op-log')
    .filter({ hasText: '人工补偿' })
    .first()
    .getByRole('button', { name: '关联告警' })
    .click()
  await detail().getByRole('heading', { name: f.title, exact: true }).waitFor()
}
const names = [
  ['O04', 'HTTP API', '承运商揽收接口'],
  ['O09', 'PostgreSQL', '退款到账视图'],
  ['R12', '飞书多维表格', '费用分摊多维表'],
]
try {
  await mkdir('.local/screens', { recursive: true })
  const before = await state()
  assert.equal(!!before.integration, pilot)
  const runlog = {
    createdAt: new Date(),
    scope: 'Synthetic only. Local API, PostgreSQL fixtures and Feishu mock. No external writes.',
    alerts: {},
    jobs: [],
  }
  if (!pilot) {
    await p.goto(origin + '/#feeds')
    await p.locator('.fs-center').waitFor()
    const existing = await api('overview')
    for (const [node, kind, name] of names) {
      const title = '演练 · ' + name
      if (existing.feeds.some((f) => f.title === title)) continue
      await p.locator('.fs-layout aside button').filter({ hasText: node }).click()
      await button(kind).click()
      await label('连接名称').fill(title)
      await label('同步失败时').selectOption('pause')
      await button('试查连接').click()
      await p.getByText(/^试查通过/).waitFor()
      await button('保存并同步').click()
      await p.locator('.fd-edit').waitFor({ state: 'hidden' })
    }
  } else {
    assert.ok(before.integration.online && before.integration.name === '皓湖电商 · 本体隔离联调')
    assert.ok(!before.runs.some((t) => t.state === 'running' || t.state === 'waiting'))
  }
  await go()
  const overview = await api('overview')
  const [o4, o9, r12] = names.map(([node, kind, name]) =>
    overview.feeds.find(
      (t) => t.node === node && t.demo && t.title === (pilot ? '皓湖 · ' + name + '演练' : '演练 · ' + name),
    ),
  )
  assert.ok(o4 && o9 && r12)
  await label('同步统计周期').selectOption('1440')
  await label('每 15 秒刷新').uncheck()
  await label('同步统计周期').selectOption('60')
  if (pilot) {
    const cases = JSON.parse(await readFile('.local/ops-recovery-all.json'))
    assert.equal(cases.cases, 8)
    const alerts = runlog.alerts
    alerts.R12 = await drill(r12)
    await ss('pause')
    alerts.O04 = await drill(o4)
    alerts.O09 = await drill(o9)
    for (const f of [o4, o9, r12]) {
      const e = await api('detail', { alert: alerts[f.node] })
      const expected = cases.checks.filter((c) => c.node === f.node || c.node === 'chain')
      for (const r of expected)
        assert.ok(e.cases.some((t) => t.id === r.id && t.entry === r.entry && t.scenario === r.scenario))
      assert.ok(e.cases.every((t) => expected.some((x) => x.scenario === t.scenario && x.entry === t.entry)))
      assert.equal(new Set(e.cases.map((r) => r.case_id)).size, e.cases.length)
    }
    await fix(o9, alerts.O09)
    await ss('impact')
    const current = (await api('overview')).alerts.find((a) => a.id === alerts.O09)
    const list = await api('detail', { alert: alerts.O09 })
    const sample = {
      alert: current.id,
      batch: o9.batch,
      rev: current.rev,
      requestKey: randomUUID(),
      ids: [list.cases[0].id],
      reason: '检查跨来源和过期批次请求',
    }
    await api('replay', { ...sample, batch: randomUUID() }, 409)
    await api('replay', { ...sample, ids: [randomUUID()] }, 409)
    await api('replay', { ...sample, ids: [...sample.ids, ...sample.ids] }, 400)
    if (!current.blocked) {
      runlog.jobs.push(await run(o9, alerts.O09, true))
    }
    await ss('blocked')
    await fix(r12, alerts.R12)
    const limit = Date.now() + 100000
    while (true) {
      const marker = (await api('overview', { feed: o4.id, filter: 'retry' })).logs.find(
        (x) => x.alert === alerts.O04 && ['same', 'updated'].includes(x.result),
      )
      if (marker) {
        runlog.autoRetry = marker
        break
      }
      assert.ok(Date.now() < limit, 'scheduled retry missing')
      await p.waitForTimeout(3000)
    }
    await button('刷新').click()
    await p.waitForTimeout(600)
    for (const f of [o4, r12, o9]) {
      const a = (await api('overview')).alerts.find((t) => t.id === alerts[f.node])
      if (!a.closed_at) runlog.jobs.push(await run(f, a.id))
      const record = await api('detail', { alert: a.id })
      assert.ok(
        record.cases.every(
          (t) => t.state === 'verified' && t.detail.rule === cases.rules && t.detail.remoteRev,
        ),
      )
      runlog[f.node] = { ...record, alert: (await api('overview')).alerts.find((t) => t.id === a.id) }
      assert.ok(runlog[f.node].alert.closed_at)
    }
    const after = await state()
    for (const r of before.runs.filter((r) => cases.checks.some((c) => c.id === r.id))) {
      const other = after.runs.find((o) => o.id === r.id)
      assert.deepEqual(
        [r.case_id, r.state, r.external_rev, r.summary, r.steps, r.calls],
        [other.case_id, other.state, other.external_rev, other.summary, other.steps, other.calls],
      )
    }
    await writeFile('.local/ops-verification.json', JSON.stringify(runlog, null, 2))
    await responsive('closed')
    await logs(o9)
  } else {
    const a = await drill(r12)
    await responsive('alert')
    await fix(r12, a)
    const snapshot = await api('overview', { alert: a })
    assert.ok(snapshot.alerts.find((x) => x.id === a).closed_at)
    await logs(r12)
  }
  await label('切换演练身份').selectOption('reviewer')
  await p.getByText(/只读 · 更新于/).waitFor()
  assert.equal(await p.locator('.op-lab').count(), 0)
  await api('drill', { feed: r12.id, reason: '不允许审核员主动演练' }, 403)
  await label('切换演练身份').selectOption('viewer')
  await p.locator('.op').waitFor({ state: 'detached' })
  await api('overview', {}, 403)
  assert.deepEqual(errors, [])
  console.log('PASS', prefix, 'monitor, alerts, compensation, log filters, review roles and five widths')
} catch (e) {
  await p.screenshot({ path: '.local/screens/ops-' + prefix + '-error.png', fullPage: true })
  throw e
} finally {
  await chrome.close()
}

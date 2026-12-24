import { navigate } from './navigation.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { assignment } from './org-fixture.mjs'
const access = process.argv.includes('--access')
const org = access || process.argv.includes('--org')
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
const prefix = access ? 'iam-pilot' : org ? 'org-pilot' : pilot ? 'pilot' : 'independent'
const ss = async (name) => {
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await p.waitForTimeout(240)
  const over = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll('.ds,.ds-split,.ds-panel,.ds-fields,.ds-flow,.ds-row,.ds-tabs,.ds-delivery'),
    ]
      .filter((t) => t.clientWidth && t.scrollWidth > t.clientWidth + 2)
      .map((t) => [t.className, t.scrollWidth, t.clientWidth])
      .slice(0, 6),
  )
  await p.screenshot({ path: '.local/screens/dispatch-' + prefix + '-' + name + '.png', fullPage: true })
  assert.deepEqual(over, [], name)
}
const state = async () => await (await p.request.get(origin + '/api/state?space=haohu')).json()
const api = async (verb, data = {}, status = 200, group = 'ops') => {
  const r = await p.request.post(origin + '/api/' + group + '/' + verb + '?space=haohu', {
    data,
    headers: { origin },
    timeout: 60000,
  })
  const out = await r.json()
  assert.equal(r.status(), status, JSON.stringify(out).slice(0, 150))
  return out
}

const dispatch = (verb, data = {}, status = 200) => api(verb, data, status, 'dispatch')
const board = () => dispatch('board')
const record = '.local/dispatch-' + prefix + '-acceptance.json'
const receipt = {
  started: new Date().toISOString(),
  alerts: {},
  jobs: [],
  trails: {},
  checks: [],
  deliveries: [],
  scope: 'Local synthetic data and loopback recipients only',
}
const persist = () => writeFile(record, JSON.stringify(receipt, null, 2))
const names = [
  ['O04', 'HTTP API', '承运商揽收接口', '退货物流异常', 'logistics', 'feishu', '物流值班群'],
  ['O09', 'PostgreSQL', '退款到账视图', '退款到账异常', 'care', 'email', '售后值班邮箱'],
  ['R12', '飞书多维表格', '费用分摊多维表', '成本分摊异常', 'finance', 'webhook', '财务事件订阅'],
]
const waitFor = async (check, timeout = 30000) => {
  const limit = Date.now() + timeout
  while (Date.now() < limit) {
    const value = await check()
    if (value) return value
    await p.waitForTimeout(400)
  }
  throw Error('Timed out ' + String(check).slice(0, 160))
}
const click = async (verb, btn) => {
  const next = p.waitForResponse((r) => r.url().includes('/dispatch/' + verb + '?'), { timeout: 65000 })
  await btn.click()
  const r = await next,
    body = await r.json()
  assert.ok(r.ok(), JSON.stringify(body).slice(0, 180))
  assert.ok(!r.request().postData()?.includes('https://'))
  await button('关闭提示').last().waitFor()
  return body
}
const selectPane = async (name) => p.locator('.ds-tabs').getByRole('button', { name, exact: true }).click()
async function resize(name) {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 980 })
    await ss(name + '-' + width)
  }
}
async function configure(feeds) {
  await selectPane('通知渠道')
  for (const [, , , , , kind, title] of names) {
    const existing = (await board()).channels.find((c) => c.title === title)
    if (existing) assert.ok(existing.enabled && existing.demo && existing.kind === kind)
    else {
      await label('渠道类型').selectOption(kind)
      await label('渠道名称').fill(title)
      assert.ok(await label('本机演练').isChecked())
      await click('channel', button('保存渠道'))
    }
    const card = p.locator('.ds-panel').filter({ has: p.getByRole('heading', { name: title, exact: true }) })
    const { id } = await click('test', card.getByRole('button', { name: '发送测试' }))
    await waitFor(async () => (await board()).log.find((q) => q.id === id && q.receipt?.startsWith('本机演练')))
  }
  await resize('channels')
  await selectPane('分派策略')
  for (const [node, , , subject, role, , channel] of names) {
    const feed = feeds.find((f) => f.node === node)
    const original = (await board()).policies.find(
      (p) => p.config.scope === feed.id && p.config.entry === 'all',
    )
    if (original) assert.equal(original.config.subject, subject, 'Do not overwrite operator-created policies')
    await label('验真来源').selectOption(feed.id)
    await label('通知标题').fill(subject)
    const stage = p.locator('.ds-path fieldset')
    await stage.first().getByLabel('处理岗位').selectOption(role)
    await stage
      .first()
      .getByLabel('告警级别')
      .fill(node === 'R12' ? 'P2 财务' : 'P2 重要')
    for (const [i, choice] of [
      [0, channel],
      [2, '财务事件订阅'],
    ]) {
      const boxes = stage.nth(i).locator('label.ds-check')
      for (const box of await boxes.all())
        await box.locator('input').setChecked((await box.innerText()).includes(choice))
    }
    await label('间隔秒数').fill(node === 'O04' ? '10' : '180')
    await label('最多催办次数').fill('1')
    await label('建单后秒数').fill(node === 'O04' ? '20' : '360')
    await label('转派').check()
    await label('来源恢复').check()
    await label('接单').check()
    await click('policy', button('发布策略'))
  }
  await button('关闭提示').last().click()
  await resize('policy')
  if (!pilot) {
    const old = (await board()).policies.find((p) => p.config.scope === feeds[2].id)
    await label('通知标题').fill('草稿冲突')
    await dispatch('policy', { config: old.config, previous: old.version })
    await button('重新载入').waitFor()
    assert.ok(await button('发布策略').isDisabled())
    p.once('dialog', (dialog) => dialog.accept())
    await button('重新载入').click()
    assert.equal(await label('通知标题').inputValue(), old.config.subject)
  }
  await selectPane('异常工单')
}

const serial = (t) => 'WO-' + String(t.number).padStart(4, '0')
const orders = async () =>
  (await board()).tickets.filter((t) => Object.values(receipt.alerts).includes(t.alert))
const latest = async (id) => (await board()).tickets.find((t) => t.id === id)
async function identity(role) {
  const switcher = label('切换演练身份')
  if ((await switcher.inputValue()) === role) return
  const loading = p.waitForResponse((r) => r.url().includes('/api/identity?'))
  await switcher.selectOption(role)
  assert.ok((await loading).ok())
  await waitFor(async () => (await switcher.inputValue()) === role)
  if (role === 'owner') await p.locator('.ds-tabs').waitFor()
  else await p.locator('.ds-tabs').waitFor({ state: 'hidden' })
}
const refresh = async () => {
  const result = p.waitForResponse((r) => r.url().includes('/api/dispatch/board?'))
  await p.locator('.ds').getByRole('button', { name: '刷新', exact: true }).click()
  assert.ok((await result).ok())
}
async function handle(t, action, target) {
  await identity(t.entry === 'native' ? t.handler : 'owner')
  await refresh()
  const row = p.locator('.ds-list button').filter({ hasText: serial(t) })
  await row.click()
  await p
    .locator('.ds h2')
    .filter({ hasText: serial(t) })
    .waitFor()
  await label('办理说明').fill(
    { claim: '已核对告警与本岗范围', transfer: '请协作核对退款回执', close: '来源恢复，已核对全部关联结果' }[
      action
    ],
  )
  if (target) await label('转派岗位').selectOption(target)
  const btn =
    action === 'transfer'
      ? '转派'
      : (t.entry === 'agent' ? 'Agent ' : '') + (action === 'claim' ? '接单' : '结单')
  const res = await click('move', button(btn))
  if (t.entry === 'agent') {
    assert.ok(res.heartbeat)
    const { integration } = await state()
    const member = integration.roster.find((r) => r.role === t.handler && r.agent)
    assert.ok(member)
    await waitFor(async () => {
      const r = await fetch(integration.origin + '/api/heartbeat-runs/' + res.heartbeat, { redirect: 'error' })
      assert.ok(r.ok)
      const run = await r.json()
      assert.equal(run.companyId, integration.companyId)
      assert.equal(run.agentId, member.id)
      assert.equal(run.id, res.heartbeat)
      return run.status === 'succeeded'
    })
    receipt.jobs.push(res.heartbeat)
  }
  await identity('owner')
  await persist()
}
async function trigger(f) {
  const before = await api('overview')
  let a = before.alerts.find((a) => a.feed === f.id && !a.closed_at)
  const prior = (await board()).tickets.find(
    (t) => t.node === f.node && t.status !== 'closed' && t.title === f.title,
  )
  if (prior) a = before.alerts.find((t) => t.id === prior.alert)
  if (!a) {
    const data = await api('drill', { feed: f.id, reason: '异常工单联调，仅本地只读演练' })
    assert.ok(data.failed)
    a = (await api('overview')).alerts.find((t) => t.id === data.alert)
  }
  receipt.alerts[f.node] = a.id
  if (!a.acknowledged_at && !a.recovered_at) await api('ack', { alert: a.id, rev: a.rev })
  await persist()
}
async function restore(feeds, cases) {
  for (const f of feeds) {
    const alert = receipt.alerts[f.node]
    const a = (await api('overview')).alerts.find((x) => x.id === alert)
    if (!a.recovered_at) await api('compensate', { alert, rev: a.rev, reason: '已确认只读演练来源可恢复' })
  }
  for (const f of feeds) {
    const alert = receipt.alerts[f.node]
    const a = (await api('overview')).alerts.find((x) => x.id === alert)
    const { cases: linked } = await api('detail', { alert })
    if (pilot) {
      const expected = cases.checks.filter((c) => c.node === f.node || c.node === 'chain')
      assert.equal(expected.length, 4)
      for (const c of expected)
        assert.ok(linked.some((r) => r.id === c.id && r.entry === c.entry && r.scenario === c.scenario))
      const remaining = linked.filter((r) => r.state !== 'verified')
      while (remaining.length) {
        const ids = remaining.splice(0, 25).map((r) => r.id)
        const fresh = (await api('overview')).alerts.find((q) => q.id === alert)
        const req = {
          alert,
          batch: f.batch,
          rev: fresh.rev,
          requestKey: randomUUID(),
          ids,
          reason: '来源恢复后按原始签收记录重验并重算',
        }
        const replay = await api('replay', req)
        assert.ok(
          replay.results.every((r) => r.state === 'verified'),
          JSON.stringify(replay.results.filter((r) => r.state !== 'verified')).slice(0, 290),
        )
        assert.ok((await api('replay', req)).repeated)
      }
      const done = await api('detail', { alert })
      for (const r of done.cases) {
        assert.ok(r.state === 'verified' && r.detail.rule === cases.rules && r.detail.remoteRev)
        assert.deepEqual(
          r.detail.targets.map((t) => t.step),
          { O04: ['R10', 'R12'], O09: ['R02', 'R10', 'R12'], R12: ['R12'] }[f.node],
        )
        assert.ok(r.detail.targets.every((t) => t.before === t.after))
        receipt.checks.push({ node: f.node, id: r.id, entry: r.entry, targets: r.detail.targets })
      }
    } else assert.ok(a.closed_at && !linked.length)
    console.log('Verified', f.node, linked.length)
  }
}

try {
  await mkdir('.local/screens', { recursive: true })
  const before = await state()
  assert.equal(!!before.integration, pilot)
  if (access) assert.equal(before.access.mode, 'local_implicit')
  const cases = pilot
    ? JSON.parse(
        await readFile(
          access
            ? '.local/iam-recovery-all.json'
            : org
              ? '.local/org-recovery-all.json'
              : '.local/dispatch-recovery-all.json',
        ),
      )
    : null
  if (pilot) {
    assert.ok(before.integration.online && before.integration.name === '皓湖电商 · 本体隔离联调')
    assert.equal(cases.cases, 8)
    assert.ok(!before.runs.some((r) => ['running', 'waiting'].includes(r.state)))
  } else {
    await p.goto(origin + '/#feeds')
    await p.locator('.fs-center').waitFor()
    const existing = await api('overview')
    for (const [node, kind] of names) {
      const title = '工单演练 · ' + node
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
  }
  const overview = await api('overview')
  const feeds = names.map(([node, , name]) =>
    overview.feeds.find(
      (f) =>
        f.node === node && f.demo && f.title === (pilot ? '皓湖 · ' + name + '演练' : '工单演练 · ' + node),
    ),
  )
  assert.ok(feeds.every(Boolean))
  if (pilot) await p.goto(origin + '/#dispatch')
  else await navigate(p, '通知与工单')
  await configure(feeds)
  console.log('Published three routes. All loopback clients confirmed.')
  for (const f of feeds) await trigger(f)
  const list = await orders()
  assert.equal(list.length, pilot ? 6 : 3)
  const o4 = list.filter((t) => t.node === 'O04')
  if (pilot) {
    const t = o4.find((r) => r.entry === 'native')
    await dispatch('move', { ticket: t.id, revision: t.revision, note: '禁止管理员越权', action: 'claim' }, 403)
    await identity('care')
    await dispatch('detail', { id: t.id }, 403)
    await identity('owner')
  } else if (o4[0].tier === 0) {
    await refresh()
    await p
      .locator('.ds-list button')
      .filter({ hasText: serial(o4[0]) })
      .click()
    await label('办理说明').fill('等待升级时保留原单说明')
  }
  await waitFor(async () =>
    (await orders())
      .filter((t) => t.node === 'O04')
      .every(
        (t) =>
          t.tier === 1 &&
          t.handler === (org ? assignment(t.node, t.entry).escalation : 'ops') &&
          t.reminders === 1,
      ),
  )
  await refresh()
  if (!pilot && o4[0].tier === 0) {
    await button('放弃草稿并重选').waitFor()
    assert.ok(!(await label('办理说明').count()))
    p.once('dialog', (d) => d.accept())
    await button('放弃草稿并重选').click()
  }
  await p
    .locator('.ds-list button')
    .filter({ hasText: serial(o4[0]) })
    .click()
  await p
    .locator('.ds-line')
    .getByText(/超时升级/)
    .waitFor()
  await resize('escalation')
  for (const t of await orders()) {
    if (t.status !== 'open') continue
    await handle(t, 'claim')
    const now = await latest(t.id)
    assert.equal(now.status, 'working')
    if (t.node === 'O09' && t.handler === 'care') {
      await handle(now, 'transfer', 'finance')
      const newTicket = await latest(t.id)
      assert.equal(newTicket.handler, 'finance')
      await handle(newTicket, 'claim')
    }
  }
  const active = await orders()
  const sample = active.find((t) => t.node === 'O09' && t.entry !== 'agent' && !t.verified_at)
  if (sample) {
    await identity(sample.entry === 'native' ? sample.handler : 'owner')
    await dispatch(
      'move',
      { ticket: sample.id, revision: sample.revision, note: '尚未恢复禁止关闭', action: 'close' },
      409,
    )
    await identity('owner')
  }
  await restore(feeds, cases)
  for (const t of await orders()) if (t.status !== 'closed') await handle(t, 'close')
  const done = await orders()
  for (const t of done) {
    assert.ok(t.status === 'closed' && t.verified_at)
    const { events } = await dispatch('detail', { id: t.id })
    const kinds = events.map((e) => e.kind)
    for (const expected of [
      'opened',
      'claimed',
      'recovered',
      'verified',
      'closed',
      ...(t.node === 'O04' ? ['reminded', 'escalated'] : t.node === 'O09' ? ['transferred'] : []),
    ])
      assert.ok(kinds.includes(expected), expected)
    assert.ok(
      events
        .filter((e) => ['claimed', 'transferred', 'closed'].includes(e.kind))
        .every((e) => e.agent === (t.entry === 'agent')),
    )
    assert.ok(!events[0].note.includes('undefined'))
    if (org) {
      const route = assignment(t.node, t.entry)
      assert.ok(t.org_version)
      assert.equal(events[0].handler, route.handler)
      if (t.node === 'O04') assert.equal(events.find((e) => e.kind === 'escalated').handler, route.escalation)
    }
    receipt.trails[serial(t)] = {
      ...(org ? { version: t.org_version, posts: events.map((e) => e.handler) } : {}),
      node: t.node,
      entry: t.entry,
      kinds,
      count: t.total,
    }
  }
  const sent = await waitFor(async () => {
    const log = (await board()).log.filter((q) => receipt.trails[q.payload.ticket])
    return (
      log.length === Object.values(receipt.trails).reduce((n, r) => n + r.kinds.length, 0) &&
      log.every((q) => q.status === 'sent' && q.receipt?.startsWith('本机演练') && q.attempts === 1) &&
      log
    )
  })
  receipt.deliveries = sent.map((r) => ({
    id: r.id,
    receipt: r.receipt,
    event: r.payload.event,
    ticket: r.payload.ticket,
  }))
  if (pilot) {
    const after = await state()
    for (const x of before.runs.filter((r) => cases.checks.some((c) => c.id === r.id))) {
      const other = after.runs.find((r) => r.id === x.id)
      assert.deepEqual([x.case_id, x.state, x.external_rev], [other.case_id, other.state, other.external_rev])
    }
  }
  await refresh()
  await ss('closed')
  const selected = done.find((t) => t.node === 'O09')
  await p
    .locator('.ds-list button')
    .filter({ hasText: serial(selected) })
    .click()
  await button('查看关联告警').click()
  await p.locator('.op-event').getByRole('heading', { name: selected.title, exact: true }).waitFor()
  await p.locator('.op').getByRole('button', { name: '通知与工单', exact: true }).click()
  await selectPane('投递日志')
  await resize('log')
  assert.deepEqual(errors, [])
  receipt.finished = new Date().toISOString()
  await persist()
  console.log(
    'PASS',
    prefix,
    done.length,
    'tickets',
    receipt.jobs.length,
    'Agent actions',
    receipt.checks.length,
    'rechecks',
    sent.length,
    'notifications',
    new Set(sent.map((s) => s.receipt)),
  )
} catch (e) {
  await p.screenshot({ path: '.local/screens/dispatch-' + prefix + '-failure.png' })
  console.error((await p.locator('.ds [role=alert]').allTextContents()).slice(0, 2), errors)
  throw e
} finally {
  await chrome.close()
}

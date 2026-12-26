import { navigate, prepareReviewers } from './navigation.mjs'
// Only use the isolated local studio_test service. Never publish in the demo workspace.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
const url = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT)
assert.equal((await (await fetch(url + '/api/health')).json()).plugin, false)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1420, height: 930 }, locale: 'zh-CN' })
const issues = []
p.on('pageerror', (err) => issues.push(err.message))
p.setDefaultTimeout(7000)
const space = 'lab-' + randomUUID().slice(0, 8)
const btn = (name) => p.getByRole('button', { name, exact: true })
const wait = async (label) => p.getByText(label, { exact: true }).first().waitFor()
const api = async (path, body, code = 200, s = space, id = '') => {
  const res = await p.request.fetch(url + '/api/' + path + '?space=' + s + (id ? '&id=' + id : ''), {
    method: body ? 'POST' : 'GET',
    headers: { Origin: url },
    data: body,
  })
  const json = await res.json()
  assert.equal(res.status(), code, path + ' ' + (json.error ?? ''))
  return json
}
const role = async (r) => {
  await p.getByLabel('切换演练身份').selectOption(r)
  await p.waitForFunction((t) => document.querySelector('select[aria-label="切换演练身份"]').value === t, r)
}
const shot = async (name) => {
  await p.evaluate(() => {
    window.scrollTo(0, 0)
    return document.fonts.ready
  })
  await p.waitForTimeout(360)
  await p.screenshot({ path: '.local/screens/model-' + name + '.png', fullPage: true })
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'horizontal overflow ' + name,
  )
}
const paths = ['皓湖退款与经营贡献规范.docx', '皓湖演练台账.xlsx'].map((n) => 'examples/modeling/' + n)
const mode = process.env.MODELING_DEEP === '1' ? 'deep' : 'standard'
const waitJob = async (id) => {
  for (let i = 0; i < 150; i++) {
    const { job } = await api('modeling/state', undefined, 200, space, id)
    if (job.state !== 'running') return job
    await p.waitForTimeout(300)
  }
  throw Error('timeout')
}
try {
  await mkdir('.local/screens', { recursive: true })
  await p.goto(url)
  await p.getByLabel('切换工作区').waitFor()
  const root = await api('state', undefined, 200, 'haohu')
  const base = root.releases[0].definition
  // Upload the identical files on the home page. Reading implementation evidence must not create a model job.
  const jobs = async () => (await api('modeling/state', undefined, 200, 'haohu')).jobs.map((j) => j.id)
  const before = await jobs()
  const snapshotResponse = p.waitForResponse((r) => r.url().includes('/api/center/discover?'))
  await p.getByLabel('选择实施资料').setInputFiles(paths)
  const snapshotResult = await snapshotResponse
  assert.equal(snapshotResult.status(), 200)
  const discovery = await snapshotResult.json()
  assert.equal(discovery.tables.length, 6)
  assert.equal(discovery.clauses.length, 15)
  assert.ok(discovery.tables.some((t) => t.columns.some((c) => c.key === 'Approval.proposed')))
  const evidence = p.locator('.cc-selected')
  await evidence.locator('summary').first().click()
  await evidence.locator('summary').filter({ hasText: '资料出处' }).click()
  await evidence
    .getByText(/皓湖退款与经营贡献规范.docx/)
    .last()
    .waitFor()
  await p.getByLabel('移除本次资料').click()
  assert.deepEqual(await jobs(), before)
  assert.equal((await api('state', undefined, 200, 'haohu')).space.model_rev, root.space.model_rev)
  await api('workspaces', { id: space, title: '皓湖电商 · 建模验收' }, 200, 'haohu')
  await prepareReviewers(p, url, space)
  await api('model/publish', { definition: base, seq: 0, note: '皓湖模型基线' })
  await p.getByLabel('刷新数据').click()
  await p.locator('option[value="' + space + '"]').waitFor({ state: 'attached' })
  await p.getByLabel('切换工作区').selectOption(space)
  await p.waitForFunction((s) => sessionStorage.getItem('workspace') === s, space)
  await navigate(p, '从资料建模')
  await btn('开始提取').waitFor()
  await shot('intake')
  await p.getByLabel('选择建模资料').setInputFiles(paths)
  const selection = p.locator('.bm-mode').nth(mode === 'deep' ? 1 : 0)
  assert.ok(await selection.isEnabled(), 'Install the requested local modeling dependencies')
  await selection.click()
  assert.equal(await selection.getAttribute('aria-pressed'), 'true')
  const sent = p.waitForRequest((r) => r.url().includes('/api/modeling/extract?'))
  await btn('开始提取').click()
  const payload = (await sent).postDataJSON()
  assert.equal(payload.mode, mode)
  assert.deepEqual(payload.files.map((f) => f.name).sort(), paths.map((p) => p.split('/').at(-1)).sort())
  await p.locator('.bm-list button').first().waitFor({ timeout: 200000 })
  await shot('pending')
  const { job, engines } = await api('modeling/state')
  assert.ok(engines.nv && engines.oa && (mode !== 'deep' || engines.deep))
  assert.equal(job.mode, mode)
  assert.equal(job.stats.oaDocuments, 1)
  assert.equal(job.stats.entities, 22)
  assert.equal(job.stats.edges, 11)
  assert.equal(job.stats.segments, 15)
  assert.equal(job.stats.llm, mode === 'deep' ? 6 : 0)
  assert.equal(job.stats.nvMapped, mode === 'deep' ? 0 : 6)
  assert.ok(job.items.some((t) => t.kind === 'object' && ['nv', 'oa'].every((e) => t.engines.includes(e))))
  const trace = p.locator('.bm-trace')
  await trace.locator('summary').click()
  const record = await trace.innerText()
  assert.match(record, /Ontology Anything .*转换 1 份文档.*提取 6 张表/)
  assert.match(record, /NVIDIA Auto Ontology 术语模块/)
  assert.match(record, mode === 'deep' ? /语义提取 6 张表.*映射 0 张表/ : /确定性映射 6 张表/)
  assert.match(record, mode === 'deep' ? /本机 Qwen3/ : /未调用大模型/)
  await shot('components-' + mode)
  await trace.locator('summary').click()
  const id = job.id,
    changes = job.items.filter((t) => t.match !== 'same')
  const counts = ['object', 'property', 'relation', 'rule'].map(
    (k) => job.items.filter((t) => t.kind === k).length,
  )
  console.log(mode, job.state, counts, job.stats, 'matched', job.items.length - changes.length)
  assert.equal(job.state, 'pending')
  if (mode === 'standard') assert.deepEqual(counts, [6, 20, 5, 6])
  else assert.ok(job.stats.llm >= 1 && job.stats.prose >= 1)
  assert.equal(job.items.find((t) => t.label === '拟退分').key, 'proposed')
  assert.equal(job.items.find((t) => t.label === '商品毛利计算口径').parent, 'Period')
  assert.equal(job.items.find((t) => t.label === '已退分').match, 'same')
  assert.equal(job.stats.tables, 6)
  assert.equal(job.stats.verified, 22)
  assert.equal(job.stats.terms, 6)
  assert.ok(job.items.every((t) => t.evidence.every((e) => job.files[e.file] && e.at && e.text)))
  assert.ok(job.items.find((t) => t.label === '处理时限').evidence.some((e) => e.at.includes('段落')))
  assert.ok(job.items.find((t) => t.label === '店铺编号').evidence[0].at.includes('A1'))
  assert.ok(job.items.find((t) => t.label === '关联售后工单').evidence.length >= 3)
  assert.deepEqual(await api('modeling/extract', { mode, demo: true }), { id, replay: true })
  await api('modeling/state', undefined, 404, 'haohu', id)
  const note = '核对条款和字段'
  await api('modeling/publish', { id, note }, 409)
  await api('modeling/review', { id, note, votes: [] }, 403)
  assert.equal((await api('state')).space.model_rev, 1)
  await role('reviewer')
  await btn('接受无冲突的结构项').waitFor()
  await api('modeling/extract', { mode, demo: true }, 403)
  await api('modeling/publish', { id, note }, 403)
  await api('modeling/review', { id, note, votes: [] }, 409)
  const incomplete = changes.map((t) => ({ id: t.id, accept: t.label !== '店铺' }))
  await api('modeling/review', { id, note, votes: incomplete }, 409)
  await btn('接受无冲突的结构项').click()
  for (const t of changes.filter((t) => t.engines.length === 1 && t.engines[0] === 'local')) {
    await p.locator('.bm-list button').filter({ hasText: t.label }).first().click()
    await btn('驳回此项').click()
  }
  await p.locator('.bm-tabs button').filter({ hasText: '属性' }).click()
  await p.locator('.bm-list button').filter({ hasText: '处理时限' }).click()
  await p.getByLabel('显示名称').fill('办结时限')
  await p.getByLabel('模型标识').fill('completionTime')
  await btn('接受此项').click()
  await p.locator('.bm-tabs button').filter({ hasText: '业务规则' }).click()
  for (const t of changes.filter((t) => t.kind === 'rule' && t.label !== '未分摊分')) {
    await p.locator('.bm-list button').filter({ hasText: t.label }).first().click()
    await btn('接受此项').click()
  }
  await p.locator('.bm-list button').filter({ hasText: '未分摊分' }).click()
  await btn('驳回此项').click()
  await p.locator('.bm-list button').filter({ hasText: '经营贡献计算口径' }).click()
  await p.getByLabel('审核意见').fill('补全办结时限的命名，暂缓未分摊条款。')
  await shot('review')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.locator('.bm-list [aria-pressed=true]').scrollIntoViewIfNeeded()
  await shot('mobile')
  await p.setViewportSize({ width: 1420, height: 930 })
  await btn('提交审核结论').click()
  await wait('等待建模管理员发布')
  await api('modeling/publish', { id, note }, 403)
  await role('owner')
  await p.getByLabel('发布说明').fill('发布经审核的皓湖对象、关系与业务条款。')
  await btn('发布为 v2').click()
  await wait('已发布 v2')
  await api('modeling/publish', { id, note }, 409)
  await btn('查看本体模型').click()
  await btn('业务规则').click()
  await wait('业务规则 · 5')
  await p.locator('summary').filter({ hasText: '经营贡献计算口径' }).click()
  await shot('published')
  await btn('打开规则中心').click()
  await p.locator('.rs-index button').filter({ hasText: 'R12' }).click()
  await p.getByLabel('关联已发布条款').selectOption({ label: '经营贡献计算口径' })
  await btn('模拟全部规则').click()
  await wait('35 / 35 通过')
  const snapshot = await api('rules/state')
  assert.equal(snapshot.version.model_rev, 2)
  assert.ok(snapshot.version.program.find((t) => t.step === 'R12').source)
  assert.equal(snapshot.active, null)
  await shot('rule-source')
  await p.getByLabel('送审说明').fill('经营贡献条款来源已核对')
  await btn('提交人工审核').click()
  const status = (text) => p.locator('.rs-header strong').filter({ hasText: text }).waitFor()
  await status('待审核')
  assert.equal((await api('rules/state')).active, null)
  await role('reviewer')
  await p.getByLabel('审核意见').fill('核对业务条款与模拟结果')
  await btn('审核通过').click()
  await status('待发布')
  assert.equal((await api('rules/state')).active, null)
  await role('owner')
  await p.getByLabel('发布说明').fill('隔离测试库验证条款与规则绑定')
  await btn('发布规则').click()
  await status('已发布')
  const published = await api('rules/state')
  assert.equal(published.active, snapshot.version.rev)
  assert.equal(published.version.report.passed, 35)
  assert.equal(published.version.model_rev, 2)
  const sourceKey = published.version.program.find((t) => t.step === 'R12').source
  assert.equal(sourceKey, snapshot.version.program.find((t) => t.step === 'R12').source)
  await p.locator('.rs-index button').filter({ hasText: 'R12' }).click()
  await btn('查看条款').click()
  await p.locator('details[open] summary').filter({ hasText: '经营贡献计算口径' }).waitFor()
  await btn('查看原始依据').click()
  await p.locator('.bm-detail strong').filter({ hasText: '经营贡献计算口径' }).waitFor()
  await p.locator('.bm-quote').filter({ hasText: '段落' }).first().waitFor()
  await p.reload()
  const state = await api('state')
  const def = state.releases[0].definition
  assert.equal(state.space.model_rev, 2)
  assert.deepEqual(state.releases[1].definition, base)
  assert.equal(def.types.length, base.types.length + 3)
  assert.equal(def.links.length, base.links.length + 5)
  assert.ok(
    def.types
      .find((t) => t.label === '售后工单')
      .fields.some((f) => f.label === '办结时限' && f.key === 'completionTime' && !f.required),
  )
  assert.equal(def.rules.length, 5)
  assert.equal(def.rules.find((r) => r.key === sourceKey)?.batch, id)
  assert.ok(def.rules.every((r) => r.batch === id && !r.statement.includes('未分摊分')))
  assert.ok(state.history.some((v) => v.operation === '发布建模批次'))
  assert.equal((await api('modeling/extract', { mode, demo: true })).id, id)
  await api('model/publish', { seq: state.space.edit_seq, definition: { ...def, rules: [] }, note }, 403)
  await api('identity', { role: 'viewer' })
  await api('modeling/state', undefined, 403)
  const hidden = await api('state')
  assert.equal(hidden.space.draft.rules, undefined)
  assert.equal(hidden.releases[0].definition.rules, undefined)
  await api('identity', { role: 'owner' })
  const text = (name, text) => ({ name, data: Buffer.from(text).toString('base64') })
  const submit = async (files) => waitJob((await api('modeling/extract', { mode: 'standard', files })).id)
  const workbook = '皓湖字典与规则示例.xlsx'
  const dictionary = await submit([
    { name: workbook, data: (await readFile('examples/modeling/' + workbook)).toString('base64') },
  ])
  assert.equal(dictionary.state, 'pending')
  assert.equal(dictionary.stats.nvMapped, 0)
  assert.equal(dictionary.stats.llm, 0)
  assert.equal(dictionary.stats.oaDocuments, 0)
  assert.equal(dictionary.items.filter((t) => t.kind === 'object').length, 2)
  assert.equal(dictionary.items.find((t) => t.label === '实收件数').type, 'integer')
  assert.equal(dictionary.items.find((t) => t.label === '品相不符').evidence[0].at, '业务规则 · C3')
  const glossary = await submit([
    text('字典.csv', '对象,字段,数据类型\n理赔单,单号,字符串\n理赔单,理赔额,金额'),
    text('关系.tsv', '起点\t关系\t终点\n理赔单\t涉及\t订单行'),
    text('条款.csv', '适用对象,规则名称,规则正文\n理赔单,赔付上限,理赔额不得超过实付金额。'),
  ])
  assert.equal(glossary.state, 'pending')
  assert.equal(glossary.items.length, 6)
  assert.equal(glossary.items.find((t) => t.label === '理赔额').type, 'money')
  assert.equal(glossary.items.find((t) => t.kind === 'relation').target, 'OrderLine')
  assert.equal(glossary.items.find((t) => t.kind === 'rule').evidence[0].at, '第 2 行 · 第 3 列')
  const bad = await submit([text('bad.xlsx', 'not a spreadsheet')])
  assert.equal(bad.state, 'failed')
  const source = text('商户.csv', '商户编号,商户名称\nT1,测试甲\nT2,测试乙')
  const docs = text('规范.md', '商户必须具有有效的经营许可。')
  const extra = await submit([source, docs])
  assert.equal(extra.state, 'pending')
  assert.equal(extra.stats.oaDocuments, 0)
  assert.ok(extra.items.some((t) => t.kind === 'rule'))
  await api('identity', { role: 'reviewer' })
  assert.equal(
    (
      await api('modeling/review', {
        id: extra.id,
        note,
        votes: extra.items.filter((t) => t.match !== 'same').map((t) => ({ id: t.id, accept: false })),
      })
    ).state,
    'rejected',
  )
  await api('identity', { role: 'owner' })
  const retry = await submit([source, docs])
  assert.notEqual(extra.id, retry.id)
  await api('model/draft', { definition: def, seq: state.space.edit_seq })
  await api('identity', { role: 'reviewer' })
  await api(
    'modeling/review',
    {
      id: retry.id,
      note,
      votes: retry.items.filter((t) => t.match !== 'same').map((t) => ({ id: t.id, accept: true })),
    },
    409,
  )
  assert.deepEqual(issues, [])
  console.log(
    'PASS upload, provenance, cross-workspace, roles, dependency checks, review, edit, reject, publish, approved R12 rule + source, audit, replay, viewer, malformed xlsx, CSV + MD, stale batch',
  )
} catch (err) {
  console.error((await p.locator('body').innerText()).slice(-650))
  await p.screenshot({ path: '.local/screens/model-error.png', fullPage: true })
  throw err
} finally {
  await browser.close()
}

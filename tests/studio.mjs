import { navigate, prepareReviewers } from './navigation.mjs'
// Run only on a dedicated standalone test service. No writes to the demo workspace.
import { chromium } from 'playwright-core'
import { register, disable } from '../src/apps.ts'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const url = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT)
const id = 'lab-' + randomUUID().slice(0, 8)
const app = await register(id, id, 'research.read')
const request = async (path, body, status = 200, space = id) => {
  const res = await fetch(url + path + '?space=' + space, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + id + '.' + app.key, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const response = await res.json()
  assert.equal(res.status, status, JSON.stringify(response.error))
  return response
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const p = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' })
const issues = []
p.on('pageerror', (err) => issues.push(err.message))
p.on('console', (msg) => {
  if (msg.type() === 'error') issues.push(msg.text())
})
p.setDefaultTimeout(4500)
const button = (name) => p.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const field = async (name, v) => p.locator('dialog [name="' + name + '"]').fill(v)
const fill = async (body) => {
  for (const [k, v] of Object.entries(body)) await field(k, v)
}
const save = async (name) => {
  await p.locator('dialog').getByRole('button', { name, exact: true }).click()
  await p.locator('dialog').waitFor({ state: 'detached' })
}
const nav = (name) => navigate(p, name)
try {
  assert.equal((await (await fetch(url + '/api/health')).json()).plugin, false)
  await p.goto(url)
  await p.getByLabel('切换工作区').selectOption('+')
  await fill({ title: '访谈研究', id })
  await save('新建工作区')
  await p.waitForFunction((s) => sessionStorage.getItem('workspace') === s, id)
  await prepareReviewers(p, url, id)
  await p.getByLabel('刷新数据').click()
  await p.locator('select[aria-label="切换演练身份"] option[value=reviewer]').waitFor({ state: 'attached' })
  await nav('对象与字段')
  await click('新增类型')
  await fill({ key: 'Interview', label: '访谈记录', field: 'topic', fieldLabel: '主题' })
  await save('添加到草稿')
  await click('新增字段')
  await fill({ key: 'count', label: '次数' })
  await p.locator('dialog select').selectOption('integer')
  await save('添加到草稿')
  await click('关系类型')
  await click('新增关系类型')
  await fill({ key: 'relates', label: '关联' })
  await save('添加到草稿')
  await click('保存草稿')
  await p.getByText('待发布', { exact: true }).waitFor()
  await click('发布模型')
  await field('note', '首次发布')
  await save('确认发布')
  await p.getByText('模型 v1', { exact: false }).waitFor()
  console.log(id, 'model and relation published')
  await nav('记录与关联')
  for (const code of ['I-1', 'I-2']) {
    await button('新建对象').first().click()
    await fill({ title: '访谈 ' + code, code })
    await save('新建对象')
    await p.locator('.objHead h2').filter({ hasText: code }).waitFor()
  }
  await click('新增关系')
  await field('basis', '共同样本')
  await save('新增关系')
  await p.locator('.wires g').waitFor()
  await click('提交资料')
  await fill({
    'prop.topic': '物流时效',
    'prop.count': '3',
    title: '访谈摘要',
    ref: 'REF-1',
    locator: '第 1 行',
    excerpt: '三次提及物流时效',
  })
  await save('提交资料')
  await nav('资料审核')
  const csv =
    'namespace,code,title,ref,source,locator,excerpt,audience,prop.topic\n' +
    id +
    ',I-3,访谈 I-3,REF-3,第二份,第3行,受访者提及包装,business,包装'
  for (const text of ['提交 1 份资料', '跳过 1 条重复']) {
    await click('导入 CSV')
    await p
      .locator('dialog input[type=file]')
      .setInputFiles({ name: 'study.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await save('提交导入')
    await p.getByText(text, { exact: false }).waitFor()
  }
  await p.locator('tbody tr').filter({ hasText: 'REF-1' }).getByRole('button').click()
  await p.getByText('提交人不能自审', { exact: false }).waitFor()
  await click('关闭')
  await p.getByLabel('切换演练身份').selectOption('reviewer')
  await p.locator('.node').first().waitFor()
  await nav('资料审核')
  await p.locator('tbody tr').filter({ hasText: 'REF-1' }).getByRole('button').click()
  await field('reason', '根据访谈摘录确认')
  await save('审核发布')
  const context = { purpose: 'research.read', consumerRef: id + '/review-7' }
  const input = {
    ...context,
    object: { type: 'Interview', namespace: id, key: 'I-2' },
    paths: ['topic'],
    modelRelease: 'v1',
  }
  await request('/v1/resolve', input, 403, 'haohu')
  await request('/v1/resolve', { ...input, purpose: 'return.review' }, 403)
  await request('/api/objects', {}, 403)
  const response = await request('/v1/resolve', input)
  assert.equal(response.facts[0].value, '物流时效')
  const proof = { ...context, bindingId: response.bindingId, snapshotId: response.snapshotId }
  assert.ok((await request('/v1/bindings/check', proof)).valid)
  const open = { ...proof, evidenceId: response.facts[0].evidence[0].evidenceId }
  assert.equal((await request('/v1/evidence/open', open)).excerpt, '三次提及物流时效')
  console.log('CSV reimport and independent app scope, resolve/check/open passed')
  await nav('记录与关联')
  await p.locator('.node').filter({ hasText: 'I-2' }).click()
  assert.match(await p.locator('.inspector').innerText(), /物流时效/)
  await p.reload()
  await p.getByLabel('切换工作区').selectOption(id)
  await nav('记录与关联')
  await p.locator('.node').filter({ hasText: 'I-2' }).click()
  assert.match(await p.locator('.inspector').innerText(), /物流时效/)
  assert.equal(await p.locator('.node').count(), 3)
  await nav('资料审核')
  await click('已发布')
  await click('详情')
  await field('reason', '终止演练授权')
  await save('撤销资料')
  await request('/v1/evidence/open', open, 409)
  await request('/v1/bindings/check', proof, 409)
  await disable(id)
  await request('/v1/resolve', input, 401)
  console.log('Revocation and app disabled passed')
  await nav('记录与关联')
  await p.locator('.node').filter({ hasText: 'I-2' }).click()
  assert.doesNotMatch(await p.locator('.inspector').innerText(), /物流时效/)
  assert.deepEqual(issues, [])
  console.log('PASS independent UI, draft, release, objects, link, evidence, dual review, reload, revocation')
} catch (err) {
  console.error((await p.locator('body').innerText()).slice(-440), issues)
  throw err
} finally {
  await browser.close()
}

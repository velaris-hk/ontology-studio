// An additional synthetic, pre-provisioned local enterprise. Never run on a shared tenant.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const base = 'http://127.0.0.1:39850'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
try {
  const p = await browser.newPage({ viewport: { width: 1360, height: 945 }, locale: 'zh-CN' })
  p.setDefaultTimeout(16000)
  const state = async (s) => (await p.request.get(base + '/api/state?space=' + s)).json()
  const host = await state('haohu')
  assert.equal(host.integration.name, '皓湖电商 · 本体隔离联调')
  assert.equal(host.access.mode, 'local_implicit')
  const blank = await state('trial24')
  assert.equal(blank.space.title, '新企业 · 设备与车间')
  assert.equal(blank.runs.length, 0)
  assert.equal(blank.access.mode, 'local_implicit')
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const show = async (name) => p.getByText(name, { exact: true }).first().waitFor()
  const role = async (next) => {
    await p.getByLabel('切换演练身份').selectOption(next)
    await click(next === 'owner' ? '管理业务图谱' : '图谱审核')
    await p.locator('.fw[aria-busy=false] fieldset').waitFor()
  }
  p.on('dialog', (d) => d.accept())
  await p.goto(base + '/#center')
  await p.getByLabel('切换工作区').selectOption('trial24')
  await p.locator('.cc-top p').filter({ hasText: '新企业 · 设备与车间' }).waitFor()
  await p.locator('.fa').waitFor()
  p.on('response', (r) => {
    if (r.url().includes('center/founder') && r.status() >= 400) console.log('assistant', r.status())
  })
  const post = async (text) => {
    await p.getByLabel('业务需求').fill(text)
    await click('发送')
  }
  if (process.argv.includes('--start') || process.argv.includes('--resume')) {
    assert.equal(blank.space.model_rev, 0)
    const goal =
      '请用 devices.csv 和 rooms.csv 建模。每个 device 对应一个 Device 对象，以 device 为唯一标识，保留数值 hours。每个 code 对应一个 Workshop，以 code 为标识，保留 city。按 room 等于 code 建立 located_in 关系。只使用这两份资料。'
    await post(goal)
    if (process.argv.includes('--start')) {
      await show('连接工作区')
      assert.equal(await p.getByLabel('目标本体').locator('option').count(), 2)
      await p.getByLabel('目标本体').selectOption({ label: '设备与车间' })
      await click('确认绑定')
    }
    await p.getByLabel('建模需求').waitFor()
    assert.equal(await p.getByLabel('建模需求').inputValue(), goal)
    if (process.argv.includes('--start')) assert.equal(await p.locator('.fw-sources input').count(), 0)
    let count = 0
    for (const [name, csv] of [
      ['devices.csv', 'device,room,hours\nA100,W1,20\nA101,W1,10\nA102,W2,30\n'],
      ['rooms.csv', 'code,city\nW1,Nanjing\nW2,Wuhan\n'],
    ]) {
      await p.locator('.fw[aria-busy=false]').waitFor()
      await p.getByLabel('上传建模资料').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) })
      await p.waitForTimeout(700)
      await p.locator('.fw[aria-busy=false]').waitFor()
      console.log(
        'upload',
        name,
        await p.locator('.fw-sources input').count(),
        await p.locator('.fw [role=alert]').allInnerTexts(),
      )
      await p.locator('.fw-sources input:checked').nth(count++).waitFor({ state: 'attached' })
    }
    await p.waitForTimeout(5500)
    await click('生成业务模型')
    await p.waitForTimeout(900)
    console.log(await p.locator('.fw [role=alert]').allInnerTexts())
    await p.locator('.fw-goal,.fw-long').first().waitFor()
    console.log('PASS empty workspace, request, binding, two uploads, generation')
  } else await click('管理业务图谱')
  if (process.argv.includes('--review')) {
    const bootstrap = async (kind) => {
      await click(kind === 'first' ? '提交首次导入审核' : '验证图谱并送审')
      await p.locator('.fw[aria-busy=false]').waitFor()
      for (
        let wait = 0;
        wait < 8 && (await p.locator('.fw [role=alert]').filter({ hasText: '审核索引未完成' }).count());
        wait++
      ) {
        await p.waitForTimeout(2200)
        await click('验证图谱并送审')
        await p.locator('.fw[aria-busy=false]').waitFor()
      }
      await show('等待独立审核')
      await role('reviewer')
      await p.getByLabel('图谱审核意见').fill('已核对合成设备、车间和归属关系，批准本次隔离演练。')
      await click('核对并通过')
      await show(kind === 'first' ? '可以首次导入数据' : '可发布图谱')
      await role('owner')
      await click(kind === 'first' ? '确认首次导入' : '确认发布图谱')
    }
    if (!process.argv.includes('--loaded')) {
      await p.getByRole('button', { name: '提交首次导入审核' }).waitFor({ timeout: 240000 })
      const info = await p.locator('.fw-definition').innerText()
      assert.ok(info.includes('Device') && info.includes('Workshop') && info.includes('located_in'))
      await bootstrap('first')
      console.log('PASS definition and independent initial review')
    }
    await p.getByRole('button', { name: '验证图谱并送审' }).waitFor({ timeout: 150000 })
    await bootstrap('release')
    await show('图谱已发布')
    console.log('PASS load and second independent review, published')
  }
  if (process.argv.includes('--ask')) {
    await show('图谱已发布')
    await click('返回工作室')
    await post('请通过分析助手查询已发布图谱，统计设备和车间分别有多少个，并指出设备总工时。')
    await p.locator('.fa-proof').first().waitFor({ timeout: 180000 })
    const text = await p.locator('.fa-turn').last().innerText()
    assert.match(text, /60|六十/)
    assert.doesNotMatch(text, /StockItem|退款|皓湖/)
    console.log('PASS native Founder via the same Studio composer, 60 equipment hours')
  }
  console.log('graph state', await p.locator('.fw h1').allInnerTexts())
} finally {
  await browser.close()
}

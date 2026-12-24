// Only for the local Haohu synthetic lab. All approval notes explicitly identify simulated actors.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
const feed = process.argv.includes('--feeds')
const series = feed ? 'feeds-' : 'policy-'
const url = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const page = await browser.newPage({ viewport: { width: 1460, height: 1080 }, locale: 'zh-CN' })
page.setDefaultTimeout(15000)
const btn = (name) => page.getByRole('button', { name, exact: true })
const label = (name) => page.getByLabel(name, { exact: true })
const wait = (t) => page.getByText(t, { exact: true }).first().waitFor()
const scene = async (name) => page.locator('.rp-scenes button').filter({ hasText: name }).click()
const shot = async (name) => {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(280)
  await page.screenshot({ path: '.local/screens/' + series + name + '.png', fullPage: true })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
}
const issues = []
page.on('pageerror', (e) => issues.push(e.message))
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(url + '/#bindings')
  await page.locator('.rp-scenes').waitFor()
  const get = async (path = 'rules/state') =>
    (await page.request.get(url + '/api/' + path + '?space=haohu')).json()
  const info = await get('state'),
    h = await get('health')
  assert.ok(
    h.local && h.plugin && info.integration.online && info.integration.name === '皓湖电商 · 本体隔离联调',
  )
  assert.equal(info.scenarios.length, 7)
  assert.ok(info.runs.every((t) => t.source_mode === 'synthetic'))
  const { version: v, active } = await get()
  const dialog = page.getByRole('dialog', { name: '凭证验真配置' })
  const tab = async (name) => dialog.getByRole('button', { name, exact: true }).click()
  const data = [
    ['O04', '退货物流', '承运商退件回单', 'hold'],
    ['O09', '退款到账', '支付渠道到账确认单', 'track'],
    ['R12', '成本分摊', '月度分摊清单', 'retry'],
  ]
  const take = async (name) => {
    await page.waitForTimeout(280)
    assert.ok(
      await dialog.evaluate(
        (d) =>
          d.scrollWidth <= d.clientWidth + 1 &&
          d.querySelector('.vs-work').scrollWidth <= d.querySelector('.vs-work').clientWidth + 1,
      ),
      name,
    )
    await dialog.screenshot({ path: '.local/screens/' + series + name + '.png' })
  }
  const expectResult = async (verb, action) => {
    const wait = page.waitForResponse(
      (r) => r.url().includes('/api/vouchers/' + verb + '?') && r.request().method() === 'POST',
      { timeout: 38000 },
    )
    await action()
    const response = await wait
    const out = await response.json()
    assert.ok(response.ok(), verb + ' ' + out.error)
    return out
  }
  const released = (t) =>
    t.state === 'published' && t.publish_note?.includes(feed ? '合成验真连接' : '合成自定义凭证配置')
  const own = (t) =>
    feed
      ? t.publish_note === '仅供 0.8 版皓湖本机合成自定义凭证配置演练。' && t.rev === 5
      : t.publish_note === '仅供 0.7 版皓湖本机合成凭证验真演练。' && t.rev === 4
  assert.ok(
    released(v) ||
      own(v) ||
      (v.parent_rev === (feed ? 5 : 4) &&
        v.author === '建模管理员' &&
        v.program.filter((t) => t.binding?.recovery?.policy).length === 3 &&
        v.program
          .filter((t) => t.binding?.recovery?.policy)
          .every((t) =>
            data.some(([k, , name]) => k === t.binding.node && t.binding.recovery.policy.name === name),
          )),
    '仅操作脚本专属的本机样例',
  )
  if (own(v)) {
    await btn('基于此版修改').click()
    for (const [node, sceneName, title, action] of data) {
      await scene(sceneName)
      await btn('配置凭证验真').click()
      if (feed) {
        await tab('验真来源')
        const kind = { O04: 'HTTP API', O09: 'PostgreSQL', R12: '飞书多维表格' }[node]
        const name = {
          O04: '皓湖 · 承运商揽收接口演练',
          O09: '皓湖 · 退款到账视图演练',
          R12: '皓湖 · 费用分摊多维表演练',
        }[node]
        const existing = label('验真数据源').locator('option').filter({ hasText: name })
        const actionResult = async (path, button) => {
          const wait = page.waitForResponse((r) => r.url().includes('/api/feeds/' + path + '?'))
          await tab(button)
          const r = await wait
          const out = await r.json()
          assert.ok(r.ok(), out.error)
          return out
        }
        if (!(await existing.count())) {
          await tab(kind)
          assert.equal(await label('连接名称').inputValue(), name)
          await label('同步间隔（分钟）').fill({ O04: '1', O09: '10', R12: '30' }[node])
          await label('同步失败时').selectOption({ O04: 'retry', O09: 'block', R12: 'pause' }[node])
          await tab('添加条件')
          await label('查询字段 2').fill('order_line')
          await label('查询关系 2').selectOption('contains')
          await label('查询值 2').fill('D10')
          await dialog.locator('summary').filter({ hasText: '来源字段映射' }).click()
          const field = label('来源字段 所属订单')
          await field.fill('不存在')
          const bad = page.waitForResponse((r) => r.url().includes('/api/feeds/preview?'))
          await tab('试查连接')
          assert.equal((await bad).status(), 400)
          await field.fill('order_line')
          await dialog.locator('.fd-map').first().scrollIntoViewIfNeeded()
          await take(node + '-mapping')
          await dialog.locator('summary').filter({ hasText: '来源字段映射' }).click()
          const preview = await actionResult('preview', '试查连接')
          assert.equal(preview.count, node === 'R12' ? 10 : 4)
          await take(node + '-preview')
          const created = await actionResult('create', '保存并同步')
          assert.equal(created.digest, preview.digest)
          await page.waitForFunction(
            (id) => document.querySelector('[aria-label="验真数据源"]').value === id,
            created.id,
          )
        } else await label('验真数据源').selectOption(await existing.getAttribute('value'))
        await dialog.locator('.fd-state').waitFor()
        if (await dialog.getByRole('button', { name: '恢复并同步' }).count())
          await actionResult('resume', '恢复并同步')
        const synced = await actionResult('sync', '立即同步')
        assert.ok(!synced.changed)
        await tab('暂停连接')
        await actionResult('pause', '确认暂停')
        await tab('试识别')
        const denied = await expectResult('trial', () => tab('试识别内置样例'))
        assert.ok(!denied.report.verified && denied.report.exception.category === 'source')
        await tab('验真来源')
        const resumed = await actionResult('resume', '恢复并同步')
        assert.equal(resumed.batch, synced.batch)
        await dialog.locator('.vs-work').evaluate((el) => (el.scrollTop = 0))
        await take(node + '-active')
        await tab('试识别')
        if (node === 'R12')
          await label('试识别文件').setInputFiles('examples/verification/D1012-L1-native-R12.xlsx')
        const trial = await expectResult('trial', () =>
          tab(node === 'R12' ? '试识别所选文件' : '试识别内置样例'),
        )
        assert.ok(trial.tamperBlocked && trial.report.verified && trial.report.batch.id === synced.batch)
        await dialog.getByText(/正反例通过/).waitFor()
        await take(node + '-trial')
        await tab('应用到节点')
        console.log('PASS', node, name, synced.batch)
        continue
      }
      await tab('新建模板')
      await label('模板名称').fill(title)
      await label('最低识别置信度').fill(node === 'O04' ? '50' : '90')
      if (node === 'O09') await tab('Excel')
      if (node === 'R12') await tab('JPEG')
      await take(node + '-template')
      await tab('字段映射')
      const i = { O04: 3, O09: 6, R12: 4 }[node]
      const old = await label('原件字段 ' + i).inputValue()
      await label('原件字段 ' + i).fill({ O04: '承运商单号', O09: '实退金额', R12: '费用清单索引' }[node])
      await label('字段别名 ' + i).fill(old)
      if (node === 'R12') {
        await label('字段别名 7').fill('核算批次')
        await label('台账列 4').fill('明细凭据')
      }
      if (node === 'O04') {
        await label('映射到 4').selectOption('doc.0')
        assert.equal(await label('映射到 3').inputValue(), 'doc.1')
        await label('映射到 4').selectOption('doc.1')
        await label('台账列 3').fill('台账运单')
      }
      await tab('原案比对')
      await tab('新增比对规则')
      if (node === 'O04') await label('比对方式 1').selectOption('ne')
      if (node === 'O09') {
        await label('原案字段 1').selectOption('Receipt.approved')
        await tab('新增比对规则')
        await label('比对方式 2').selectOption('within')
        await label('差额上限 2').fill('1')
      }
      if (node === 'R12') {
        await label('比对方式 1').selectOption('gte')
        await tab('新增比对规则')
        await label('比对字段 2').selectOption('Allocation.unallocated')
        await label('比对方式 2').selectOption('lte')
      }
      await take(node + '-compare')
      await tab('验真来源')
      if (node !== 'O09') {
        await label('台账名称').fill(node === 'O04' ? '皓湖 · 承运商模拟揽收台账' : '皓湖 · 财务模拟分摊台账')
        await label('台账文件').setInputFiles('examples/verification/' + node + '.csv')
        const source = await expectResult('import-ledger', () => tab('导入并选用'))
        await page.waitForFunction(
          (id) => document.querySelector('[aria-label="验真数据源"]').value === id,
          source.id,
        )
      }
      await take(node + '-source')
      await tab('字段映射')
      await take(node + '-fields')
      await tab('异常处理')
      await label('来源或摘要异常处理').selectOption(action)
      await label('来源或摘要异常提示').fill(
        {
          O04: '请物流岗复核签发单号，退回后重新上传。',
          O09: '已登记渠道回单差异，请补充原始到账回执。',
          R12: '请上传财务签发的原始分摊清单。',
        }[node],
      )
      await take(node + '-exception')
      await tab('试识别')
      if (node === 'R12')
        await label('试识别文件').setInputFiles('examples/verification/D1012-L1-native-R12.xlsx')
      const sample = node === 'R12' ? '试识别所选文件' : '试识别内置样例'
      const trial = await expectResult('trial', () => tab(sample))
      assert.ok(trial.report.verified && trial.tamperBlocked, JSON.stringify(trial.report))
      await dialog.getByText(/正反例通过/).waitFor()
      await take(node + '-trial')
      if (node === 'R12') {
        await tab('凭证模板')
        const seen = await label('从模板创建').locator('option').filter({ hasText: title }).count()
        if (!seen) await expectResult('template', () => tab('另存为模板'))
        await label('从模板创建').selectOption({ label: title })
        await tab('试识别')
        await dialog.getByText(/^已通过试识别 ·/).waitFor()
      }
      await tab('应用到节点')
      console.log('PASS', node, trial.report.template, trial.report.sourceName, trial.report.comparisons)
    }
    if (process.argv.includes('--preview')) {
      console.log('Preview only')
      process.exitCode = 0
    } else {
      await btn('模拟全部规则').click()
      await wait('47 / 47 通过')
    }
  }
  if (!process.argv.includes('--preview')) {
    let current = (await get()).version
    if (current.state === 'simulated') {
      assert.ok(
        current.report.passed === 47 && current.program.filter((x) => x.binding?.recovery?.policy).length === 3,
      )
      await label('送审说明').fill(
        feed
          ? '本机合成验真连接演练，双入口、三类连接、暂停恢复和试识别。'
          : '皓湖本机配置演练，三类模板、验真来源、差额规则与异常分支。',
      )
      await btn('提交人工审核').click()
      await wait('请切换至资料审核员，核对表达式和模拟结果。')
      current = (await get()).version
    }
    if (current.state === 'pending') {
      await label('切换演练身份').selectOption('reviewer')
      await btn('审核通过').waitFor()
      for (const [, name, title] of data) {
        await scene(name)
        await btn('查看验真配置').click()
        assert.ok(await label('模板名称').isDisabled())
        assert.equal(await label('模板名称').inputValue(), title)
        await tab('试识别')
        await dialog.getByText(/^已通过试识别 ·/).waitFor()
        await tab('关闭')
      }
      await label('审核意见').fill(
        '本机自动化复核，验真模板与来源、试识别、分岗处理和 47 项模拟通过，仅供合成演练。',
      )
      await btn('审核通过').click()
      await wait('审核已通过，等待建模管理员发布。')
      await label('切换演练身份').selectOption('owner')
      current = (await get()).version
    }
    if (current.state === 'approved') {
      await label('发布说明').fill(
        feed ? '仅供 0.9 版皓湖本机合成验真连接演练。' : '仅供 0.8 版皓湖本机合成自定义凭证配置演练。',
      )
      await btn('发布规则').click()
      await page.locator('.rs-header strong').filter({ hasText: '已发布' }).waitFor()
    }
    const { version: now, active: live } = await get()
    assert.ok(released(now) && now.rev === live)
    await scene('退款到账')
    await shot('policy')
    await writeFile(
      '.local/' + series + 'plans.json',
      JSON.stringify(
        {
          workflow: info.integration.version,
          model: now.model_rev,
          rev: live,
          report: now.report,
          policies: now.program.filter((t) => t.binding?.recovery),
          review: now.review_note,
          publish: now.publish_note,
        },
        null,
        2,
      ) + '\n',
    )
    assert.deepEqual(issues, [])
    console.log('PASS published R' + live, now.report.total, 'simulations and three policies')
  }
} catch (e) {
  console.log(
    (
      await page
        .locator('dialog[open]')
        .innerText({ timeout: 500 })
        .catch(() => '')
    ).slice(-350),
  )
  console.log(issues, (await page.locator('body').innerText()).slice(0, 820))
  await page.screenshot({ path: '.local/screens/' + series + 'error.png', fullPage: true })
  throw e
} finally {
  await browser.close()
}

import { openPilot } from './center-pilot.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const notices = process.argv.includes('--notifications')
const group = notices ? 'jobs22' : 'jobs21'
const baseRule = notices ? 13 : 12
const limit = notices ? 12 : 10
const {
  page,
  panel,
  base,
  key,
  errors,
  browser,
  button,
  label,
  fire,
  ref,
  login,
  state,
  request,
  focus,
  rules,
  capture,
  read,
} = await openPilot(group)
try {
  await mkdir('.local/screens', { recursive: true })
  await page.goto(base + '/')
  await label('业务需求').waitFor()
  const initial = await state()
  assert.equal(initial.access.mode, 'local_implicit')
  assert.ok(initial.integration.online && initial.integration.name === '皓湖电商 · 本体隔离联调')
  const file = '.local/' + group + '-job.txt'
  if (!existsSync(file)) {
    assert.equal((await rules()).active, baseRule)
    await label('业务需求').fill(
      `读取制度和实施规则表，复用现有对象及对应的授权验真连接，为皓湖电商退货物流、退款到账、成本分摊配置智脉原生工作流与 Agent 双入口。按表中审核岗位、重算范围和未分摊上限 ${limit} 元修改，保持权限、同步周期和其他规则不变。回放历史订单评估影响。`,
    )
    const discovery = page.waitForResponse((r) => r.url().includes('/api/center/discover?'), { timeout: 90000 })
    await label('选择实施资料').setInputFiles([
      'examples/implementation/returns.md',
      notices ? 'examples/implementation/returns.xlsx' : 'examples/implementation/returns-10.xlsx',
    ])
    const data = await (await discovery).json()
    assert.equal(data.extraction?.graphs, 2, data.error)
    console.log('Ontology Anything', data.extraction)
    const { job } = await fire('describe', '生成实施方案')
    assert.ok(job, 'Expected an asynchronous acknowledgement')
    await writeFile(file, job)
    await panel.locator('.job-track').waitFor()
    console.log('Queued, closing browser before model completes')
    assert.deepEqual(errors, [])
  } else {
    const id = readFileSync(file, 'utf8')
    const current = await request('center/job', { id })
    console.log('Resumed', current.state, current.phase, current.question?.kind)
    await page.getByLabel('后台任务', { exact: true }).click()
    const item = page.locator('.job-bell button[data-job="' + id + '"]')
    await item.waitFor()
    const unread = await item.getAttribute('data-unread')
    await item.click()
    await panel.locator('.job-track').waitFor()
    if (!current.plan) throw Error(current.error || 'Still interpreting')
    await writeFile(key, current.plan)
    let p = await read()
    assert.ok(p)
    if (current.state === 'waiting') {
      assert.equal(current.question.kind, 'confirm', current.question.message)
      assert.match(current.question.message, notices ? /10 元提高至 12 元/ : /12 元\s*降至 10 元/)
      assert.equal(p.stage, 'draft')
      assert.ok(!p.body.dispatch.semantic)
      assert.equal((await rules()).active, baseRule)
      for (const action of ['submit', 'preview', 'publish', 'simulate'])
        await request('center/' + action, ref(p), 409)
      assert.equal((await request('center/orchestrate', ref(p))).job, id)
      await capture('decision')
      console.log('Decision', current.question.message, 'unread', unread)
      if (!notices && process.argv.includes('--confirm')) {
        await fire('job-action', '确认并继续')
        await request('center/job-action', { id, seq: current.events[0].seq, action: 'confirm' }, 409)
        await panel.locator('.job-track:not([data-job-state=waiting])').waitFor()
        await capture('progress')
      }
    } else if (current.state === 'failed') throw Error(current.error)
    else if (current.state === 'done') {
      if (p.stage === 'draft') {
        const d = p.body.dispatch,
          r = p.body.report
        assert.equal(d.phase, 'done')
        assert.ok(d.semantic.columns > 4 && d.graph.load && d.verified.links >= 6)
        assert.ok(['native', 'agent'].every((t) => d.verified.entries.includes(t)))
        assert.equal(r.proofs.length, 6)
        assert.equal(r.total, r.passed)
        assert.equal(r.ruleRev, baseRule + 1)
        assert.equal(r.replay.uploaded.compared, 8)
        assert.equal(p.body.value.routes.find((t) => t.node === 'R12').thresholdFen, limit * 100)
        console.log(
          'Verified',
          d.verified,
          'model',
          p.body.receipts.at(-1).model,
          'terms',
          d.semantic.terms,
          'fields',
          d.semantic.columns,
          'tests',
          r.total,
          'proofs',
          r.proofs.length,
          'history',
          r.replay.history.compared,
          'changes',
          r.replay.uploaded.changed,
          r.replay.history.changed,
        )
        console.log('Completion unread', unread)
        await panel.locator('.cc-run summary').click()
        await capture('ready')
        assert.equal((await rules()).active, baseRule)
        if (process.argv.includes('--review')) {
          await fire('submit', '提交审核')
          p = await read()
        }
      }
      if (process.argv.includes('--review') || process.argv.includes('--outcome')) {
        if (p.stage === 'pending') {
          await request('center/review', { ...ref(p), accept: true, note: '作者自审应拒绝' }, 403)
          await request('center/publish', ref(p), 409)
          await login('reviewer')
          await focus(p)
          await request('center/orchestrate', ref(p), 403)
          await label('审核意见').fill(
            '隔离演练分岗审核，已核对三个节点的双入口、' + limit + ' 元分摊上限及回放差异。',
          )
          await fire('review', '审核通过')
          await login('owner')
          p = await read()
          await focus(p)
        }
        if (p.stage === 'approved') {
          assert.ok(p.reviewer && p.reviewer !== p.author)
          await fire('publish', '发布整套配置')
          p = await read()
        }
        assert.equal(p.stage, 'published')
        const { active, version } = await rules()
        assert.equal(active, baseRule + 1)
        assert.equal(active, p.body.report.ruleRev)
        assert.equal(version.reviewer, p.reviewer)
        assert.equal(version.author, p.author)
        const after = await state()
        const plans = {
          workflow: after.integration.version,
          model: after.space.model_rev,
          rev: active,
          report: version.report,
          policies: version.program.filter((t) => t.binding?.recovery),
        }
        assert.equal(plans.policies.length, 3)
        if (!process.argv.includes('--outcome'))
          await writeFile('.local/' + group + '-plans.json', JSON.stringify(plans))
        await panel.getByText(/配置已生效/).waitFor()
        if (process.argv.includes('--outcome')) {
          const result = await fire('outcome', '核对发布后签收')
          assert.deepEqual(result, {
            native: 4,
            agent: 4,
            pairs: 4,
            differences: 0,
            unbalanced: 0,
            calls: notices ? 100 : 108,
            recalculations: 18,
          })
          await panel.getByText(/同场景配对/).waitFor()
          await capture('signed')
          console.log('Verified signed pairs', result)
          if (notices) {
            await page.getByLabel('后台任务', { exact: true }).click()
            await page.getByRole('button', { name: '通知与授权', exact: true }).click()
            const settings = page.getByRole('dialog', { name: '通知与授权' })
            assert.ok(await settings.getByLabel('接收私聊与追问').isChecked())
            await settings.getByText('仅本机演练', { exact: true }).waitFor()
            await capture('settings')
            await settings.getByRole('button', { name: '投递记录' }).click()
            await settings.getByText(/最近 .* 次投递/).waitFor()
            await capture('receipts')
            while (
              (await settings.getByRole('button', { name: '下一页' }).isEnabled()) &&
              !(await settings.getByText('已回复').count())
            )
              await settings.getByRole('button', { name: '下一页' }).click()
            await settings.getByText('已回复').first().waitFor()
            await page.keyboard.press('Escape')
          }
        } else await capture('published')
        console.log('Published in pilot', active)
      }
    } else if (process.argv.includes('--watch')) {
      const label = panel.locator('.job-track [role=status] strong')
      const start = await label.innerText()
      const event = page.waitForEvent('request', {
        predicate: (r) => r.url().includes('/api/center/job?'),
        timeout: 95000,
      })
      await page.waitForFunction(
        (t) => document.querySelector('.job-track [role=status] strong')?.innerText !== t,
        start,
        { timeout: 95000 },
      )
      await event
      console.log('Progress in browser', start, '→', await label.innerText())
      await capture('running')
    } else await capture('running')
    assert.deepEqual(errors, [])
  }
} finally {
  await browser.close()
}

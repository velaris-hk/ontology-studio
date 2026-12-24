import { openPilot } from './center-pilot.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
const group = 'insights18'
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
  let p = existsSync(key) ? await read() : null

  const scan = () => request('center/insights', { localOnly: true })
  if (process.argv.includes('--outcome')) {
    assert.equal(p?.stage, 'published')
    const report = await scan()
    assert.equal(report.ruleRev, 11)
    const { id, ...result } = report.outcome
    assert.equal(p.id, id)
    assert.deepEqual(result, {
      previous: 10,
      native: 4,
      agent: 4,
      comparable: 8,
      newChecks: 4,
      changed: 4,
      absolute: 2000,
    })
    await request('center/adopt', { stamp: p.body.insight.stamp, option: 'both' }, 409)
    await button('查看业务洞察').click()
    await panel
      .locator('[aria-label="发布后跟踪"]')
      .getByText(/¥20.00/)
      .waitFor()
    await panel.getByText(/AI 推测/).waitFor({ timeout: 95000 })
    await capture('followup')
    await button('查看已发布方案').click()
    await panel.getByText(/配置已生效/).waitFor()
    assert.equal(await label('配置方案').inputValue(), id)
    await writeFile('.local/' + group + '-outcome.json', JSON.stringify(result, null, 2) + '\n')
    console.log('Verified post-publication comparison', result)
    assert.deepEqual(errors, [])
  } else {
    if (!p) {
      assert.equal((await rules()).active, 10)
      assert.equal(
        initial.runs.some((r) => ['running', 'waiting'].includes(r.state)),
        false,
      )
      const start = await scan()
      const { stats, options, money, total } = start.metrics
      assert.equal(total, 48)
      assert.equal(stats.length, 3)
      assert.ok(
        stats.every(
          (t) => t.compared === t.visited && t.high && t.review.rework && t.byEntry.every((x) => x.needs > 0),
        ),
      )
      const both = options.find((t) => t.key === 'both')
      console.log({ total, money, both })
      assert.ok(
        both && both.covered > 0 && both.coveredFen > 0 && both.extraReviews === 24 && both.waitMinutes > 0,
      )
      assert.equal(both.previous.rev, 9)
      assert.equal(both.previous.cap, 1000)
      const expected = [
        ['O04', 3],
        ['O09', 10],
        ['R12', 10],
      ]
      assert.deepEqual(
        both.changes.filter((x) => x.kind === 'feed').map((t) => [t.node, t.every]),
        expected,
      )
      await button('查看业务洞察').waitFor({ timeout: 95000 })
      await capture('home')
      await button('查看业务洞察').click()
      await panel.locator('.ins-advice').waitFor({ timeout: 95000 })
      await button('加强成本复核').click()
      assert.ok((await panel.locator('.estimated').innerText()).includes('次复核'))
      await button('组合方案').click()
      await capture('analysis')
      for (const area of ['规则冲突', '审核瓶颈', '经营贡献']) {
        const target = panel
          .locator('.observations details')
          .filter({ has: page.locator('summary', { hasText: area }) })
          .first()
        await target.locator('summary').click()
        assert.ok(await target.evaluate((t) => t.open))
      }
      await capture('detail')
      await request('center/adopt', { stamp: '0'.repeat(64), option: 'both' }, 409)
      await request('center/adopt', { stamp: start.stamp, option: 'both', changes: [] }, 400)
      const created = await fire('adopt', '确认并模拟')
      assert.equal(created.stage, 'draft')
      assert.equal((await request('center/adopt', { stamp: start.stamp, option: 'both' })).id, created.id)
      p = await read()
    } else await focus(p)
    const { insight, receipts, report: r } = p.body
    const { history } = r.replay
    assert.ok(insight.advice.receipt.model && receipts.length === 1)
    assert.equal(insight.option.key, 'both')
    assert.equal(p.body.differences.length, 4)
    assert.equal(r.ruleRev, 11)
    assert.ok(r.total === 47 && r.passed === 47 && r.proofs.length === 6)
    assert.ok(r.routes.length === 3 && r.routes.every((t) => t.demo && !t.created))
    assert.equal(history.total, 48)
    assert.equal(history.changed, history.byNode.find((t) => t.node === 'R12').added)
    assert.equal(history.changed, 16)
    if (p.stage === 'draft') {
      assert.equal((await scan()).stamp, insight.stamp)
      await request('center/simulate', ref(p), 409)
      await capture('preview')
      await fire('submit', '提交审核')
      p = await read()
      assert.equal(p.stage, 'pending')
    }
    if (p.stage === 'pending') {
      assert.equal((await rules()).active, 10)
      await request('center/review', { ...ref(p), accept: true, note: '作者自审应拒绝' }, 403)
      await request('center/publish', ref(p), 409)
      await capture('pending')
      await login('reviewer')
      await focus(p)
      await request('center/insights', {}, 403)
      await request('center/adopt', { stamp: insight.stamp, option: 'both' }, 403)
      await label('审核意见').fill('仅限隔离演练。核对三处周期和分摊上限，检查双入口回放差异。')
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
    assert.equal(active, 11)
    assert.equal(active, r.ruleRev)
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
    await panel.getByText(/配置已生效/).waitFor()
    await capture('published')

    assert.deepEqual(errors, [])
    assert.equal((await scan()).ruleRev, 11)
    const afterRead = await request('center/converse', {
      text: '查询退货物流、退款到账、成本分摊的双入口审核岗位、验真连接同步频率及未分摊上限。',
    })
    for (const [node, minutes] of [
      ['O04', 3],
      ['O09', 10],
      ['R12', 10],
    ])
      assert.ok(
        afterRead.reading.rows.some((t) => t.node === node && t.value.includes('每 ' + minutes + ' 分钟')),
      )
    assert.ok(afterRead.reading.rows.some((t) => t.node === 'R12' && t.value.includes('上限 10 元')))
    await writeFile(
      '.local/' + group + '-accepted.json',
      JSON.stringify(
        { insight, receipts, report: r, stage: p.stage, independent: p.reviewer !== p.author },
        null,
        2,
      ),
    )
    await writeFile('.local/' + group + '-plans.json', JSON.stringify(plans, null, 2) + '\n')
    console.log({
      active,
      stage: p.stage,
      passed: r.passed,
      proofs: r.proofs.length,
      compared: history.compared,
      changed: history.changed,
    })
  }
} finally {
  await browser.close()
}

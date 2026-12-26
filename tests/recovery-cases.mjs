// Runs only against the synthetic lab. Preserve posted case IDs before moving any gate.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { reviewFixture } from './reviewer.mjs'
const url = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
import { assignment } from './org-fixture.mjs'
const guided = process.argv.includes('--guided')
const insights = process.argv.includes('--insights')
import {optimize,allocated,stage,firstPass,impact,impactPrefix,afterImpact,edition,returnNote,revisedText} from './impact-fixture.mjs'
import {round,lines} from './trial-fixture.mjs'
const revised = impact || process.argv.includes('--revised')
const governance = revised || process.argv.includes('--governance')
const knowledge = governance || process.argv.includes('--knowledge')
const founder = knowledge || process.argv.includes('--founder')
const foundry = founder || process.argv.includes('--foundry')
const notices = foundry || process.argv.includes('--notifications')
const orchestration = notices || process.argv.includes('--orchestration')
const background = process.argv.includes('--jobs')
const center = background || insights || guided || process.argv.includes('--center')
const studio = process.argv.includes('--studio')
const implementation = orchestration || studio || process.argv.includes('--implementation')
const access = implementation || center || process.argv.includes('--access')
const org = access || process.argv.includes('--org')
const dispatch = process.argv.includes('--dispatch')
const ops = org || dispatch || process.argv.includes('--ops')
const feed = ops || process.argv.includes('--feeds')
const policy = feed || process.argv.includes('--policy')
const proof = policy || process.argv.includes('--vouchers')
const prefix = impact ? '.local/' + impactPrefix : revised ? '.local/edition27-' : governance ? '.local/governance27-' : knowledge ? '.local/knowledge26-' : founder ? '.local/founder24-' : foundry ? '.local/foundry23-' : notices ? '.local/jobs22-' : background ? '.local/jobs21-' : orchestration ? '.local/orchestration20-' : insights
  ? '.local/insights18-'
  : studio
    ? '.local/studio17-'
    : guided
      ? '.local/guided-'
      : implementation
        ? '.local/implementation-'
        : center
          ? '.local/center-'
          : access
            ? '.local/iam-'
            : org
              ? '.local/org-'
              : dispatch
                ? '.local/dispatch-'
                : ops
                  ? '.local/ops-'
                  : feed
                    ? '.local/feeds-'
                    : policy
                      ? '.local/policy-'
                      : proof
                        ? '.local/voucher-'
                        : '.local/'
const plans = JSON.parse(
  await readFile(ops && !implementation && !center ? '.local/feeds-plans.json' : founder ? '.local/foundry23-plans.json' : prefix + 'plans.json'),
)
const chain = process.argv.includes('--chain')
const path = prefix + (chain ? 'chain-lab.json' : 'recovery-lab.json')
const journal = existsSync(path) ? JSON.parse(await readFile(path)) : { rules: plans.rev, items: [] }
assert.equal(journal.rules, plans.rev)
const save = () => writeFile(path, JSON.stringify(journal, null, 2) + '\n')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
})
const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1460, height: 1070 } })
const p = await context.newPage()
p.setDefaultTimeout(12500)
const issues = []
p.on('pageerror', (e) => issues.push(e.message))
const get = async (path = 'state') => (await p.request.get(url + '/api/' + path + '?space=haohu')).json()
const api = async (path, data, status = 200) => {
  if (!path) return get()
  const res = await p.request.post(url + path + '?space=haohu', {
    headers: { origin: url },
    data,
    timeout: 165000,
  })
  const out = await res.json()
  assert.equal(res.status(), status, path + ' ' + (out.error ?? res.status()))
  return out
}
const button = (name) => p.getByRole('button', { name, exact: true })
const label = (name) => p.getByLabel(name, { exact: true })
const role = async (name) => {
  if (access && name === 'owner') name = 'operator'
  if ((await label('切换演练身份').inputValue()) === name) return
  await label('切换演练身份').selectOption(name)
  await p.waitForFunction((v) => document.querySelector('[aria-label="切换演练身份"]').value === v, name)
  await p.locator('.app[aria-busy=false]').waitFor()
}
const snap = async (name) => {
  await p.waitForTimeout(230)
  await p.screenshot({
    path:
      '.local/screens/' +
      (impact ? impactPrefix : revised ? 'edition27-' : governance ? 'governance27-' : knowledge ? 'knowledge26-' : founder ? 'founder24-' : foundry ? 'foundry23-' : notices ? 'jobs22-case-' : background ? 'jobs21-case-' : orchestration ? 'orchestration20-case-' : insights
        ? 'insights18-case-'
        : studio
          ? 'studio17-case-'
          : guided
            ? 'guided-case-'
            : implementation
              ? 'implementation-case-'
              : center
                ? 'center-case-'
                : access
                  ? 'iam-'
                  : ops
                    ? 'v10-'
                    : feed
                      ? 'v9-'
                      : policy
                        ? 'v8-'
                        : proof
                          ? 'proof-'
                          : 'case-') +
      name +
      '.png',
    fullPage: true,
  })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
}
const perform = async (name, path) => {
  const response = p.waitForResponse(
    (r) => r.url().includes('/api/supplements/' + path) && r.request().method() === 'POST',
    { timeout: 166000 },
  )
  await button(name).click()
  const res = await response,
    out = await res.json()
  assert.ok(res.ok(), out.error)
  await p.locator('.app[aria-busy=false]').waitFor({ timeout: 20000 })
  return { input: res.request().postDataJSON(), out }
}
const show = async (item) => {
  const link = url + '/?case=' + item.caseId + '#runs'
  if (p.url() === link) await p.reload()
  else await p.goto(link)
  await p.locator('.meta').filter({ hasText: item.caseId }).waitFor()
}
async function start(entry, scenario, node) {
  let item = journal.items.find((x) => x.entry === entry && x.node === node)
  if (!item) {
    item = { entry, scenario, node, requestKey: randomUUID(), events: [] }
    journal.items.push(item)
    await save()
  }
  if (item.id) return item
  if (entry === 'native' && !item.caseId) {
    const native = await context.newPage()
    const ticket = await api('/api/native/prepare', { scenario })
    await native.goto(ticket.url, { waitUntil: 'domcontentloaded', timeout: 50000 })
    await native.getByRole('button', { name: '发起新流程' }).first().click()
    await native.locator('textarea').first().fill(ticket.line)
    const posted = native.waitForResponse(
      (r) => r.url().includes('/actions/flow-start') && r.request().method() === 'POST',
    )
    await native.getByRole('button', { name: '确认发起' }).click()
    const res = await posted,
      body = await res.json()
    assert.ok(res.ok())
    item.caseId = (body.data ?? body).case.id
    item.ticket = ticket.token
    await save()
    await native.close()
  }
  const input = { entry, scenario, ticket: item.ticket, requestKey: item.requestKey }
  const out = await api('/api/runs', input)
  const run = (await get()).runs.find((t) => t.id === out.id)
  assert.ok(
    run.case_id && run.rule_rev === plans.rev && run.source_mode === 'synthetic',
    run.error || 'missing case',
  )
  if (knowledge) {
    const hint = run.guidance?.find(t => t.evidence.includes(scenario))
    assert.ok(hint && hint.revision === (impact ? edition(node,hint.arm)+1 : revised && node==='R12'?3:2), 'Unexpected reviewed guidance at case start')
    if(revised&&node==='R12')assert.match(hint.guidance,/跨期分摊先核对/)
    if(optimize) {
      if(allocated(node)) assert.ok(['control','variant'].includes(hint.arm)&&hint.phase===stage(node))
      else assert.ok(!hint.arm)
    }
    if(round){
      assert.ok(['control','variant'].includes(hint.arm)&&hint.phase===1,'Expected an allocated trial arm')
      assert.equal(hint.guidance.includes(lines[node]),hint.arm==='variant')
      console.log('PASS allocated',entry,node,hint.arm)
    }
    item.knowledge = { id: hint.id, revision: hint.revision,...(allocated(node)?{arm:hint.arm}:{}) }
  }
  if (item.caseId) assert.equal(item.caseId, run.case_id)
  item.caseId = run.case_id
  item.id = out.id
  delete item.ticket
  await save()
  assert.ok((await api('/api/runs', input)).replay)
  return item
}
try {
  const info = await get()
  const { active, version } = await get('rules/state')
  assert.ok(
    info.integration.online &&
      info.integration.name === '皓湖电商 · 本体隔离联调' &&
      (await get('health')).local,
  )
  assert.ok(
    active === plans.rev &&
      version.publish_note.includes(
        center || implementation
          ? version.publish_note.startsWith('本体工作室')
            ? '本体工作室'
            : 'AI 配置中心'
          : feed
            ? '合成验真连接'
            : policy
              ? '合成自定义凭证配置'
              : proof
                ? '合成凭证验真演练'
                : '合成三节点补证演练',
      ),
  )
  if (access) {
    assert.equal(info.access.mode, 'local_implicit')
    await p.goto(url + '/#runs')
    await role('operator')
    const profile = await get()
    assert.equal(profile.access.current.key, 'operator')
    if (knowledge) {
      const desk = await api('/api/workspace', { action: 'status' })
      for (const scenario of ['D1011-L1','D1010-L1','D1012-L1']) {
        const item=desk.memory?.items.find(r => r.state === 'published' && r.scenario === scenario)
        assert.ok(item)
        if(!journal.items.length)assert.equal(item.revision,optimize?edition({'D1011-L1':'O04','D1010-L1':'O09','D1012-L1':'R12'}[scenario])+1:(revised&&scenario==='D1012-L1'?3:2)+Number(afterImpact))
        if(afterImpact)assert.ok(item.guidance.includes(revisedText({'D1011-L1':'O04','D1010-L1':'O09','D1012-L1':'R12'}[scenario])))
        if(revised&&scenario==='D1012-L1')assert.match(item.guidance,/跨期分摊先核对/)
      }
    }
    assert.deepEqual(profile.scenarios.map((s) => s.code).sort(), [
      'D1010-L1',
      'D1011-L1',
      'D1012-L1',
      'D1013-L1',
    ])
    await api('/api/runs', { entry: 'agent', scenario: 'D1008-L1', requestKey: randomUUID() }, 403)
    await api('/api/native/prepare', { scenario: 'D1008-L1' }, 403)
  }
  if (proof) {
    assert.ok(
      plans.policies.length === 3 &&
        plans.policies.every((t) => t.binding.recovery.verification === 'required'),
    )
    for (const entry of ['native', 'agent']) {
      if (chain) await runProof(entry, 'D1013-L1', 'chain')
      else
        for (const [node, scenario] of [
          ['O04', 'D1011-L1'],
          ['O09', 'D1010-L1'],
          ['R12', 'D1012-L1'],
        ])
          await runProof(entry, scenario, node)
    }
  } else if (chain) for (const entry of ['native', 'agent']) await chainCase(entry)
  else
    for (const entry of ['native', 'agent'])
      for (const [node, scenario, post] of [
        ['O04', 'D1011-L1', 'logistics'],
        ['O09', 'D1010-L1', 'care'],
        ['R12', 'D1012-L1', 'finance'],
      ]) {
        const item = await start(entry, scenario, node)
        const current = async () => (await get()).runs.find((t) => t.id === item.id)
        let r = await reviewFixture(api, item)
        console.log(entry, node, item.caseId, r.state, r.current_step, r.error)
        if (r.state === 'accepted') {
          assert.equal(r.summary.contribution, node === 'R12' ? 24500 : 25000)
          assert.deepEqual(
            r.recalculations.map((t) => t.step),
            r.recovery.plan.targets,
          )
          await show(item)
          await p.locator('.math summary').click()
          await snap(entry + '-' + node + '-done')
          continue
        }
        assert.ok(
          r.state === 'need' && r.current_step === node && r.resumable && r.recovery.plan.reviewer === post,
        )
        if (!item.before) {
          item.before = {
            step: node,
            rev: r.external_rev,
            calls: r.calls.map((t) => t.id),
            actions: r.steps.map((t) => t.action),
          }
          await save()
        }
        await show(item)
        for (let i = r.supplements.filter((t) => t.state !== 'pending').length; i < 3; i++) {
          r = await current()
          assert.ok(
            r.resumable && r.state === 'need' && r.external_rev === item.before.rev && r.summary === null,
          )
          assert.ok(
            r.supplements.every((t) => t.voucher.startsWith('LAB-') && t.evidence.startsWith('合成演练')),
          )
          const ctx = { id: r.id, caseId: r.case_id, rev: r.external_rev, attempt: r.attempt }
          let sub = r.supplements.find((t) => t.state === 'pending')
          if (!sub) {
            await button('填入合成样例').click()
            if (i === 1) {
              if (node === 'O04') await label('补证 ReturnParcel.matched').selectOption('否')
              if (node === 'O09') await label('补证 Receipt.paidBack').fill('179.98')
              if (node === 'R12') await label('补证 Allocation.estimate').selectOption('是')
            }
            if (i === 2) await snap(entry + '-' + node + '-form')
            const { input, out } = await perform('提交补证', 'submit')
            assert.equal(out.state, 'pending')
            assert.ok((await api('/api/supplements/submit', input)).replay)
            const alter = (materials) =>
              api('/api/supplements/submit', { ...input, requestKey: randomUUID(), materials }, 400)
            await alter({ ...input.materials, documents: [] })
            await alter({ ...input.materials, values: { ...input.materials.values, 'Approval.cap': 100000 } })
            if (node === 'R12')
              await alter({
                ...input.materials,
                values: { ...input.materials.values, 'Allocation.variable': 100000 },
              })
            await api('/api/supplements/submit', { ...input, requestKey: randomUUID() }, 409)
            sub = (await current()).supplements.at(-1)
          }
          const vote = { ...ctx, proposal: sub.id, accept: true, note: '合成演练材料复核' }
          await api('/api/supplements/review', vote, 403)
          await role(post === 'ops' ? 'care' : 'ops')
          await api('/api/supplements/review', vote, 403)
          await role(post)
          await p.locator('.meta').filter({ hasText: item.caseId }).waitFor()
          await api('/api/supplements/review', { ...vote, caseId: randomUUID() }, 409)
          await label('补证审核意见').fill(
            i === 0 ? '本机自动化演练驳回，待补充凭证' : '本机自动化演练，岗位复核合成材料',
          )
          if (i === 2) await snap(entry + '-' + node + '-review')
          const { input } = await perform(i === 0 ? '驳回补证' : '复核并自动续办', 'review')
          await api('/api/supplements/review', input, 409)
          r = await current()
          console.log(
            '  ',
            i,
            post,
            r?.id,
            r?.state,
            r?.attempt,
            r?.current_step,
            r?.error,
            r?.summary?.contribution,
          )
          assert.ok(r && r.id === item.id && r.case_id === item.caseId)
          item.events.push({
            state: r.state,
            rev: r.external_rev,
            step: r.current_step,
            attempt: r.attempt,
            calls: r.calls.length,
            summary: r.summary,
          })
          await save()
          assert.equal(r.attempt, i)
          if (i < 2) {
            assert.equal(r.state, 'need')
            assert.equal(r.external_rev, item.before.rev)
            assert.equal(r.summary, null)
            assert.equal(r.recalculations.length, 0)
            if (i === 1) await snap(entry + '-' + node + '-hold')
          } else if (node === 'O04') {
            assert.ok(r.state === 'waiting' && r.pending.code === 'O04')
            assert.equal(r.external_rev, item.before.rev)
          } else assert.equal(r.state, 'accepted')
          await role('owner')
        }
        r = await reviewFixture(api, item)
        assert.equal(r.state, 'accepted', r.error || r.state)
        assert.equal(r.summary.contribution, node === 'R12' ? 24500 : 25000)
        assert.deepEqual(
          r.recalculations.map((t) => t.step),
          r.recovery.plan.targets,
        )
        await show(item)
        await p.locator('.math summary').click()
        await snap(entry + '-' + node + '-done')
        if (node === 'R12') {
          await p.setViewportSize({ width: 390, height: 850 })
          await snap(entry + '-mobile')
          await p.setViewportSize({ width: 1460, height: 1070 })
        }
      }
  assert.deepEqual(issues, [])
  console.log(chain ? 'PASS two multi-node cases' : 'PASS six original cases')
} catch (e) {
  console.log(
    issues,
    (
      await p
        .locator('body')
        .innerText()
        .catch(() => '')
    ).slice(-450),
  )
  await p.screenshot({
    path:
      '.local/screens/' +
      (impact ? impactPrefix : founder ? 'founder24-' : foundry ? 'foundry23-' : notices ? 'jobs22-' : background ? 'jobs21-' : orchestration ? 'orchestration20-' : ops ? 'v10-' : feed ? 'v9-' : policy ? 'v8-' : proof ? 'proof-' : 'case-') +
      'error.png',
    fullPage: true,
  })
  throw e
} finally {
  await browser.close()
}

async function chainCase(entry) {
  const item = await start(entry, 'D1013-L1', 'chain')
  const current = async () => (await get()).runs.find((t) => t.id === item.id)
  const nodes = ['O04', 'O09', 'R12']
  let r = await reviewFixture(api, item)
  for (let n = r.attempt; n < nodes.length; n++) {
    const node = nodes[n]
    console.log(entry, node, r.state, r.current_step, r.error, r.external_rev)
    assert.equal(r.current_step, node, r.error ?? undefined)
    assert.ok(r.state === 'need' && r.recovery.node === node && r.case_id === item.caseId && r.summary === null)
    const reviewer = ['logistics', 'care', 'finance'][n]
    assert.equal(r.recovery.plan.reviewer, reviewer)
    await show(item)
    if (!r.supplements.some((t) => t.state === 'pending')) {
      await button('填入合成样例').click()
      await perform('提交补证', 'submit')
    }
    const sub = (await current()).supplements.at(-1)
    assert.ok(
      sub.node === node &&
        sub.voucher.startsWith('LAB-') &&
        sub.evidence.startsWith('合成演练') &&
        sub.state === 'pending',
    )
    if (n > 0) {
      await role(['logistics', 'care'][n - 1])
      await api(
        '/api/supplements/review',
        {
          id: r.id,
          caseId: r.case_id,
          rev: r.external_rev,
          attempt: r.attempt,
          proposal: sub.id,
          accept: true,
          note: '测试上一审核岗无权复核',
        },
        403,
      )
    }
    await role(reviewer)
    await label('补证审核意见').fill('本机自动化演练，连续补证仅审批当前节点')
    await perform('复核并自动续办', 'review')
    await role('owner')
    const after = await current()
    assert.ok(after.case_id === item.caseId && after.attempt === n + 1)
    item.events.push({
      node,
      reviewer,
      rev: r.external_rev,
      attempt: after.attempt,
      next: after.current_step,
      state: after.state,
    })
    await save()
    r = await reviewFixture(api, item)
  }
  assert.equal(r.state, 'accepted', r.error ?? undefined)
  assert.equal(r.summary.contribution, 24500)
  assert.deepEqual(
    r.recalculations.map((t) => [t.step, t.triggers.length]),
    [
      ['R02', 1],
      ['R10', 2],
      ['R12', 3],
    ],
  )
  await show(item)
  await p.locator('.math summary').click()
  await snap(entry + '-chain')
  console.log(entry, item.caseId, r.state, r.external_rev, r.summary.contribution)
}

async function runProof(entry, scenario, stage) {
  const item = await start(entry, scenario, stage)
  const current = async () => (await get()).runs.find((t) => t.id === item.id)
  let r = await reviewFixture(api, item)
  if (governance) {
    const adopted = revised || !(entry === 'agent' && stage === 'R12')
    const hint=()=>r.guidance.find(t=>t.id===item.knowledge.id)
    if(hint().adopted===null){
      assert.ok(hint().canRespond && r.state==='need')
      await show(item)
      const card=p.locator('.ws-run-note').filter({hasText:hint().title})
      await card.locator('summary').click()
      if(!adopted){
        await card.getByRole('button',{name:'未采纳',exact:true}).click()
        await card.getByLabel('未采纳的原因').fill('演练：缺少跨期分摊时应核对的月份说明')
      }
      const done=p.waitForResponse(x=>x.url().includes('/api/knowledge/feedback'))
      await card.getByRole('button',{name:adopted?'本案采纳':'确认未采纳',exact:true}).click()
      const response=await done
      assert.equal(response.status(),200,(await response.json()).error)
      await p.locator('.app[aria-busy=false]').waitFor()
      const request=response.request().postDataJSON()
      await api('/api/knowledge/feedback',request)
      await api('/api/knowledge/feedback',{...request,adopted:!adopted,reason:'不允许事后更改'},409)
      r=await current()
    }
    assert.equal(hint().adopted,adopted)
    item.adopted=adopted
    await save()
    console.log('PASS case feedback',entry,stage,adopted)
  }
  const nodes = chain ? ['O04', 'O09', 'R12'] : center && stage !== 'R12' ? [stage, 'R12'] : [stage]
  for (let n = r.attempt; n < nodes.length; n++) {
    const node = nodes[n],
      post = org ? assignment(node, entry).reviewer : { O04: 'logistics', O09: 'care', R12: 'finance' }[node]
    const file = scenario + '-' + entry + '-' + node + '.' + { O04: 'png', O09: 'pdf', R12: 'xlsx' }[node]
    const dir =
        policy && node === 'R12' && scenario !== 'D1013-L1' ? 'examples/verification/' : 'examples/vouchers/',
      bytes = await readFile(dir + file)
    const ctx = { id: item.id, caseId: item.caseId, rev: r.external_rev, attempt: n }
    const tag = entry + '-' + stage + (chain || n > 0 ? '-' + node : '')
    console.log(tag, item.caseId, r.current_step, r.state, r.error)
    assert.ok(
      r.state === 'need' &&
        r.current_step === node &&
        r.resumable &&
        r.recovery.plan.reviewer === post &&
        r.recovery.plan.verification === 'required',
    )
    if (!item.before) {
      item.before = {
        step: node,
        rev: r.external_rev,
        calls: r.calls.map((t) => t.id),
        actions: r.steps.map((t) => t.action),
      }
      await save()
    }
    await show(item)
    const straight=firstPass(node,item.knowledge.arm)
    for (
      let i = r.supplements.filter((t) => t.node === node && t.state === 'rejected').length;
      i < (chain || n > 0 || straight ? 1 : 2);
      i++
    ) {
      const reject = !straight && !chain && n === 0 && i === 0
      let sub = (await current()).supplements.find((t) => t.state === 'pending')
      if (!sub) {
        const upload = async (from) => {
          const response = p.waitForResponse((x) => x.url().includes('/api/vouchers/inspect'), {
            timeout: 35000,
          })
          if (from) await label('选择补证文件').setInputFiles(from)
          else await button('载入合成凭证').click()
          const res = await response,
            report = await res.json()
          assert.equal(res.status(), 200, report.error)
          await p.locator('.vc-form .vc-report').waitFor()
          return report
        }
        if (reject) {
          let hold = policy && (await current()).proofIssues.find((t) => !t.resolved_at && t.action === 'hold')
          if (!hold && !(policy && (await current()).proofIssues.some((t) => t.node === node))) {
            const bad = await upload(dir + file.replace(entry, entry === 'native' ? 'agent' : 'native'))
            assert.ok(!bad.id && !bad.verified && bad.checks.some((t) => !t.ok))
            assert.equal(await button('提交补证').count(), 0)
            if (entry === 'native') await snap(tag + '-conflict')
            if (policy) assert.equal(bad.exception.action, { O04: 'hold', O09: 'track', R12: 'retry' }[node])
          }
          if (policy && node === 'O04' && (await current()).proofIssues.some((t) => !t.resolved_at)) {
            hold = (await current()).proofIssues.find((t) => !t.resolved_at && t.action === 'hold')
            assert.ok(hold && hold.category === 'source' && hold.review_post === post)
            await api('/api/vouchers/inspect', { ...ctx, name: file, base64: bytes.toString('base64') }, 409)
            const resolution = { ...ctx, issue: hold.id, note: '模拟复核后退回重交' }
            await api('/api/vouchers/resolve', resolution, 403)
            await role(post === 'ops' ? 'care' : 'ops')
            await api('/api/vouchers/resolve', resolution, 403)
            await role(post)
            await label('异常处理意见').fill('本机演练，核对签发记录后退回重新补交。')
            await snap(tag + '-hold')
            const response = p.waitForResponse((x) => x.url().includes('/api/vouchers/resolve'))
            await button('退回重新补交').click()
            assert.ok((await response).ok())
            await p.locator('.app[aria-busy=false]').waitFor()
            await api('/api/vouchers/resolve', resolution, 409)
            await role('owner')
            await show(item)
            const reset = await current()
            assert.ok(
              reset.state === 'need' && reset.attempt === 0 && reset.external_rev === ctx.rev && !reset.summary,
            )
          }
          await api(
            '/api/vouchers/inspect',
            { ...ctx, name: file, base64: Buffer.from('invalid format').toString('base64') },
            415,
          )
          const stale = { ...ctx, rev: ctx.rev + 1, name: file, base64: bytes.toString('base64') }
          await api('/api/vouchers/inspect', stale, 409)
        }
        const report = await upload(chain ? null : dir + file)
        assert.ok(report.id && report.verified && report.checks.every((t) => t.ok), JSON.stringify(report))
        if (policy) {
          assert.equal(report.template, r.recovery.plan.policy.name)
          assert.ok(report.comparisons.length > 0 && report.comparisons.every((t) => t.ok))
        }
        const input = {
          ...ctx,
          node,
          requestKey: randomUUID(),
          evidence: '合成演练材料验真',
          materials: report.materials,
        }
        await api('/api/supplements/submit', input, 400)
        await api('/api/supplements/submit', { ...input, fileId: randomUUID() }, 409)
        const documents = ['WRONG', input.materials.documents[1]]
        await api(
          '/api/supplements/submit',
          { ...input, fileId: report.id, materials: { ...input.materials, documents } },
          409,
        )
        if (!reject) {
          await snap(tag + '-form')
          if (entry === 'native' && !chain) {
            for (const width of [390, 768, 1280]) {
              await p.setViewportSize({ width, height: 940 })
              await snap(tag + '-' + width)
            }
            await p.setViewportSize({ width: 1460, height: 1070 })
          }
        }
        const submitted = await perform('提交补证', 'submit')
        assert.equal(submitted.out.state, 'pending')
        assert.ok((await api('/api/supplements/submit', submitted.input)).replay)
        await api('/api/supplements/submit', { ...submitted.input, fileId: randomUUID() }, 409)
        sub = (await current()).supplements.at(-1)
      }
      assert.ok(sub.state === 'pending' && sub.proof.verified && sub.proof.name === file)
      const vote = { ...ctx, proposal: sub.id, accept: true, note: '合成演练材料复核' }
      const fileUrl = url + '/api/vouchers/file?space=haohu&id=' + sub.proof.id
      await api('/api/supplements/review', vote, 403)
      await role(post === 'ops' ? 'care' : 'ops')
      await api('/api/supplements/review', vote, 403)
      assert.equal((await p.request.get(fileUrl)).status(), 403)
      assert.equal((await p.request.get(fileUrl.replace('/file?', '/preview?'))).status(), 403)
      await role(post)
      await p.locator('.meta').filter({ hasText: item.caseId }).waitFor()
      const download = await p.request.get(fileUrl)
      assert.ok(download.ok() && bytes.equals(await download.body()))
      assert.ok(/attachment/.test(download.headers()['content-disposition']))
      await p.locator('details.rc-list[open] .vc-report').first().waitFor()
      await label('补证审核意见').fill(
        reject ? (impact ? returnNote(node) : '本机模拟驳回，复核退回补交。') : '本机自动化复核，核对合成原件、签发摘要和原案差异。',
      )
      if (!reject) {
        const report = p.locator('details.rc-list[open] .vc-report').last()
        await report.getByRole('button', { name: '预览原件' }).click()
        if (node === 'R12') await report.getByRole('table', { name: '原工作表内容' }).waitFor()
        else await p.waitForFunction(() => document.querySelector('.vc-preview img')?.naturalWidth > 0)
        await report.screenshot({
          path:
            '.local/screens/' +
            (impact ? impactPrefix : founder ? 'founder24-' : foundry ? 'foundry23-' : notices ? 'jobs22-' : background ? 'jobs21-' : orchestration ? 'orchestration20-' : ops ? 'v10-' : feed ? 'v9-' : policy ? 'v8-' : 'proof-') +
            tag +
            '-comparison.png',
        })
        await snap(tag + '-review')
      }
      const { input } = await perform(reject ? '驳回补证' : '复核并自动续办', 'review')
      await api('/api/supplements/review', input, 409)
      await role('owner')
      const after = await current()
      assert.ok(
        after.case_id === item.caseId && after.attempt === n + (reject ? 0 : 1),
        after.error || 'wrong attempt',
      )
      item.events.push({
        node,
        post,
        rev: after.external_rev,
        state: after.state,
        attempt: after.attempt,
        summary: after.summary,
        calls: after.calls.length,
      })
      await save()
      if (reject) {
        assert.ok(
          after.state === 'need' &&
            after.external_rev === ctx.rev &&
            !after.summary &&
            !after.recalculations.length,
        )
        await show(item)
      } else if (node === 'O04') assert.ok(after.state === 'waiting' && after.pending.code === 'O04')
    }
    r = await reviewFixture(api, item)
  }
  assert.equal(r.state, 'accepted', r.error || r.state)
  assert.equal(r.summary.contribution, stage === 'R12' || chain || center ? 24500 : 25000)
  await show(item)
  await p.locator('.rc-list').last().locator('summary').first().click()
  await p.locator('.math summary').click()
  await snap(entry + '-' + stage + '-done')
  console.log(entry, stage, r.case_id, r.state, r.summary.contribution)
}

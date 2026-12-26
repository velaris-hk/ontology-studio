import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { pool, migrate } from '../src/db.ts'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy, type Profile } from '../examples/access.ts'
import { measure, compare, deviations, type Observation } from '../src/knowledge-analytics.ts'
import {
  replayImpact,
  recurringCheck,
  trackImpact,
  recommendImpact,
  settingsSchema,
  type ImpactTrace,
} from '../src/knowledge-impact.ts'
import { desk } from '../src/workspace.ts'
import { validatePolicy, type Access } from '../src/access.ts'
import { saveModel, addObject, submit, decide, addLink } from '../src/catalog.ts'
import { checkRequest } from '../src/permissions.ts'
import type { RequestItem } from '../examples/workspace.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  directory = demoDirectory(),
  policy = firstPolicy(directory, directory.members[0], true)
const state = { action: 'status' }
const space = randomUUID(),
  other = randomUUID()
const definition = {
  types: ['Device', 'Room'].map((key, i) => ({
    key,
    label: i ? '车间' : '设备',
    fields: [{ key: 'memo', label: '登记说明', type: 'string', required: false }],
  })),
  links: [{ key: 'in_room', from: 'Device', to: 'Room', label: '所在车间' }],
}
function who(role: string, subject = role, patch: Partial<Profile> = {}, s = space): Access {
  const profile = { ...policy.profiles.find((x) => x.key === role)!, ...patch }
  const user = { ...directory.members[0], key: subject, local: false }
  return {
    identity: { issuer: 'enterprise', mode: 'session', directory, user },
    policy,
    actor: { role: profile.role, id: subject },
    view: { version: 1, mode: 'session', subject, label: subject, current: profile, choices: [] },
    spaces: [{ id: s, title: s }],
    session: {
      issuer: 'enterprise',
      subject,
      last: Date.now(),
      confirmed: true,
      selected: new Map([[s, role]]),
    },
  }
}
const op = who('operator', 'a', { orders: ['allowed'], scope: 'orders', entries: ['native'] })
const manager = who('manager'),
  reviewer = who('reviewer'),
  owner = who('owner')
const run = (actor: Access, x: object = state, s = space) => desk(db, s, actor, x)
const ask = async (actor: Access, question: string) =>
  run(actor, { action: 'ask', question, cursor: (await run(actor)).cursor })
const move = async (actor: Access, r: RequestItem, step: string) =>
  run(actor, {
    action: 'move',
    id: r.id,
    revision: r.revision,
    check: r.check,
    step,
    note: '已核对登记资料',
    cursor: (await run(actor)).cursor,
  })
let a: string, b: string, hidden: string, src: string, c: string
before(async () => {
  await migrate(db)
  await db.begin(async (tx) => {
    for (const s of [space, other]) {
      await tx`insert into spaces(id,title) values(${s},'Workspace')`
      await tx`insert into access_versions(space,version,issuer,policy,author,reason) values(${s},1,'enterprise',${tx.json(policy)},'owner','test')`
      await saveModel(tx, s, owner.actor, { definition, seq: 0, note: '初次发布' }, true)
    }
    const record = async (kind: string, code: string, title: string) =>
      (await addObject(tx, space, owner.actor, { kind, namespace: 'demo', code, title })).id
    a = await record('Device', 'A100', '包装机')
    b = await record('Room', 'W1', '一号车间')
    hidden = await record('Room', 'HIDDEN', '不可见车间')
    c = await record('Device', 'C900', '切割机')
    await tx`insert into scenarios(space,code,label,object_ids) values(${space},'allowed','演练',${tx.json({ Device: a, Room: b })})`
    await addLink(tx, space, owner.actor, { fromId: a, toId: hidden, relation: 'in_room', basis: '隐藏记录' })
    for (const [i, objectId] of [a, a, a, hidden].entries()) {
      const { id } = await submit(tx, space, owner.actor, {
        objectId,
        title: '登记表' + i,
        ref: 'reference' + i,
        locator: '第1行',
        excerpt: '材料' + i,
        values: { memo: '有效依据' },
        audience: i === 1 ? 'finance' : 'business',
      })
      if (!i) src = id
      if (i !== 2) await decide(tx, space, reviewer.actor, id, { decision: 'publish', reason: '审核' })
    }
  })
})
after(async () => {
  await db.end()
})
test('record scope covers both endpoints, evidence, memory and access revocation', async () => {
  const one = await ask(op, '查记录 A100')
  assert.equal(one.result?.focus, a)
  assert.match(JSON.stringify(one.result), /有效依据/)
  assert.doesNotMatch(JSON.stringify(one.result), /材料1|材料2|材料3/)
  const plain = await ask(who('operator', 'readOnly', { tools: ['records'] }), '查记录 A100')
  assert.doesNotMatch(JSON.stringify(plain.result), /有效依据|材料0|隐藏记录/)
  const switched = who('operator', 'switched')
  switched.session.selected.set(space, 'manager')
  await assert.rejects(run(switched), /身份已切换/)
  assert.doesNotMatch(JSON.stringify(one), /HIDDEN|不可见车间/)
  const answer = await ask(op, '查它的依据')
  assert.match(JSON.stringify(answer.result), /材料0/)
  assert.doesNotMatch(JSON.stringify(answer.result), /材料1|材料2|材料3/)
  assert.equal((await run(op)).history.length, 2)
  assert.equal((await run(who('operator', 'different'))).history.length, 0)
  assert.equal((await run(who('manager', 'a'))).history.length, 0)
  const foreign = who('operator', 'a', {}, other)
  assert.equal((await run(foreign, state, other)).history.length, 0)
  await assert.rejects(run(foreign, { action: 'forget', cursor: answer.cursor }, other), /身份/)
  await assert.rejects(run(op, state, other), /工作区/)
  await assert.rejects(run({ ...op, identity: { ...op.identity, issuer: 'different' } }), /授权/)
  await assert.rejects(run({ ...op, view: { ...op.view, version: 0 } }), /授权/)
  await db`update sources set valid_until=now()-interval '1 day' where space=${space} and id=${src}`
  assert.doesNotMatch(JSON.stringify(await run(op)), /材料0|有效依据/)
  await db`update sources set valid_until=null where space=${space} and id=${src}`
  await db.begin((tx) => decide(tx, space, owner.actor, src, { decision: 'revoke', reason: '撤回依据' }))
  assert.doesNotMatch(JSON.stringify(await run(op)), /材料0/)
  const erased = await run(op, { action: 'forget', cursor: answer.cursor })
  assert.equal(erased.history.length, 0)
  await assert.rejects(run(op, { action: 'forget', cursor: answer.cursor }), /身份/)
})
test('tools can only be narrowed and the shared entry never opens the native agent for a restricted account', async () => {
  const limited = who('operator', 'a', { tools: ['records'] })
  await assert.rejects(ask(limited, '查资料'), /未开通/)
  await assert.rejects(ask(op, '查关联完整性'), /未开通/)
  assert.throws(() => checkRequest(op.view.current, '/api/center/founder'), /权限/)
  await assert.rejects(run(who('viewer')), /权限/)
  const copy = structuredClone(policy)
  copy.profiles.find((t) => t.key === 'operator')!.tools = ['publish']
  assert.throws(() => validatePolicy(copy, owner.identity, []), /岗位权限/)
  await assert.rejects(run(op, { action: 'status', member: 'another' }))
  await assert.rejects(ask(op, '密码：示例文本'), /凭据/)
})
const draft = () => ({ fromId: a, toId: b, relation: 'in_room', basis: '设备清册第七行' })
async function propose(actor: Access, data: ReturnType<typeof draft>) {
  const cursor = (await run(actor)).cursor
  const preview = await run(actor, { action: 'preview', cursor, draft: data })
  const command = { action: 'propose', draft: data, cursor, stamp: preview.preview!.stamp, id: randomUUID() }
  await assert.rejects(run(actor, { ...command, draft: { ...data, basis: '换一份凭证' } }), /重新核对/)
  await run(actor, command)
  const repeated = await run(actor, command)
  assert.equal(repeated.requests.filter((x) => x.id === command.id).length, 1)
  return command.id
}
const item = async (actor: Access, id: string) => (await run(actor)).requests.find((r) => r.id === id)!
test('proposal → independent check → review → atomic link, with idempotency and visible readback', async () => {
  const cursor = (await run(op)).cursor
  await assert.rejects(run(op, { action: 'preview', cursor, draft: { ...draft(), toId: hidden } }), /可见/)
  const id = await propose(op, draft())
  assert.ok(!(await item(op, id)).next)
  await assert.rejects(move(op, await item(op, id), 'prepare'), /身份/)
  await move(manager, await item(manager, id), 'prepare')
  for (const same of ['manager', 'a']) {
    const switched = who('reviewer', same)
    await assert.rejects(move(switched, await item(switched, id), 'approve'), /身份/)
  }
  const review = await item(reviewer, id)
  await move(reviewer, review, 'approve')
  await assert.rejects(move(reviewer, review, 'approve'), /变化|处理/)
  assert.equal((await db`select id from links where space=${space} and to_id=${b}`).length, 0)
  const pub = await item(owner, id)
  const results = await Promise.allSettled([move(owner, pub, 'publish'), move(owner, pub, 'publish')])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal((await db`select id from links where space=${space} and to_id=${b}`).length, 1)
  assert.equal((await item(op, id)).stage, 'published')
  const data = await ask(op, '查 A100 的关联')
  assert.match(JSON.stringify(data.result), /一号车间/)
  assert.doesNotMatch(JSON.stringify(data), /不可见车间|HIDDEN/)
})
test('an intervening relationship invalidates approval and allows return for correction', async () => {
  const id = await propose(manager, { ...draft(), fromId: c })
  await move(manager, await item(manager, id), 'prepare')
  await move(reviewer, await item(reviewer, id), 'approve')
  const before = await item(owner, id)
  await db.begin((tx) => addLink(tx, space, owner.actor, { ...draft(), fromId: c, toId: hidden }))
  await assert.rejects(move(owner, before, 'publish'), /处理/)
  const stale = await item(owner, id)
  assert.ok(stale.stale && !stale.next && stale.canReturn)
  await move(owner, stale, 'return')
  assert.equal((await item(manager, id)).stage, 'returned')
})

async function suggestion(person: Access, source = 'manual', title = '换班交接的设备核对') {
  const view = await run(person)
  const candidate = view.memory!.candidates.find((x) => x.source === source)!
  assert.ok(candidate)
  return {
    action: 'submitKnowledge',
    id: randomUUID(),
    cursor: view.cursor,
    key: candidate.key,
    category: candidate.category,
    title: candidate.title || title,
    guidance: candidate.guidance || '换班交接时核对设备编号及所属车间。',
    evidence: candidate.evidence || '交接规范第三条',
    audience: ['operator', 'manager', 'owner'],
    days: 90,
  }
}
async function reviewNote(person: Access, id: string, step = 'approve', revision = 1, s = space) {
  const { cursor } = await run(person, state, s)
  return run(person, { action: 'reviewKnowledge', cursor, id, step, revision, note: '已核对范围和出处' }, s)
}
const listed = async (user: Access, id: string, s = space) =>
  (await run(user, state, s)).memory?.items.find((i) => i.id === id)
test('long-term advice needs explicit submission, independent approval and live tool, role and workspace grants', async () => {
  const author = who('manager', 'writer'),
    business = who('operator', 'reader')
  const cmd = await suggestion(author)
  await run(author, cmd)
  await run(author, cmd)
  assert.equal((await listed(author, cmd.id))?.state, 'pending')
  assert.equal(await listed(business, cmd.id), undefined)
  await assert.rejects(reviewNote(who('reviewer', 'writer'), cmd.id), /身份/)
  await assert.rejects(reviewNote(who('reviewer', 'checker', {}, other), cmd.id, 'approve', 1, other), /身份/)
  const votes = await Promise.allSettled([reviewNote(reviewer, cmd.id), reviewNote(reviewer, cmd.id)])
  assert.equal(votes.filter((v) => v.status === 'fulfilled').length, 1)
  assert.equal((await listed(business, cmd.id))?.state, 'published')
  assert.ok((await ask(business, '换班交接有哪些业务口径？')).memory!.matched.includes(cmd.id))
  assert.equal(await listed(who('operator', 'reader', { tools: ['records', 'knowledge'] }), cmd.id), undefined)
  assert.equal(await listed(reviewer, cmd.id), undefined)
  assert.equal(await listed(op, cmd.id), undefined)
  assert.equal(await listed(who('operator', 'reader', {}, other), cmd.id, other), undefined)
  await assert.rejects(reviewNote(owner, cmd.id, 'withdraw', 1), /已变化/)
  await reviewNote(owner, cmd.id, 'withdraw', 2)
  assert.equal(await listed(business, cmd.id), undefined)
  assert.doesNotMatch(JSON.stringify(await run(business)), /核对设备编号及所属车间/)
})
test('private activity patterns outlive eight questions, stay personal and reset on forget', async () => {
  const me = who('operator', 'serial')
  for (let j = 0; j < 3; j++) await ask(me, '查记录 A100 我的私人测试词')
  for (let j = 0; j < 9; j++) await ask(me, '我能做什么')
  const view = await run(me)
  assert.equal(view.history.length, 8)
  const privateIdea = view.memory!.candidates.find((x) => x.source === 'pattern')
  assert.ok(privateIdea)
  assert.doesNotMatch(JSON.stringify(privateIdea), /私人测试词|A100/)
  assert.ok(!(await run(who('operator', 'else'))).memory!.candidates.some((x) => x.source === 'pattern'))
  const cmd = await suggestion(me, 'pattern')
  await run(me, cmd)
  await reviewNote(reviewer, cmd.id)
  const cleared = await run(me, { action: 'forget', cursor: view.cursor })
  assert.ok(!cleared.memory!.candidates.some((x) => x.source === 'pattern'))
  assert.equal((await listed(me, cmd.id))?.state, 'published')
  const [counts] =
    await db`select count(*)::int as n from workspace_patterns where space=${space} and member='serial'`
  assert.equal(counts.n, 0)
})
test('expired, rejected, malformed and stale knowledge is excluded from recall', async () => {
  const person = who('operator', 'independent')
  const invalid = await suggestion(owner, 'manual', '停机登记')
  await assert.rejects(run(owner, { ...invalid, audience: ['unknown'] }))
  await assert.rejects(run(owner, { ...invalid, days: 0 }))
  await assert.rejects(run(op, { ...invalid, cursor: (await run(op)).cursor }), /不能提交/)
  await run(owner, invalid)
  await reviewNote(reviewer, invalid.id, 'reject')
  assert.equal(await listed(person, invalid.id), undefined)
  const cmd = await suggestion(owner, 'manual', '交接班记录')
  await run(owner, cmd)
  await reviewNote(reviewer, cmd.id)
  await db`update enterprise_lessons set valid_until=now()-interval '1 hour' where id=${cmd.id} and space=${space}`
  assert.equal(await listed(person, cmd.id), undefined)
  assert.equal((await listed(owner, cmd.id))?.state, 'expired')
  const stale = await suggestion(owner, 'relationship')
  await run(owner, stale)
  await db`update enterprise_lessons set policy=0 where id=${stale.id} and space=${space}`
  await assert.rejects(reviewNote(reviewer, stale.id), /权限发生变化/)
  await reviewNote(reviewer, stale.id, 'reject')
})
test('field knowledge is tied to a live business source and model advice does not receive evidence', async () => {
  const { id } = await db.begin((tx) =>
    submit(tx, space, owner.actor, {
      objectId: c,
      title: '切割机档案',
      ref: 'm-03',
      locator: '第3行',
      excerpt: '仅限本地核对的原文',
      values: { memo: '确认机型' },
      audience: 'business',
    }),
  )
  await db.begin((tx) => decide(tx, space, reviewer.actor, id, { decision: 'publish', reason: '核对原文' }))
  const cmd = await suggestion(owner, 'field')
  assert.match(cmd.evidence, /仅限本地核对的原文/)
  await assert.rejects(run(owner, { ...cmd, evidence: '替换原有依据' }), /原始依据/)
  const env = { ...process.env }
  try {
    process.env.STUDIO_AI_PROVIDER = '97api'
    process.env.API97_GEMINI_KEY = 'test'
    const res = await desk(
      db,
      space,
      owner,
      { action: 'compose', key: cmd.key, cursor: cmd.cursor },
      async (_, init) => {
        assert.doesNotMatch(String(init?.body), /切割机|仅限本地核对|确认机型|交接单|A100|私人测试词/)
        return Response.json({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: JSON.stringify({ advice: '请与负责人员确认最新登记日期。' }) }] },
            },
          ],
        })
      },
    )
    assert.match(res.memory!.draft!.guidance, /登记日期/)
    assert.equal(await listed(owner, cmd.id), undefined)
  } finally {
    for (const k of ['STUDIO_AI_PROVIDER', 'API97_GEMINI_KEY'])
      if (env[k] === undefined) delete process.env[k]
      else process.env[k] = env[k]
  }
  await run(owner, cmd)
  await reviewNote(reviewer, cmd.id)
  const reader = who('operator', 'business')
  assert.equal((await listed(reader, cmd.id))?.state, 'published')
  await db.begin((tx) => decide(tx, space, owner.actor, id, { decision: 'revoke', reason: '重新登记' }))
  assert.equal(await listed(reader, cmd.id), undefined)
  assert.doesNotMatch(JSON.stringify((await run(owner)).memory), /仅限本地核对的原文/)
  const obsolete = await report(owner, cmd.id)
  assert.equal(obsolete.findings[0].kind, 'outdated')
  assert.equal(obsolete.versions[0].wording, '')
  assert.equal(obsolete.canPropose, false)
})

test('a submitter outside the audience can retire their receipt but cannot retrieve the article', async () => {
  const author = who('manager', 'teamReviewer')
  const command = { ...(await suggestion(author, 'manual', '值班交接')), audience: ['operator'] }
  await run(author, command)
  await reviewNote(reviewer, command.id)
  const mine = await listed(author, command.id)
  assert.ok(mine?.canWithdraw && mine.state === 'submitted' && !mine.guidance)
  assert.ok(!(await ask(author, '值班交接的业务口径')).memory!.matched.includes(command.id))
  assert.equal((await listed(who('operator', 'receiver'), command.id))?.state, 'published')
  await reviewNote(author, command.id, 'withdraw', 2)
  assert.equal(await listed(who('operator', 'receiver'), command.id), undefined)
})

test('usage, explicit decisions and terminal outcomes have distinct denominators', () => {
  const done: Observation = {
    lesson_id: 'x',
    revision: 2,
    entry: 'native',
    recent: true,
    adopted: true,
    state: 'accepted',
    invalid: false,
    resolved: true,
    rework: true,
    issues: false,
  }
  const m = measure([
    done,
    { ...done, entry: 'agent', adopted: false, period: true },
    { ...done, adopted: null, recent: false },
    { ...done, state: 'waiting' },
    { ...done, invalid: true },
    { ...done, resolved: false },
    { ...done, state: 'blocked', issues: true },
  ])
  assert.deepEqual(m, {
    uses: 7,
    recent: 6,
    native: 6,
    agent: 1,
    adopted: 5,
    declined: 1,
    eligible: 3,
    effective: 1,
    failed: 2,
    rework: 5,
    issues: 1,
    period: 1,
  })
  assert.deepEqual(
    deviations(m).map((i) => i.kind),
    ['deviation', 'declined'],
  )
  assert.deepEqual(deviations(measure([])), [])
})

test('comparisons stay inside the topic, scenario and audience and preserve decimals', () => {
  const a = {
    id: '1',
    scenario: null,
    category: 'definition',
    title: '交易差额处理',
    guidance: '差额超过1.5元或超过10元时复核。',
    audience: ['owner'],
  }
  const b = { ...a, id: '2', guidance: '差额超过15元或超过10元时复核。' }
  assert.equal(compare(a, b)?.kind, 'conflict')
  assert.equal(compare(a, { ...a, id: '2', guidance: a.guidance + ' ' })?.kind, 'duplicate')
  assert.equal(compare(a, { ...b, scenario: 'other' }), undefined)
  assert.equal(compare(a, { ...b, audience: ['operator'] }), undefined)
  assert.equal(compare(a, { ...b, category: 'habit' }), undefined)
  assert.equal(
    compare({ ...a, guidance: '必须留存原件。' }, { ...b, guidance: '不得留存原件。' })?.kind,
    'conflict',
  )
})

const publishForReview = async (title: string, guidance: string) => {
  const cmd = {
    ...(await suggestion(owner, 'manual', title)),
    audience: ['owner', 'manager', 'operator', 'reviewer'],
    guidance,
  }
  await run(owner, cmd)
  await reviewNote(reviewer, cmd.id)
  return cmd
}
const report = async (user: Access, id: string) =>
  (await run(user)).memory!.governance!.reports.find((r) => r.id === id)!
const startEdit = async (id: string, wording: string) => {
  const r = await report(owner, id)
  return {
    id,
    token: r.token,
    request: randomUUID(),
    action: 'proposeRevision',
    wording,
    reason: '按已确认交接规范更新',
    cursor: (await run(owner)).cursor,
  }
}
const reviewEdit = async (u: Access, cmd: { id: string; token: string; request: string }, step = 'approve') =>
  run(u, {
    action: 'reviewRevision',
    id: cmd.id,
    request: cmd.request,
    token: cmd.token,
    step,
    cursor: (await run(u)).cursor,
    note: '与交接规范一致',
  })

test('comparison, independent review, replay, version history and workspace boundaries', async () => {
  const wording = '设备交接应在24小时内复核设备编号。'
  const a = await publishForReview('设备交接期限', wording)
  const b = await publishForReview('设备交接期限说明', wording)
  const c = await publishForReview('设备交接期限补充', wording.replace('24', '48'))
  const result = await ask(owner, '哪些知识有口径冲突和重复经验')
  assert.equal(result.result?.type, 'memory')
  const r = await report(owner, a.id)
  assert.ok(r.findings.some((i) => i.kind === 'duplicate' && i.peer === b.id))
  assert.ok(r.findings.some((i) => i.kind === 'conflict' && i.peer === c.id))
  assert.equal((await run(op)).memory!.governance, undefined)
  for (const restricted of [
    who('manager', 'limited', { scope: 'orders', orders: ['allowed'] }),
    who('manager', 'partial', { entries: ['native'] }),
    who('owner', 'noTool', { tools: ['records', 'knowledge', 'recall', 'share'] }),
  ]) {
    assert.equal((await run(restricted)).memory!.governance, undefined)
  }
  const edit = await startEdit(a.id, wording.replace('24', '48'))
  const second = who('owner', 'owner', {}, other)
  const anotherIssuer = who('owner')
  anotherIssuer.identity.issuer = 'other-company'
  await assert.rejects(run(anotherIssuer), /授权已变更/)
  const here = await run(second, state, other)
  assert.equal(here.memory!.governance!.reports.length, 0)
  await assert.rejects(run(second, { ...edit, cursor: here.cursor }, other), /没有可治理/)
  await assert.rejects(run(op, { ...edit, cursor: (await run(op)).cursor }), /没有可治理/)
  await run(owner, edit)
  await run(owner, edit)
  await assert.rejects(run(owner, { ...edit, wording: '未经复核的其他内容' }), /提交内容/)
  const reader = who('operator', 'reader')
  assert.equal((await listed(reader, a.id))?.guidance, wording)
  await assert.rejects(reviewEdit(who('reviewer', 'owner'), edit), /不能审核/)
  const outcomes = await Promise.allSettled([reviewEdit(reviewer, edit), reviewEdit(reviewer, edit)])
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1)
  const updated = await report(manager, a.id)
  assert.deepEqual(
    updated.versions.map((v) => [v.number, v.wording]),
    [
      [2, edit.wording],
      [1, wording],
    ],
  )
  assert.equal((await listed(reader, a.id))?.guidance, edit.wording)
  await assert.rejects(run(owner, { ...edit, request: randomUUID() }), /已变化/)
})

test('stale review cannot reactivate expired knowledge, a fresh review can renew it', async () => {
  const cmd = await publishForReview('换件管理', '换件时必须记录新旧备件标签和批次。')
  const reader = who('operator', 'warehouse')
  await db`update enterprise_lessons set valid_until=now()+interval '10 days' where space=${space} and id=${cmd.id}`
  assert.equal((await report(owner, cmd.id)).findings[0].kind, 'expiring')
  const change = await startEdit(cmd.id, cmd.guidance)
  await run(owner, change)
  await db`update enterprise_lessons set valid_until=now()-interval '1 day' where space=${space} and id=${cmd.id}`
  assert.equal(await listed(reader, cmd.id), undefined)
  const late = await report(reviewer, cmd.id)
  assert.equal(late.findings[0].kind, 'expired')
  assert.ok(late.change?.stale)
  await assert.rejects(reviewEdit(reviewer, change), /已变化/)
  await reviewEdit(reviewer, change, 'reject')
  assert.ok((await report(owner, cmd.id)).lastReturn)
  const withdrawn = await startEdit(cmd.id, cmd.guidance)
  await run(owner, withdrawn)
  await reviewEdit(owner, withdrawn, 'cancel')
  await assert.rejects(reviewEdit(reviewer, withdrawn), /不能审核/)
  const next = await startEdit(cmd.id, cmd.guidance)
  await run(owner, next)
  await reviewEdit(reviewer, next)
  assert.equal((await listed(reader, cmd.id))?.state, 'published')
  assert.equal((await report(owner, cmd.id)).versions.length, 2)
})

test('AI triage is scoped, grounded and cannot publish or return stale advice', async () => {
  const a = await publishForReview('封存生产设备', '封存前先核对机台和入库位置。')
  await db`update enterprise_lessons set valid_until=now()+interval '5 days' where space=${space} and id=${a.id}`
  const { token } = await report(owner, a.id)
  const cmd = { action: 'refineRevision', cursor: (await run(owner)).cursor, tokens: [token] }
  const env = { ...process.env }
  try {
    process.env.STUDIO_AI_PROVIDER = '97api'
    process.env.API97_GEMINI_KEY = 'test'
    let calls = 0
    const send =
      (priority: string, mutate = false): typeof fetch =>
      async (_, init) => {
        calls++
        const body = String(init?.body)
        assert.match(body, /即将过期/)
        for (const privateValue of [
          a.id,
          a.title,
          a.guidance,
          a.evidence,
          token,
          space,
          cmd.cursor,
          '私人测试词',
        ])
          assert.ok(!body.includes(privateValue))
        if (mutate)
          await db`update enterprise_lessons set valid_until=now()-interval '1 day' where space=${space} and id=${a.id}`
        return Response.json({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({ items: [{ index: 0, priority, advice: '请核实依据的最新日期。' }] }),
                  },
                ],
              },
            },
          ],
        })
      }
    await assert.rejects(
      desk(db, space, op, { ...cmd, cursor: (await run(op)).cursor }, send('即将过期')),
      /权限已变化/,
    )
    assert.equal(calls, 0)
    const response = await desk(db, space, owner, cmd, send('即将过期'))
    assert.deepEqual(response.memory?.governance?.advice, [
      { token, priority: '即将过期', text: '请核实依据的最新日期。' },
    ])
    assert.ok(!(await report(owner, a.id)).change)
    await assert.rejects(desk(db, space, owner, cmd, send('口径冲突')), /未经核实/)
    await assert.rejects(desk(db, space, owner, cmd, send('即将过期', true)), /权限已变化/)
  } finally {
    for (const k of ['STUDIO_AI_PROVIDER', 'API97_GEMINI_KEY'])
      if (env[k] === undefined) delete process.env[k]
      else process.env[k] = env[k]
  }
})

const settings = { prevention: 50, checkSeconds: 2, unitCostFen: 600 }
function impactCase(entry: 'native' | 'agent' = 'native', patch: Partial<ImpactTrace> = {}): Observation {
  return {
    lesson_id: 'knowledge',
    revision: 2,
    entry,
    recent: true,
    adopted: true,
    state: 'accepted',
    invalid: false,
    resolved: true,
    rework: true,
    issues: false,
    trace: {
      key: entry + '-sensitive',
      elapsedMs: 60000,
      contribution: 24500,
      synthetic: true,
      ruleMatches: true,
      checks: [
        { at: 5000, decisionAt: 9000, rejected: true, reason: '试点，未核对支付流水号，请补交。' },
        { at: 25000, decisionAt: 45000, rejected: false, reason: '' },
      ],
      ...patch,
    },
  }
}
const check = '提交前逐项核对支付流水号并留存核对记录。'
const old = '按原流程办理退款。'
const simulate = (rows: Observation[], wording = old + check, options = settings) =>
  replayImpact(rows, 1, 'source', old, wording, options)
test('impact uses only eligible cases, matches actual returned fields and isolates inputs', () => {
  const rows = [
    impactCase(),
    impactCase('agent'),
    ...['waiting', 'manual', 'running', 'error', 'blocked'].map((state) => ({ ...impactCase(), state })),
    { ...impactCase(), invalid: true },
    { ...impactCase(), resolved: false },
    impactCase('agent', { ruleMatches: false }),
    impactCase('agent', { elapsedMs: 2000 }),
    impactCase('agent', { contribution: null }),
    impactCase('agent', { checks: [] }),
  ]
  const impact = simulate(rows)
  assert.equal(impact.excluded, rows.length - 2)
  assert.equal(impact.covered, 2)
  assert.deepEqual(impact.before, {
    cases: 2,
    reworkPct: 100,
    seconds: 60,
    reviews: 2,
    costFen: 1200,
    contributionFen: 24500,
  })
  assert.deepEqual(impact.projected, {
    cases: 2,
    reworkPct: 50,
    seconds: 52,
    reviews: 1.5,
    costFen: 900,
    contributionFen: 24500,
  })
  assert.equal(impact.byEntry.agent.covered, 1)
  assert.equal(impact.byEntry.native.before.cases, 1)
  assert.doesNotMatch(JSON.stringify(impact), /sensitive|请补交/)
  assert.notEqual(impact.stamp, simulate([impactCase('native', { key: 'different' }), ...rows.slice(1)]).stamp)
  const mixed = simulate([...rows, impactCase('native', { synthetic: false })])
  assert.equal(mixed.before.cases, 1)
  assert.equal(mixed.synthetic, false)
  const none = simulate([])
  assert.equal(none.before.reworkPct, null)
  assert.equal(none.projected.seconds, null)
  assert.equal(none.before.costFen, null)
  assert.equal(none.projected.contributionFen, null)
})
test('sensitivity is explicit, one matching return cannot remove unmatched rework', () => {
  const mixed = impactCase('native', {
    checks: [
      { at: 0, decisionAt: 5000, rejected: true, reason: '未核对支付流水号' },
      { at: 10000, decisionAt: 15000, rejected: true, reason: '其他问题退回' },
      { at: 30000, decisionAt: 50000, rejected: false, reason: '' },
    ],
  })
  const all = { ...settings, checkSeconds: 0, prevention: 100 }
  const estimate = simulate([mixed], check, all)
  assert.equal(estimate.covered, 0)
  assert.equal(estimate.projected.reworkPct, 100)
  assert.equal(estimate.projected.reviews, 2)
  assert.equal(estimate.projected.seconds, 50)
  assert.equal(simulate([mixed], check, { ...all, prevention: 0 }).projected.reviews, 3)
  assert.equal(simulate([mixed], check, { ...all, checkSeconds: 11 }).projected.seconds, 61)
  const unpriced = replayImpact([mixed], 1, 'source', old, check, { ...all, unitCostFen: null })
  assert.equal(unpriced.projected.costFen, null)
  const noChange = simulate([impactCase()], old, { ...all, unitCostFen: 0 })
  assert.deepEqual(noChange.before, noChange.projected)
  for (const change of [
    '无需提交前核对支付流水号',
    '先记录支付流水号',
    '提交前核对设备编号',
    '提交前不核对支付流水号',
    '提交前核对支付流水号或到账时间。',
    '提交前核对支付流水号？',
    '提交前不应核对支付流水号。',
  ]) {
    assert.equal(simulate([impactCase()], change).covered, 0)
  }
  assert.deepEqual(replayImpact([impactCase()], 2, 'source', check, old, all).removed, ['支付流水号'])
  const custom = impactCase('agent', {
    checks: [
      { at: 5000, decisionAt: 7500, rejected: true, reason: '缺少「工序卡号」' },
      { at: 12000, decisionAt: 20000, rejected: false, reason: '' },
    ],
  })
  assert.equal(simulate([custom], '送审前核对「工序卡号」。').covered, 1)
  for (const values of [
    { prevention: 101 },
    { prevention: -1 },
    { checkSeconds: -1 },
    { unitCostFen: 0.4 },
    { unitCostFen: -1 },
    { predicted: 34 },
  ])
    assert.equal(settingsSchema.safeParse({ ...settings, ...values }).success, false)
})
test('drafts address recurring known fields conservatively without quoting ambiguous or private reasons', () => {
  const cases = [impactCase(), impactCase('agent')]
  assert.equal(recurringCheck(cases, old), check)
  assert.equal(recurringCheck(cases, check), '')
  assert.equal(recurringCheck(cases.slice(0, 1), old), '')
  for (const reason of [
    '未核对支付流水号，单据金额异常',
    '未核对支付流水号及到账时间',
    '并非未核对支付流水号',
    '缺少「私人测试词」',
  ]) {
    for (const row of cases) row.trace!.checks[0].reason = reason
    assert.equal(simulate(cases).covered, 0)
    if (reason.includes('及')) assert.equal(simulate(cases, '提交前核对支付流水号、到账时间。').covered, 2)
    else assert.equal(recurringCheck(cases, old), '')
  }
})
test('post-release drift compares the pinned forecast with the new cohort without rewriting it', () => {
  const snapshot = simulate([impactCase()])
  const copy = structuredClone(snapshot)
  const initial = trackImpact([], snapshot)
  assert.equal(initial.actual.cases, 0)
  assert.deepEqual(initial.alerts, [])
  const current = trackImpact(
    [impactCase('agent', { contribution: -2150 }), { ...impactCase(), invalid: true }],
    snapshot,
  )
  assert.equal(current.actual.contributionFen, -2150)
  assert.equal(current.byEntry.agent.cases, 1)
  assert.equal(current.byEntry.native.cases, 0)
  assert.deepEqual(current.alerts, [
    '返工率高于预计',
    '处理时间长于预计',
    '审核成本高于预计',
    '经营贡献低于原案均值',
  ])
  assert.deepEqual(current.forecast, copy)
  const clean = impactCase('agent', {
    elapsedMs: 25000,
    checks: [{ at: 0, decisionAt: 20000, rejected: false, reason: '' }],
  })
  const improved = trackImpact([clean], snapshot)
  assert.equal(improved.actual.reworkPct, 0)
  assert.deepEqual(improved.alerts, [])
})
test('advisor sees aggregate counts and directions only, never the draft, identifiers, prices or absolute returns', async () => {
  const impact = simulate([impactCase()])
  const original = structuredClone(impact)
  const env = { ...process.env }
  try {
    process.env.STUDIO_AI_PROVIDER = '97api'
    process.env.API97_GEMINI_KEY = 'test'
    const text = await recommendImpact(impact, async (_, init) => {
      const body = String(init?.body)
      assert.match(body, /下降/)
      for (const source of [
        check,
        '支付流水号',
        'sensitive',
        impact.stamp,
        '24500',
        '1200',
        'unitCostFen',
        '提交前',
      ])
        assert.ok(!body.includes(source))
      return Response.json({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: JSON.stringify({ advice: '分入口检查剩余的返工原因。' }) }] },
          },
        ],
      })
    })
    assert.match(text, /分入口/)
    assert.deepEqual(impact, original)
  } finally {
    for (const k of ['STUDIO_AI_PROVIDER', 'API97_GEMINI_KEY'])
      if (env[k] === undefined) delete process.env[k]
      else process.env[k] = env[k]
  }
})
test('impact preview rejects foreign roles and stale settings, freezes a no-data forecast through review', async () => {
  const cmd = await publishForReview('检修计划交接', '检修时先确认当班人员。')
  const draft = await startEdit(cmd.id, '检修时先确认当班人员。提交前核对设备编号。')
  const preview = {
    action: 'previewImpact',
    cursor: draft.cursor,
    id: cmd.id,
    token: draft.token,
    wording: draft.wording,
    settings,
  }
  const view = await run(owner, preview)
  const impact = view.memory!.governance!.preview!.impact
  assert.equal(impact.before.cases, 0)
  assert.ok(!(await report(owner, cmd.id)).change)
  const tenant = who('owner', 'owner', {}, other)
  await assert.rejects(
    run(tenant, { ...preview, cursor: (await run(tenant, state, other)).cursor }, other),
    /不能评估/,
  )
  await assert.rejects(run(op, { ...preview, cursor: (await run(op)).cursor }), /不能评估/)
  await assert.rejects(run(owner, { ...preview, token: '1'.repeat(64) }), /已变化/)
  await assert.rejects(run(owner, { ...preview, optimize: impact.stamp }), /暂无历史样本/)
  const request = { ...draft, settings, impactStamp: impact.stamp }
  await assert.rejects(run(owner, { ...request, wording: draft.wording + '更改' }), /重新回放/)
  await assert.rejects(run(owner, { ...request, settings: { ...settings, checkSeconds: 50 } }), /重新回放/)
  await run(owner, request)
  await run(owner, request)
  assert.deepEqual((await report(reviewer, cmd.id)).change?.impact, impact)
  await assert.rejects(run(owner, { ...request, settings: { ...settings, prevention: 75 } }), /提交内容已变化/)
  const action = {
    action: 'reviewRevision',
    id: cmd.id,
    token: draft.token,
    step: 'approve',
    cursor: (await run(reviewer)).cursor,
    request: draft.request,
    note: '按设备规范复核',
  }
  await assert.rejects(run(reviewer, { ...action, impactStamp: 'f'.repeat(64) }), /核对送审/)
  await run(reviewer, { ...action, impactStamp: impact.stamp })
  const published = await report(owner, cmd.id)
  assert.deepEqual(published.versions[0].tracking?.forecast, impact)
  assert.equal(published.versions[0].tracking?.actual.cases, 0)
  assert.ok(!(await run(who('operator', 'reader'))).memory?.governance)
})

import { allocate, evaluatePhase, evaluateTrial, trialSignals } from '../src/trial-evaluation.ts'
import { initialOrganization } from '../examples/organization.ts'
import { included, planFor, rolloutSchema, trialOptions } from '../src/knowledge-trials.ts'
import type { TrialScope } from '../examples/knowledge-trial.ts'
const plan: TrialScope = {
  unit: '',
  post: '',
  scenario: null,
  profile: 'operator',
  orgVersion: 0,
  minimum: 2,
  limit: 10,
  percent: 50,
}
test('allocation balances each entry in blocks and only enrolls authorized members of the selected unit and post', () => {
  for (const percent of [1, 10, 20, 33, 50, 75, 90, 99]) {
    const assignments = Array.from({ length: 100 }, (_, i) => allocate('phase-1', percent, i))
    assert.equal(assignments.filter((a) => a === 'variant').length, percent)
    assert.equal(allocate('phase-1', percent, 0), assignments[0])
    if (percent === 50) for (let i = 0; i < 100; i += 2) assert.notEqual(assignments[i], assignments[i + 1])
  }
  const actor = who('operator', directory.members[0].key)
  const config = initialOrganization(directory)
  config.units.push({ id: 'shop', name: '装配车间', parent: '' })
  config.people[0].unit = 'shop'
  const auth = { company: actor.identity.issuer, version: 1, directory, config }
  const options = trialOptions(auth, auth.company, ['operator', 'reviewer'])
  const scope = {
    ...plan,
    scenario: 'approved',
    unit: 'shop',
    post: directory.members[0].roles[0],
    orgVersion: 1,
  }
  assert.equal(planFor(scope, options, scope.scenario).unitName, '装配车间')
  assert.ok(included(scope, actor, auth, 'approved'))
  assert.ok(!included(scope, actor, auth, 'another'))
  assert.ok(!included(scope, actor, { ...auth, company: 'foreign' }, 'approved'))
  assert.ok(!included({ ...scope, unit: 'another' }, actor, auth, 'approved'))
  assert.ok(!included({ ...scope, profile: 'owner' }, actor, auth, 'approved'))
  assert.throws(() => planFor({ ...scope, post: 'outside' }, options, 'approved'))
  assert.throws(() => planFor(scope, options, 'another'))
  assert.throws(() => planFor(scope, trialOptions(auth, 'foreign', ['operator']), 'approved'))
  config.people[0].denied.push(scope.post)
  assert.ok(!included(scope, actor, auth, 'approved'))
  for (const invalid of [{ percent: 0 }, { percent: 100 }, { minimum: 1 }, { limit: 0 }, { arm: 'variant' }])
    assert.ok(!rolloutSchema.safeParse({ ...scope, ...invalid }).success)
})
test('trial comparison excludes missing receipts, respects both entries, reports risks and redacts model signals', () => {
  const pair = (entry: 'agent' | 'native'): Observation[] => [
    { ...impactCase(entry), arm: 'control' },
    {
      ...impactCase(entry, {
        elapsedMs: 25000,
        checks: [{ at: 0, decisionAt: 18000, rejected: false, reason: '' }],
      }),
      arm: 'variant',
    },
  ]
  const rows = [...pair('native'), ...pair('agent')]
  const report = evaluateTrial(rows, plan, 600)
  assert.equal(report.advice, 'expand')
  const justExpanded = evaluatePhase(
    rows.map((r) => ({ ...r, phase: 1 })),
    plan,
    600,
    2,
  )
  assert.equal(justExpanded.advice, 'wait')
  assert.equal(justExpanded.safeToGrow, false)
  assert.equal(justExpanded.stage!.all.control.cases, 0)
  assert.equal(justExpanded.all.variant.cases, 2)
  assert.equal(trialSignals(justExpanded).variant, 0)
  assert.equal(report.all.variant.costFen, 600)
  assert.equal(report.all.control.costFen, 1200)
  assert.equal(report.all.variant.reworkPct, 0)
  assert.ok(report.safeToGrow)
  const signals = JSON.stringify(trialSignals(report))
  assert.doesNotMatch(signals, /支付流水号|sensitive|600|24500|1200|未核对/)
  assert.match(signals, /下降/)
  assert.equal(evaluateTrial([], plan, null).all.variant.costFen, null)
  assert.equal(evaluateTrial([...pair('agent'), ...pair('agent')], plan, 600).advice, 'wait')
  assert.equal(evaluateTrial(rows, { ...plan, minimum: 3 }, 600).safeToGrow, false)
  assert.equal(evaluateTrial(rows, plan, null, '组织过期').paused, true)
  assert.equal(evaluateTrial([...rows, { ...rows[1], state: 'waiting' }], plan, 600).safeToGrow, false)
  assert.equal(evaluateTrial([...rows, { ...rows[1], state: 'error' }], plan, 600).advice, 'rollback')
  assert.equal(evaluateTrial([...rows, { ...rows[1], invalid: true }], plan, 600).paused, true)
  assert.equal(
    evaluateTrial(
      rows.map((x) => ({ ...x, arm: x.arm === 'variant' ? 'control' : 'variant' })),
      plan,
      600,
    ).advice,
    'rollback',
  )
  const worse = rows.map((r) => (r.arm === 'variant' ? { ...r, trace: { ...r.trace!, contribution: 1 } } : r))
  assert.ok(evaluateTrial(worse, plan, 600).risks.includes('经营贡献下降'))
  const slower = rows.map((r) => (r.arm === 'variant' ? { ...r, trace: { ...r.trace!, elapsedMs: 99000 } } : r))
  assert.equal(evaluateTrial(slower, plan, 600).advice, 'revise')
})
test('a reviewed trial isolates default guidance, blocks a stale scope and restores the prior wording by a separate decision', async () => {
  const a = await publishForReview('抽检方案试用', '交接前检查设备清单。')
  const cmd = { ...(await startEdit(a.id, '提交前核对设备编号与所属车间。')), rollout: plan }
  await assert.rejects(run(owner, { ...cmd, rollout: { ...plan, unit: 'unknown' } }), /未获授权/)
  await run(owner, cmd)
  await run(owner, cmd)
  await assert.rejects(run(owner, { ...cmd, rollout: { ...plan, percent: 80 } }), /内容已变化/)
  await assert.rejects(reviewEdit(reviewer, cmd), /灰度范围/)
  const original = (await report(reviewer, a.id)).change!
  const launch = {
    action: 'reviewRevision',
    id: cmd.id,
    request: cmd.request,
    token: cmd.token,
    step: 'approve',
    note: '独立核对范围',
    cursor: (await run(reviewer)).cursor,
    rolloutStamp: original.rolloutStamp,
  }
  await run(reviewer, launch)
  const r = await report(owner, a.id)
  const t = r.trial!
  assert.ok(!r.canPropose && t.canRequest)
  assert.equal(t.result.all.control.cases, 0)
  assert.equal(t.result.all.variant.costFen, null)
  const reader = who('operator', 'reader')
  assert.equal((await listed(reader, a.id))?.guidance, a.guidance)
  assert.doesNotMatch(JSON.stringify(await run(reader)), /提交前核对设备编号与所属车间/)
  await assert.rejects(run(owner, { ...(await startEdit(a.id, '新试用未结束不能覆盖')) }), /已变化/)
  const ask = {
    action: 'requestTrial',
    id: a.id,
    trial: t.id,
    request: randomUUID(),
    stamp: t.stamp,
    step: 'rollback',
    cursor: (await run(owner)).cursor,
    reason: '试用结束后恢复',
  }
  await assert.rejects(run(owner, { ...ask, step: 'expand', percent: 70 }), /样本不足/)
  await assert.rejects(run(owner, { ...ask, step: 'promote' }), /样本不足/)
  await assert.rejects(run(reader, { ...ask, cursor: (await run(reader)).cursor }), /授权/)
  const foreign = who('owner', 'owner', {}, other)
  await assert.rejects(
    run(foreign, { ...ask, cursor: (await run(foreign, state, other)).cursor }, other),
    /授权/,
  )
  await run(owner, ask)
  await run(owner, ask)
  await assert.rejects(run(owner, { ...ask, step: 'revise' }), /重复申请/)
  const decision = async (u: Access, step = 'approve', stamp = t.stamp, request: string = ask.request) =>
    run(u, {
      action: 'decideTrial',
      id: a.id,
      trial: t.id,
      request,
      stamp,
      step,
      cursor: (await run(u)).cursor,
      note: '再次核对结果',
    })
  await assert.rejects(decision(owner), /自行审核/)
  await assert.rejects(decision(who('reviewer', 'owner')), /自行审核/)
  await assert.rejects(decision(reviewer, 'approve', '0'.repeat(64)), /已变化/)
  await decision(reviewer, 'reject')
  await run(owner, { ...ask, request: randomUUID() })
  const withdrawal = (await report(owner, a.id)).trial!.pending!.id
  await decision(owner, 'cancel', t.stamp, withdrawal)
  const request = randomUUID()
  await run(owner, { ...ask, request })
  const results = await Promise.allSettled([
    decision(reviewer, 'approve', t.stamp, request),
    decision(reviewer, 'approve', t.stamp, request),
  ])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  const final = await report(owner, a.id)
  assert.equal(final.trial, undefined)
  assert.equal(final.pastTrials?.[0].state, 'rollback')
  assert.deepEqual(
    final.pastTrials?.[0].history.map((x) => x.state),
    ['approved', 'cancelled', 'rejected'],
  )
  assert.deepEqual(
    final.versions.map((x) => x.wording),
    [a.guidance, cmd.wording, a.guidance],
  )
  assert.ok(final.canPropose)
})

import { performance as operationSummary, reworkInterval } from '../src/optimization.ts'
import {
  operations,
  planExperiments,
  recordPlans,
  dismiss,
  contributionDrop,
} from '../src/experiment-planner.ts'
import type { Governance, Report } from '../examples/governance.ts'
import type { Trial } from '../examples/knowledge-trial.ts'

test('rework difference is expressed in percentage points with asymmetric score limits even at zero or one', () => {
  assert.equal(reworkInterval(0, 0, 1, 2), undefined)
  const small = reworkInterval(1, 1, 0, 1)!
  assert.equal(small.change, -100)
  assert.ok(Math.abs(small.interval[0] + 100) < 0.00001)
  assert.ok(small.interval[1] > 12 && small.interval[1] < 13)
  const large = reworkInterval(80, 200, 20, 200)!
  assert.ok(large.interval[0] < -30 && large.interval[1] < 0)
  const reverse = reworkInterval(20, 200, 80, 200)!
  assert.ok(Math.abs(large.interval[1] + reverse.interval[0]) < 1e-10)
  assert.ok(reworkInterval(2, 10, 2, 10)!.interval[1] > 0)
})

const date30 = Date.UTC(2026, 5, 2)
const outcome = (key: string, amount: number, patch: Partial<Observation> = {}): Observation => ({
  ...impactCase('native', { key, contribution: amount }),
  closed: date30,
  steps: ['shared', 'refund'],
  ...patch,
})
const withTest = (id: string, scenario: string, trial: string, fee: number | null = 600) =>
  ({
    id,
    scenario,
    title: scenario,
    trial: { id: trial, version: 2, phase: 2, plan, result: { paused: false } } as Trial,
    versions: [{ number: 2, tracking: { forecast: { settings: { unitCostFen: fee } } } }],
  }) as Report
test('benefit ledger counts each signed case once, separates entry, phase, scope, price and shared nodes', () => {
  const r = withTest('knowledge', 'settlement', 't1'),
    s = withTest('allocation', 'cost', 't2', null)
  const one = { trial_id: 't1', phase: 1 },
    two = { lesson_id: 'allocation', trial_id: 't2', phase: 1 }
  const rows = [
    outcome('c', 100, { ...one, arm: 'control' }),
    outcome('v', 120, { ...one, arm: 'variant' }),
    outcome('z', 110, { ...one, arm: 'variant' }),
    outcome('z', 110, { lesson_id: 'second' }),
    outcome('no-pair', 50000, { ...one, arm: 'variant', phase: 2 }),
    outcome('entry', 4000, { ...one, arm: 'control', entry: 'agent' }),
    outcome('x', 200, { ...two, steps: ['shared'], arm: 'control' }),
    outcome('y', 150, { ...two, steps: ['shared'], arm: 'variant' }),
    outcome('old', -150, { closed: date30 - 8 * 86400000 }),
    outcome('hidden', 110, { lesson_id: 'other-tenant' }),
    outcome('bad', 111, { invalid: true }),
    outcome('unverified', 111, { resolved: false }),
    outcome('open', 111, { state: 'waiting' }),
  ]
  const summary = operationSummary([r, s, { ...r, id: 'second', trial: undefined }], rows, date30)
  const [week, month] = summary.windows
  assert.equal(summary.excluded, 3)
  assert.equal(week.total.cases, 7)
  assert.equal(week.previous!.contribution, -150)
  assert.equal(week.total.contribution, 54680)
  assert.equal(month.total.contribution, 54530)
  assert.equal(month.trend.length, 2)
  assert.equal(month.total.paired, 3)
  assert.equal(month.total.delta, -20)
  assert.equal(month.total.priced, 2)
  assert.equal(month.total.reviewSaving, 0)
  assert.equal(month.shared.length, 1)
  assert.equal(month.shared[0].cases, 8)
  assert.equal(month.shared[0].step, 'shared')
  assert.equal(month.byScenario.find((s) => s.name === 'cost')!.totals.reviewSaving, null)
  assert.ok(summary.evidence.some((e) => e.phase === 2 && !e.interval && e.caveats.includes('缺少对照')))
  assert.doesNotMatch(JSON.stringify(summary), /sensitive|未核对|other-tenant|no-pair|hidden/)
})
test('overlapping experiments, unpriced reviews and simulation amounts cannot inflate the result', () => {
  const r = withTest('knowledge', 'one', 't1'),
    s = withTest('two', 'one', 't2')
  const overlap = [
    outcome('dup', 180, { arm: 'variant', trial_id: 't1', phase: 1 }),
    outcome('dup', 180, { lesson_id: 'two', arm: 'variant', trial_id: 't2', phase: 1 }),
    outcome('ctrl', 150, { arm: 'control', trial_id: 't1', phase: 1 }),
  ]
  const ledger = operationSummary([r, s], overlap, date30)
  assert.equal(ledger.windows[0].total.contribution, 330)
  assert.equal(ledger.windows[0].total.delta, null)
  assert.ok(ledger.evidence.some((e) => e.caveats.some((x) => x.includes('重叠'))))
  const real = outcome('settled', -10)
  real.trace!.synthetic = false
  const business = operationSummary([r, s], [...overlap, real], date30)
  assert.equal(business.source, 'business')
  assert.equal(business.windows[0].total.contribution, -10)
  assert.equal(business.windows[0].total.cases, 1)
  assert.equal(operationSummary([], overlap, date30).windows[0].total.contribution, null)
})

test('optimization actions require scoped governance and a matching fresh opportunity under the enterprise cursor', async () => {
  const d = await ask(manager, '业务优化运营中心')
  assert.ok(d.memory?.governance?.operations)
  const key = 'f'.repeat(64)
  const otherManager = who('manager', 'manager', {}, other)
  const limited = who('manager', 'limited', { orders: ['allowed'], scope: 'orders', entries: ['agent'] })
  assert.equal((await run(limited)).memory?.governance, undefined)
  for (const actor of [op, limited, reviewer]) {
    const cursor = (await run(actor)).cursor
    await assert.rejects(run(actor, { action: 'planExperiments', keys: [key], cursor }), /权限/)
    await assert.rejects(run(actor, { action: 'dismissExperiment', key, cursor }), /权限/)
  }
  const x = { action: 'planExperiments', keys: [key], cursor: d.cursor }
  await assert.rejects(run(otherManager, x, other), /身份/)
  await assert.rejects(run(manager, x), /没有这项/)
  await assert.rejects(run(manager, { ...x, keys: [key, key] }))
  await assert.rejects(run(manager, { ...x, percent: 99 }))
  await assert.rejects(run(manager, { action: 'dismissExperiment', key, cursor: d.cursor }), /没有这项/)
})
test('planner writes one scoped draft, sends only aggregate signals and honors dismissal and changed evidence', async () => {
  const note = await publishForReview('分拣交接复核', '复核分拣记录与当班交接表。')
  const source = await report(owner, note.id)
  const r = { ...source, scenario: 'allowed' }
  const actor = { space, issuer: 'enterprise', profile: 'owner', member: 'owner', policy: 1 }
  const rows = ['one-private', 'two-private'].map((k) =>
    outcome(k, 567891, { lesson_id: note.id, revision: source.revision, closed: Date.now() }),
  )
  const collect = (samples = rows, reports = [r]) => db.begin((tx) => operations(tx, actor, reports, samples))
  assert.equal((await collect(rows.slice(0, 1))).briefs.length, 0)
  assert.equal((await collect(rows, [{ ...r, canPropose: false }])).briefs.length, 0)
  const g = { reports: [r], operations: await collect() } as Governance
  const [b] = g.operations.briefs
  assert.ok(!b.draft && b.scope.percent === 20)
  const env = { ...process.env }
  try {
    process.env.STUDIO_AI_PROVIDER = '97api'
    process.env.API97_GEMINI_KEY = 'test'
    let calls = 0
    const plans = await planExperiments(g, [b.key], async (_, init) => {
      calls++
      assert.doesNotMatch(String(init?.body), /分拣|567891|private|支付流水号|allowed/)
      return Response.json({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: JSON.stringify({ items: [{ index: 0, tactic: 'compare' }] }) }] },
          },
        ],
      })
    })
    assert.equal(calls, 1)
    assert.equal(plans[0].source, 'model')
    const fallback = await planExperiments(g, [b.key], async () => Response.json({}, { status: 503 }))
    assert.equal(fallback[0].source, 'local')
    await assert.rejects(
      db.begin((tx) =>
        recordPlans(tx, actor, 'owner', { ...g, operations: { ...g.operations, briefs: [] } }, plans),
      ),
      /没有这项/,
    )
    for (let i = 0; i < 2; i++) await db.begin((tx) => recordPlans(tx, actor, 'owner', g, plans))
    const fresh = { ...g, operations: await collect() }
    assert.match(fresh.operations.briefs[0].draft!.wording, /交叉核对/)
    assert.deepEqual(
      await planExperiments(fresh, [b.key], async () => {
        throw Error('duplicate')
      }),
      [],
    )
    const records = await db`select * from optimization_briefs where space=${space} and lesson_id=${note.id}`
    assert.equal(records.length, 1)
    await db.begin((tx) => dismiss(tx, actor, 'owner', fresh, b.key))
    assert.equal((await collect()).briefs.length, 0)
    assert.notEqual(
      (await collect([...rows, { ...rows[1], trace: { ...rows[1].trace!, key: 'next' } }])).briefs[0].key,
      b.key,
    )
  } finally {
    for (const k of ['STUDIO_AI_PROVIDER', 'API97_GEMINI_KEY'])
      if (env[k] === undefined) delete process.env[k]
      else process.env[k] = env[k]
  }
})

test('declining contribution requires two comparable periods in each entry and handles negative baselines', () => {
  const cases = (base: number, recent: number, agent = recent) =>
    (['native', 'agent'] as const).flatMap((entry) =>
      Array.from({ length: 10 }, (_, i) =>
        outcome(entry + i, i < 5 ? base : entry === 'native' ? recent : agent, {
          entry,
          rework: false,
          closed: date30 - (i < 5 ? 20 : 1) * 86400000,
        }),
      ),
    ) as (Observation & { trace: ImpactTrace })[]
  assert.equal(contributionDrop(cases(200, 180), date30), true)
  assert.equal(contributionDrop(cases(200, 180).slice(1), date30), false)
  assert.equal(contributionDrop(cases(200, 170, 201), date30), false)
  assert.equal(contributionDrop(cases(200, 181), date30), false)
  assert.equal(contributionDrop(cases(-200, -240), date30), true)
  assert.equal(contributionDrop(cases(0, -40), date30), false)
})

import { request as readObjective, evaluate as checkGoal } from '../src/objective-measures.ts'
import { patrol } from '../src/objective-worker.ts'
import { planObjectives } from '../src/objective-planner.ts'
import { goalQuestion, type Reading } from '../examples/objectives.ts'

test('target values, relative changes, percentage points, guardrails and missing data are distinct', () => {
  const q = '未来14天把返工率降低20%，每案贡献不下降，每6小时巡检，每3天复盘'
  assert.equal(goalQuestion(q), true)
  const s = readObjective(q).resolve(50, 'all')
  assert.deepEqual(s, {
    metric: 'rework',
    days: 14,
    hours: 6,
    reportDays: 3,
    target: 40,
    scope: 'all',
    protect: true,
  })
  assert.equal(readObjective('返工率降低20个百分点').resolve(50, 'all').target, 30)
  assert.equal(readObjective('返工率降至20%').resolve(50, 'all').target, 20)
  assert.equal(readObjective('平均处理时长缩短至90秒').resolve(3, 'all').target, 1.5)
  assert.equal(readObjective('每案经营贡献至少100元').resolve(20, 'all').target, 100)
  for (const text of [
    '返工率提升至80%',
    '返工率降至110%',
    '字段完整率降到80%',
    '返工率降低',
    '返工率降至10元',
    '资料覆盖率提升至90%，每2分钟巡检',
    '返工率降低50%，处理时长缩短10分钟',
  ]) {
    assert.throws(() => readObjective(text).resolve(60, 'all'))
  }
  const r: Reading = { source: 'synthetic', n: 10, rev: 1, value: 50, average: 2, segments: [] }
  assert.equal(checkGoal(s, r, { ...r, value: 39, average: 1 }).signal, 'risk')
  assert.equal(checkGoal(s, r, { ...r, value: null, n: 0 }).signal, 'waiting')
  assert.equal(checkGoal(s, r, { ...r, value: 40 }).signal, 'met')
  assert.equal(checkGoal(s, r, r).gap, 10)
})
test('patrol model sees flags only and cannot author actions, names, routing, numerical targets or approvals', async () => {
  const spec = readObjective('每案经营贡献至少918273元').resolve(250, 'all')
  const row = {
    name: 'unpublished customer',
    steps: [{ name: 'private desk', title: 'client name', post: 'member' }],
    stamp: 'customer ids',
    id: 'unsafe id',
    n: 7,
    value: 42351,
  }
  const r: Reading = { source: 'live', n: 7, value: row.value, rev: 1, segments: [row] }
  const old = { ...process.env }
  try {
    process.env.STUDIO_AI_PROVIDER = '97api'
    process.env.API97_GEMINI_KEY = 'test'
    process.env.STUDIO_AI_MODEL = 'gemini-4-neon'
    for (const valid of [true, false]) {
      let safe = false
      const proposals = await planObjectives(spec, checkGoal(spec, r, r), [row], async (_, init) => {
        safe = !/918273|42351|unpublished|private desk|customer ids|unsafe id|client name/.test(
          String(init?.body),
        )
        const text = JSON.stringify(valid ? { tactics: ['handoff'] } : { tactics: ['handoff'], approved: true })
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: text } }] })
      })
      assert.ok(safe)
      assert.equal(proposals[0].proposal.source, valid ? 'model' : 'local')
      assert.deepEqual(proposals[0].proposal.steps, row.steps)
    }
  } finally {
    process.env = old
  }
})
test('objectives require a fresh baseline, distinct reviewer, grant and scoped cursor. A failed or stolen lease cannot commit twice', async () => {
  const account = who('owner', 'goal-user')
  const question = '30天内将资料覆盖率提升至100%，每小时巡检，每天复盘'
  const denied = await ask(account, question)
  const id = randomUUID()
  const create = { action: 'submitGoal', cursor: denied.cursor, id, token: denied.goals!.preview!.token }
  await assert.rejects(run(account, create), /委托/)
  account.view.mode = 'demo'
  const fresh = await ask(account, question)
  create.cursor = fresh.cursor
  await assert.rejects(run(account, { ...create, token: '9'.repeat(64) }), /基线/)
  const draft = await run(account, create)
  const g = draft.goals!.items.find((x) => x.id === id)!
  assert.equal(g.stage, 'pending')
  assert.equal(g.spec.target, 100)
  assert.equal(await patrol(db, async () => account, fetch, space), false)
  const decision = { action: 'decideGoal', step: 'approve', id, revision: g.revision, note: '独立核对采集范围' }
  const act = async (a: Access, x: object) => run(a, { ...x, cursor: (await run(a)).cursor })
  for (const bad of [account, manager, op, who('reviewer', account.view.subject)]) {
    await assert.rejects(act(bad, decision))
  }
  const outsider = who('reviewer', 'independent', {}, other)
  const away = await run(outsider, state, other)
  assert.deepEqual(away.goals!.items, [])
  await assert.rejects(run(outsider, { ...decision, cursor: away.cursor }, other), /范围/)
  assert.equal((await run(op)).goals, undefined)
  await act(reviewer, decision)
  await assert.rejects(act(reviewer, decision))
  const get = async () => (await run(account)).goals!.items.find((x) => x.id === id)!
  await db`update objectives set lease=${randomUUID()}, lease_until=now()+interval '1 hour' where space=${space} and id=${id}`
  assert.equal(await patrol(db, async () => account, fetch, space), false)
  const due = () =>
    db`update objectives set next_at=now()-interval '1 second',report_at=now()-interval '1 second',lease_until=now()-interval '1 second' where space=${space} and id=${id}`
  await due()
  const runOnce = () => patrol(db, async () => account, fetch, space)
  assert.deepEqual((await Promise.all([runOnce(), runOnce()])).sort(), [false, true])
  let view = await get()
  assert.equal(view.checks.length, 1)
  assert.ok(view.checks[0].recap)
  assert.equal(view.checks[0].signal, 'behind')
  assert.ok(view.plans.length)
  const first = view.plans[0]
  const plan = {
    action: 'goalPlan',
    step: 'approve',
    goal: id,
    id: first.id,
    revision: first.revision,
    note: '核实资料覆盖率',
  }
  await assert.rejects(act(account, plan))
  await act(reviewer, plan)
  await assert.rejects(act(reviewer, plan))
  const finish = { ...plan, step: 'complete', revision: first.revision + 1, note: '交接反馈不代表已发布' }
  await assert.rejects(act(manager, finish))
  await act(account, finish)
  await assert.rejects(act(account, finish))
  await runOnce()
  view = await get()
  assert.equal(view.checks.length, 2)
  assert.equal(view.plans.length, new Set(view.plans.map((p) => p.segment)).size)
  assert.equal(view.checks[0].reading.value, view.baseline.value)
  assert.equal(view.plans.find((t) => t.id === first.id)?.stage, 'measuring')
  const lifecycle = async (step: string) =>
    act(account, { ...decision, step, revision: (await get()).revision })
  await lifecycle('pause')
  assert.equal(await runOnce(), false)
  await lifecycle('resume')
  let calls = 0
  await patrol(db, async () => (++calls === 1 ? account : manager), fetch, space)
  view = await get()
  assert.equal(view.stage, 'blocked')
  assert.equal(view.checks.length, 2)
  await lifecycle('resume')
  await due()
  await db`update objectives set deadline=now()-interval '1 millisecond' where space=${space} and id=${id}`
  await runOnce()
  view = await get()
  assert.equal(view.stage, 'finished')
  assert.equal(view.checks.length, 3)
  assert.ok(view.checks[0].recap)
  assert.equal(await runOnce(), false)
})

import { aggregateCases } from '../src/objective-sources.ts'
import { impactRows as signedRows } from '../src/knowledge-impact.ts'
test('shared receipts do not multiply contribution or lose a rejection, independent of join order', () => {
  const a = outcome('joint', 10555, { lesson_id: 'one', rework: false })
  const b = outcome('joint', 10555, { lesson_id: 'two', rework: true })
  const c = outcome('second', -1555, { entry: 'agent', rework: false })
  for (const list of [
    [a, b, c],
    [b, c, a],
  ]) {
    const results = aggregateCases(signedRows(list), 'rework')
    assert.deepEqual(results, { n: 2, native: 1, agent: 1, average: 45, value: 50 })
  }
})
test('ontology-only scopes work without a case connector, unknown restrictions never widen to the enterprise', async () => {
  const scoped = await ask(owner, '仅针对车间将字段完整率提升至100%')
  assert.deepEqual(
    scoped.goals?.preview?.baseline.segments.map((x) => x.name),
    ['车间'],
  )
  const otherScope = await ask(owner, '仅针对未登记类型将资料覆盖率提升至100%')
  assert.ok(otherScope.goals?.hint)
  assert.equal(otherScope.goals?.preview, undefined)
  const query = await ask(owner, '仅针对设备将关联覆盖率提升至100%')
  assert.equal(query.goals?.preview?.baseline.source, 'graph')
  const limited = who('manager', 'limited', { orders: ['allowed'], scope: 'orders', entries: ['native'] })
  assert.equal((await run(limited)).goals, undefined)
  const a = who('owner', 'draft')
  a.view.mode = 'demo'
  const d = await ask(a, '30天内将资料覆盖率提升至100%')
  const token = d.goals!.preview!.token
  const id = randomUUID()
  await run(a, { action: 'submitGoal', token, id, cursor: d.cursor })
  await db.begin((tx) =>
    addObject(tx, space, owner.actor, { kind: 'Room', code: 'ROOM4', namespace: 'demo', title: '四号车间' }),
  )
  const approve = {
    action: 'decideGoal',
    step: 'approve',
    id,
    revision: 1,
    note: '审核前依据变化',
    cursor: (await run(reviewer)).cursor,
  }
  await assert.rejects(run(reviewer, approve), /基线/)
  const d2 = await run(reviewer, { ...approve, step: 'return' })
  assert.equal(d2.goals!.items.find((x) => x.id === id)?.stage, 'returned')
})

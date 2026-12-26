import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { pool, migrate } from '../src/db.ts'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy, type Profile } from '../examples/access.ts'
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

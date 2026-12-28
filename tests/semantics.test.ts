import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool } from '../src/db.ts'
import { saveModel, addObject, addLink, submit, decide } from '../src/catalog.ts'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy, type Profile } from '../examples/access.ts'
import { desk } from '../src/workspace.ts'
import type { Access } from '../src/access.ts'
import { aliasRequest, resolveTerms, type Translation } from '../examples/semantics.ts'
import { definition as retail } from '../solutions/haohu/index.ts'
import { returns } from '../solutions/haohu/return-rules.ts'
import { editRules, simulate } from '../src/rulebook.ts'
import { center } from '../src/config-center.ts'
import { withLanguage } from '../src/response-language.ts'
import { verifyNewNames, configTerms } from '../src/semantics.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  space = randomUUID(),
  other = randomUUID()
const directory = demoDirectory()
const policy = firstPolicy(directory, directory.members[0], true)
function who(key: string, member = key, s = space, overrides: Partial<Profile> = {}): Access {
  const current = { ...policy.profiles.find((p) => p.key === key)!, ...overrides }
  const user = { ...directory.members[0], key: member, local: false }
  return {
    identity: { directory, user, issuer: 'org', mode: 'session' },
    policy,
    actor: { id: member, role: current.role },
    spaces: [{ id: s, title: s }],
    session: {
      subject: member,
      issuer: 'org',
      selected: new Map([[s, key]]),
      confirmed: true,
      last: Date.now(),
    },
    view: { version: 1, current, choices: [], subject: member, label: member, mode: 'session' },
  }
}
const owner = who('owner'),
  reviewer = who('reviewer'),
  op = who('operator')
const state = (a = owner) => desk(db, a.spaces[0].id, a, { action: 'status' })
const call = async (a: Access, body: object, lang = 'en') => {
  const { cursor } = await state(a)
  return withLanguage(lang, () =>
    desk(db, a.spaces[0].id, a, { cursor, ...body }, async () => {
      throw Error('Local only')
    }),
  )
}
const ask = (question: string, a = owner, lang = 'en') => call(a, { action: 'ask', question }, lang)
const get = async (key: string, a = owner) => (await state(a)).terms!.assets.find((t) => t.id === key)!
const command = async (target: string, text: Translation, a = owner) => {
  const { stamp, version } = await get(target, a)
  return { action: 'submitTerm', target, text, id: randomUUID(), version, stamp }
}
const approve = (id: string, a = reviewer, decision = 'published') =>
  call(a, { action: 'decideTerm', id, decision, note: '依据原始规范 · checked' })
async function publish(target: string, text: Translation, a = owner, b = reviewer) {
  const draft = await command(target, text, a)
  await call(a, draft)
  await approve(draft.id, b)
}
const pair = (zh: string, en: string, alias: string, term: string) => ({
  zh: { name: zh, definition: zh + '的业务口径', aliases: [alias], terms: ['企业' + zh] },
  en: { name: en, definition: 'Definition for ' + en, aliases: [en + ' alias'], terms: [term] },
})
const machine = pair('生产机械', 'Machine', '机台', 'Production asset')
const definition = {
  types: ['Device', 'Room'].map((key, i) => ({
    key,
    label: i ? '车间' : '设备',
    fields: [{ key: 'memo', label: '说明', type: 'string' as const, required: false }],
  })),
  links: [{ key: 'in_room', label: '归属', from: 'Device', to: 'Room' }],
  rules: [
    {
      key: 'checked',
      label: '已检查',
      statement: '按点检规范核对状态',
      target: 'Device',
      candidate: randomUUID(),
      batch: randomUUID(),
    },
  ],
}
before(async () => {
  await migrate(db)
  await db.begin(async (tx) => {
    for (const s of [space, other]) {
      await tx`insert into spaces(id,title) values(${s},'Enterprise')`
      await tx`insert into access_versions(space,version,issuer,policy,author,reason) values(${s},1,'org',${tx.json(policy)},'owner','test')`
      await saveModel(tx, s, owner.actor, { definition, seq: 0, note: '发布测试模型' }, true, true)
    }
    const record = async (kind: string, code: string, title: string) =>
      (await addObject(tx, space, owner.actor, { kind, code, title, namespace: 'demo' })).id
    const device = await record('Device', 'M99', '车床 · 原值')
    const room = await record('Room', 'W99', '一号车间')
    await addLink(tx, space, owner.actor, {
      fromId: device,
      toId: room,
      relation: 'in_room',
      basis: '登记表第三条',
    })
    await tx`insert into scenarios(space,code,label,object_ids) values(${space},'allowed','演练',${tx.json({ Device: device })})`
    const { id } = await submit(tx, space, owner.actor, {
      objectId: device,
      title: '设备台账',
      ref: 'source-1',
      locator: 'Row 1',
      excerpt: '不得改写原始值',
      values: { memo: '原始备注 88' },
      audience: 'business',
    })
    await decide(tx, space, reviewer.actor, id, { decision: 'publish', reason: '依据准确' })
  })
})
after(() => db.end())

test('unpublished terms stay private, require a second principal and support safe retries', async () => {
  const draft = await command('type:Device', machine)
  await assert.rejects(call(op, draft), { status: 403 })
  await call(owner, draft)
  await call(owner, draft)
  await assert.rejects(call(owner, { ...draft, text: pair('另一个', 'Different', '其他', 'Secret') }))
  await assert.rejects(call(owner, { ...draft, id: randomUUID() }))
  assert.doesNotMatch(JSON.stringify(await state(op)), /Production asset/)
  await assert.rejects(approve(draft.id, who('reviewer', 'owner')), { status: 403 })
  await assert.rejects(approve(draft.id, who('reviewer', 'reader', other)), { status: 404 })
  await approve(draft.id)
  await approve(draft.id)
  assert.equal((await get('type:Device')).version, 1)
  await assert.rejects(call(owner, { ...draft, id: randomUUID() }))
  await assert.rejects(approve(draft.id, reviewer, 'returned'))
  assert.equal((await state()).terms!.assets.filter((a) => a.version).length, 1)
})
test('Chinese, English, mixed text, plurals and full-width characters resolve the same records', async () => {
  await assert.rejects(
    verifyNewNames(db, space, 'org', owner.view.current, definition, [], {
      title: 'Test',
      summary: 'Duplicate',
      reuse: [],
      types: [{ key: 'Duplicate', label: 'Production asset', fields: [] }],
      links: [],
      rules: [],
      routes: [],
      access: [],
    }),
    /type:Device/,
  )
  const raw = await ask('查询机台记录', op, 'zh-CN')
  for (const q of [
    'Show MACHINE records',
    'Show production-assets records',
    '查ＰＲＯＤＵＣＴＩＯＮ　ＡＳＳＥＴ记录',
    'Show 机台 records',
  ]) {
    const result = await ask(q, op)
    assert.deepEqual(result.terms?.match?.ids, ['type:Device'])
    assert.deepEqual(result.result, raw.result)
  }
  assert.match(JSON.stringify(raw.result), /原始备注 88/)
  assert.deepEqual(resolveTerms(raw.terms!.assets, 'machinery'), { ids: [], ambiguous: false })
  assert.equal(aliasRequest('为机台新增别名“生产线设备”')?.name, '生产线设备')
  assert.equal(aliasRequest('Add alias "Mill" to Machine')?.subject, 'Machine')
})
test('property, link and declared rule references preserve evidence and inherit record and menu scope', async () => {
  await publish('field:Device.memo', pair('交接备注', 'Shift notes', '值班说明', 'Handover log'))
  await publish('link:in_room', pair('设备归属', 'Located in', '车间归属', 'Workshop assignment'))
  await publish('policy:checked', pair('点检要求', 'Inspection policy', '检查规范', 'Inspection standard'))
  const lhs = await ask('查看值班说明的依据', op, 'zh-CN')
  const rhs = await ask('Show evidence for handover log', op)
  assert.deepEqual(lhs.result, rhs.result)
  assert.match(JSON.stringify(lhs.result), /不得改写原始值/)
  for (const [zh, en, id] of [
    ['车间归属', 'Workshop assignment', 'link:in_room'],
    ['检查规范', 'Inspection standard', 'policy:checked'],
  ]) {
    for (const q of ['解释' + zh, 'What does ' + en + ' mean?'])
      assert.deepEqual((await ask(q)).terms?.match?.ids, [id])
  }
  const narrow = who('operator', 'narrow', space, { scope: 'orders', orders: ['allowed'], entries: ['native'] })
  const scoped = await state(narrow)
  assert.doesNotMatch(JSON.stringify(scoped), /Workshop assignment|Inspection standard|W99|type:Room/)
  assert.ok(scoped.terms!.assets.some((a) => a.id === 'field:Device.memo'))
  await assert.rejects(
    call(owner, {
      ...(await command('type:Room', pair('工厂', 'Factory', '厂房', 'Building'))),
      text: pair('工厂', '厂房', '厂房', 'Building'),
    }),
  )
})
test('same alias in another company resolves independently, with no lookup by a foreign cursor or issuer', async () => {
  const foreign = who('owner', 'owner', other)
  await publish(
    'type:Room',
    pair('外部生产区', 'External shop', '机台', 'Production asset'),
    foreign,
    who('reviewer', 'reviewer', other),
  )
  assert.deepEqual((await ask('解释机台', foreign)).terms!.match!.ids, ['type:Room'])
  assert.deepEqual((await ask('解释机台')).terms!.match!.ids, ['type:Device'])
  assert.doesNotMatch(JSON.stringify(await state(foreign)), /Handover log|Inspection standard|原始备注/)
  await assert.rejects(
    desk(db, other, foreign, { action: 'ask', cursor: (await state()).cursor, question: '机台' }),
  )
  await assert.rejects(desk(db, other, owner, { action: 'status' }), { status: 403 })
  await assert.rejects(state({ ...owner, identity: { ...owner.identity, issuer: 'elsewhere' } }), {
    status: 403,
  })
})
test('one approved article works in both languages only while its source and audience allow it', async () => {
  const view = await state()
  const signal = view.memory!.candidates.find((c) => c.source === 'manual')!
  const id = randomUUID()
  await call(owner, {
    action: 'submitKnowledge',
    id,
    key: signal.key,
    category: signal.category,
    title: '交班要求',
    guidance: '交班前核对机台的值班说明。',
    evidence: '交班制度第四条',
    audience: ['owner', 'reviewer', 'operator'],
    days: 30,
  })
  await call(reviewer, { action: 'reviewKnowledge', step: 'approve', revision: 1, id, note: '与依据一致' })
  await publish('knowledge:' + id, pair('交接制度', 'Shift policy', '交接规定', 'Shift procedure'))
  for (const q of [
    '查询企业知识 生产机械',
    'Find shared knowledge for production assets',
    'Find shared knowledge for shift procedure',
    '查询共享知识 交接规定',
  ]) {
    const data = await ask(q, op)
    assert.deepEqual(data.memory?.matched, [id], q)
    assert.equal(data.memory!.items.find((i) => i.id === id)?.guidance, '交班前核对机台的值班说明。')
  }
  assert.doesNotMatch(JSON.stringify(await state(who('manager'))), /Shift procedure|交班前核对机台/)
  await call(owner, { action: 'reviewKnowledge', step: 'withdraw', id, revision: 2, note: '使用新依据' })
  assert.ok(!(await get('knowledge:' + id, op)))
  assert.deepEqual((await ask('Find shared knowledge for shift procedure', op)).memory!.matched, [])
})
test('model receives only canonical matches, not a glossary dump, and wrong-target edits require clarification', async () => {
  const q = 'Rename production asset to Workshop asset'
  const result = await configTerms(db, space, 'org', owner.view.current, definition, [], q)
  assert.deepEqual(result, { ids: ['type:Device'], ambiguous: false })
  Object.assign(process.env, {
    STUDIO_AI_PROVIDER: 'gemini',
    STUDIO_AI_MODEL: 'fixture',
    GEMINI_API_KEY: 'fixture',
  })
  try {
    let target = 'Room'
    const fake: typeof fetch = async (_url, req) => {
      const input = JSON.parse(JSON.parse(String(req?.body)).contents[0].parts[0].text)
      assert.deepEqual(input.目录.references, result)
      assert.doesNotMatch(JSON.stringify(input), /Handover log|不得改写原始值|原始备注|交班制度/)
      return Response.json({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    mode: 'edit',
                    title: 'Rename',
                    changes: [{ kind: 'label', target: 'object', key: target, label: 'Workshop asset' }],
                  }),
                },
              ],
            },
          },
        ],
        usageMetadata: { totalTokenCount: 52 },
      })
    }
    const response = await center(db, space, owner, null, 'converse', { text: q }, fake)
    assert.equal('stage' in response && response.stage, 'clarifying')
    target = 'Device'
    for (const text of [q, '把机台显示名改为 Workshop asset']) {
      const draft = await center(db, space, owner, null, 'converse', { text }, fake)
      assert.ok('id' in draft && 'stage' in draft && draft.stage === 'draft')
      const [saved] = await db`select body from configuration_plans where space=${space} and id=${draft.id}`
      assert.equal(saved.body.turns[0].text, text)
      assert.equal(saved.body.value.edits[0].key, 'Device')
      await center(db, space, owner, null, 'preview', { id: draft.id, revision: 1 }, fake)
      assert.equal((await get('type:Device')).label, '设备')
    }
  } finally {
    for (const key of ['STUDIO_AI_PROVIDER', 'STUDIO_AI_MODEL', 'GEMINI_API_KEY']) delete process.env[key]
  }
})
test('shared aliases prompt for a choice, never merge records, and longer phrases win', async () => {
  await publish('type:Room', pair('生产车间', 'Workshop', '机台', 'Production asset'))
  const match = await ask('Show production asset records', op)
  assert.ok(match.terms!.match!.ambiguous)
  assert.deepEqual(match.result?.lines, [])
  assert.deepEqual((await ask('Define type:Room', op)).terms!.match!.ids, ['type:Room'])
  assert.deepEqual((await ask('Define workshop assignment', op)).terms!.match!.ids, ['link:in_room'])
  assert.equal((await ask('Show records for type:Device', op)).result!.title, '车床 · 原值 · M99')
})
test('revisions retain the original record and source and stop matching once the source changes', async () => {
  const raw = () =>
    db`select o.id,o.title,f.val,e.excerpt from objects o join facts f on o.id=f.object_id and o.space=f.space join evidence e on f.id=e.fact_id and f.space=e.space where o.space=${space}`
  const before = await raw()
  const draft = await command('type:Device', pair('机械设备', 'Mill', '机具', 'Machining centre'))
  await call(owner, draft)
  const old = await get('type:Device')
  assert.equal(old.version, 1)
  assert.equal(old.text!.en.name, 'Machine')
  await approve(draft.id, reviewer, 'returned')
  assert.equal((await get('type:Device')).returned, '依据原始规范 · checked')
  const next = { ...draft, id: randomUUID() }
  await call(owner, next)
  await approve(next.id)
  assert.equal((await get('type:Device')).version, 2)
  assert.deepEqual((await ask('Define machining centre')).terms?.match?.ids, ['type:Device'])
  const stale = await command('type:Device', machine)
  await call(owner, stale)
  await db.begin((tx) =>
    saveModel(
      tx,
      space,
      owner.actor,
      {
        seq: 1,
        note: '原定义变更',
        definition: {
          ...definition,
          types: definition.types.map((t) => (t.key === 'Device' ? { ...t, label: '新标签' } : t)),
        },
      },
      true,
    ),
  )
  await assert.rejects(approve(stale.id), /变化/)
  assert.ok((await get('type:Device')).stale)
  assert.deepEqual((await ask('Define machining centre')).terms?.match?.ids, [])
  await approve(stale.id, owner, 'withdrawn')
  assert.deepEqual(await raw(), before)
})

test('retail terms resolve the active refund and contribution steps without changing any baseline result', async () => {
  const s = randomUUID(),
    author = who('owner', 'maker', s),
    checker = who('reviewer', 'checker', s)
  await db.begin(async (tx) => {
    await tx`insert into spaces(id,title) values(${s},'Retail lab')`
    await tx`insert into access_versions(space,version,issuer,policy,author,reason) values(${s},1,'org',${tx.json(policy)},'owner','test')`
    await saveModel(tx, s, author.actor, { definition: retail, seq: 0, note: 'Retail test' }, true)
  })
  const program = returns.map(({ step, label, expression }) => ({ step, label, expression }))
  const baseline = simulate(s, retail, program)
  const evaluated = await editRules(db, s, author.actor, 'simulate', { modelRev: 1, parent: null, program })
  assert.ok('rev' in evaluated)
  const rev = evaluated.rev
  const request = { rev, note: 'Check published thresholds' }
  await editRules(db, s, author.actor, 'submit', request)
  await editRules(db, s, checker.actor, 'review', { ...request, accept: true })
  await editRules(db, s, author.actor, 'publish', request)
  const terms = (await state(author)).terms!.assets
  assert.deepEqual(
    terms.filter((a) => !a.text?.zh.definition || !a.text.en.definition).map((a) => a.id),
    [],
  )
  assert.equal(terms.filter((a) => a.kind === 'rule').length, program.length)
  console.log('retail glossary', terms.length, 'baseline checks', baseline.passed, baseline.total)
  for (const [id, zh, en] of [
    ['O09', '到账核对', 'refund reconciliation'],
    ['R12', '经营贡献核算', 'operating contribution'],
  ]) {
    const cn = await ask('解释' + zh, author, 'zh-CN')
    const english = await ask('Define ' + en, author)
    assert.deepEqual(cn.terms!.match, { ids: ['rule:' + id], ambiguous: false })
    assert.deepEqual(cn.terms!.match, english.terms!.match)
  }
  await publish(
    'rule:O09',
    pair('到账确认', 'Settlement verification', '回款核对', 'Refund matching'),
    author,
    checker,
  )
  const live = (await db`select program,report from rule_versions where space=${s} and rev=${rev}`)[0]
  assert.deepEqual(live.program, program)
  assert.deepEqual(simulate(s, retail, live.program), baseline)
  assert.deepEqual(live.report, baseline)
  assert.deepEqual((await ask('Define refund matching', author)).terms!.match!.ids, ['rule:O09'])
})

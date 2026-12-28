import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool } from '../src/db.ts'
import { saveModel } from '../src/catalog.ts'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy, type Profile } from '../examples/access.ts'
import { desk } from '../src/workspace.ts'
import type { Access } from '../src/access.ts'
import { definition as retail } from '../solutions/haohu/index.ts'
import { withLanguage } from '../src/response-language.ts'
assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  space = randomUUID(),
  other = randomUUID()
const directory = demoDirectory()
const policy = firstPolicy(directory, directory.members[0], true)
function who(key: string, member = key, s: string = space, overrides: Partial<Profile> = {}): Access {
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

import { execFileSync } from 'node:child_process'
import { changqing } from '../solutions/changqing/index.ts'
import { concept, wordingFor, type Candidate } from '../examples/learning.ts'
import { discover, issues } from '../src/term-discovery.ts'
const blank = randomUUID()
const factory = who('owner', 'owner', other),
  fresh = who('owner', 'owner', blank)
const learn = async (a = owner) => (await call(a, { action: 'learning' })).terms!.learning!
const file = (name: string, value: string) => ({ name, data: Buffer.from(value).toString('base64') })
const scan = async (a: Access, files: { name: string; data: string }[], history = false, model = false) =>
  (await call(a, { action: 'discoverTerms', files, history, model })).terms!.learning!.batch!
const prepare = async (a: Access, c: Candidate, id = c.targets[0]) => {
  const target = id
    ? (await state(a)).terms!.assets.find((t) => t.id === id)!
    : concept('concept:' + c.id, c.words[0], c.newStamp!, true)
  return {
    target: target.id,
    version: target.version,
    stamp: target.stamp,
    candidate: c.id,
    text: wordingFor(target, c),
  }
}
const preview = async (a: Access, proposal: object) =>
  (await call(a, { action: 'previewTerm', ...proposal })).terms!.learning!.preview!
const decideTerm = (a: Access, id: string, decision = 'published') =>
  call(a, { action: 'decideTerm', id, decision, note: 'Independent check' })
const approve = async (a: Access, proposal: object) => {
  const impact = (await preview(a, proposal)).digest
  const id = randomUUID()
  await call(a, { action: 'submitTerm', id, ...proposal, impact })
  await decideTerm(who('reviewer', 'check', a.spaces[0].id), id)
}
before(async () => {
  await migrate(db)
  await db.begin(async (tx) => {
    for (const [s, title, definition] of [
      [space, 'Haohu Retail', retail],
      [other, 'Changqing Manufacturing', changqing.blueprint.definition],
      [blank, 'Blank', undefined],
    ] as const) {
      await tx`insert into spaces(id,title) values(${s},${title})`
      await tx`insert into access_versions(space,version,issuer,policy,author,reason) values(${s},1,'org',${tx.json(policy)},'owner','test')`
      if (definition) await saveModel(tx, s, owner.actor, { definition, seq: 0, note: 'Fixture' }, true)
    }
  })
})
after(() => db.end())

test('three evidence sources converge, scored replay is private and independent approval is required', async () => {
  const article = randomUUID()
  const signal = (await state()).memory!.candidates.find((c) => c.source === 'manual')!
  await call(owner, {
    action: 'submitKnowledge',
    id: article,
    key: signal.key,
    category: signal.category,
    title: '到账核验',
    guidance: '确认支付渠道的退款回执后方可结案。',
    evidence: '退款规范第四条',
    audience: ['owner', 'reviewer', 'operator'],
    days: 30,
  })
  await call(reviewer, {
    action: 'reviewKnowledge',
    step: 'approve',
    revision: 1,
    id: article,
    note: '依据完整',
  })
  const q = 'Define ledger release'
  await ask(q)
  const sample = (await learn()).samples.at(-1)!
  assert.deepEqual(sample.predicted, [])
  assert.equal((await learn()).metrics.labeled, 0)
  const label = { action: 'labelQuery', id: sample.id, expected: ['type:Receipt'], relevant: [article] }
  await assert.rejects(call(factory, label), { status: 404 })
  await assert.rejects(call(owner, { ...label, expected: ['type:Device'] }), { status: 403 })
  await call(owner, label)
  await ask('渠道回执又称结清回单')
  const data = execFileSync('.local/engine/bin/python', [
    '-B',
    '-c',
    `import io,sys,openpyxl
book=openpyxl.Workbook()
sheet=book.active
sheet.append(["术语","别名","收款账号"])
sheet.append(["退款到账","ledger release","PERSONAL-CELL"])
sheet.append(["退回包裹","退件物流确认","CELL-TWO"])
sheet.append(["成本分摊","cost apportionment","CELL-THREE"])
hidden=book.create_sheet("hidden")
hidden.sheet_state="hidden"
hidden.append(["term","alias"])
hidden.append(["退款到账","hidden phrase"])
book.save(sys.stdout.buffer)`,
  ])
  const batch = await scan(
    owner,
    [{ name: 'dictionary.xlsx', data: data.toString('base64') }, file('policy.md', '退款到账又称到款核验。')],
    true,
  )
  assert.doesNotMatch(JSON.stringify(batch), /PERSONAL-CELL|CELL-TWO|hidden phrase/)
  const c = batch.items.find((c) => c.targets[0] === 'type:Receipt')!
  assert.ok(c.words.includes('到款核验') && c.words.includes('结清回单') && c.words.includes('ledger release'))
  assert.deepEqual(new Set(c.sources.map((s) => s.kind)), new Set(['document', 'sheet', 'conversation']))
  const proposal = await prepare(owner, c)
  const impact = await preview(owner, proposal)
  assert.equal(impact.before.correct, 0)
  assert.equal(impact.after.correct, 1)
  assert.equal(impact.before.retrieved, 0)
  assert.equal(impact.after.retrieved, 1)
  assert.equal(impact.after.relevant, 1)
  assert.equal(impact.lost, 0)
  const request = { ...proposal, action: 'submitTerm', id: randomUUID(), impact: impact.digest }
  await assert.rejects(call(owner, { ...request, impact: undefined }))
  await assert.rejects(
    call(owner, {
      ...request,
      text: { ...proposal.text, en: { ...proposal.text.en, definition: 'Later change' } },
    }),
  )
  await assert.rejects(call(factory, request))
  await call(owner, request)
  await call(owner, request)
  const pending = (await state(reviewer)).terms!.assets.find((a) => a.id === 'type:Receipt')!.pending!
  assert.deepEqual(pending.assessment, impact)
  assert.doesNotMatch(JSON.stringify(pending), /Define ledger release|dictionary.xlsx/)
  assert.deepEqual((await ask(q, op)).terms!.match!.ids, [])
  await assert.rejects(decideTerm(who('reviewer', 'owner'), request.id), { status: 403 })
  await assert.rejects(decideTerm(who('reviewer', 'reader', other), request.id), { status: 404 })
  await decideTerm(reviewer, request.id)
  await decideTerm(reviewer, request.id)
  for (const question of [q, '解释结清回单', '解释到款核验']) {
    const result = await ask(question)
    assert.deepEqual(result.terms!.match!.ids, ['type:Receipt'])
    assert.deepEqual(result.memory!.matched, [article])
    await call(owner, { ...label, id: (await learn()).samples.at(-1)!.id })
  }
  const { trend } = await learn()
  assert.equal(trend[0].counts.correct, 3)
  assert.equal(trend[0].counts.retrieved, 3)
  assert.equal(trend[1].counts.correct, 0)
  console.log('Retail labeled verification', JSON.stringify(trend))
  for (const [target, alias, original] of [
    ['type:ReturnParcel', '退件物流确认', 'reverse logistics'],
    ['type:Allocation', 'cost apportionment', '成本分摊'],
  ]) {
    await approve(owner, await prepare(owner, batch.items.find((c) => c.targets.includes(target))!))
    for (const q of [alias, original])
      assert.deepEqual((await ask('Define ' + q, op)).terms!.match!.ids, [target])
  }
})
test('another tenant can assign the same phrase to a different asset, without sharing evidence, history or labels', async () => {
  assert.equal((await learn(factory)).metrics.total, 0)
  assert.deepEqual((await ask('Define ledger release', factory)).terms!.match!.ids, [])
  await ask('Machine is also called ledger release.', factory)
  const c = (await scan(factory, [], true)).items.find((c) => c.targets.includes('type:Device'))!
  await approve(factory, await prepare(factory, c))
  for (const q of ['Define ledger release', '解释机台'])
    assert.deepEqual((await ask(q, factory)).terms!.match!.ids, ['type:Device'])
  assert.deepEqual((await ask('Define ledger release')).terms!.match!.ids, ['type:Receipt'])
  assert.doesNotMatch(JSON.stringify(await learn(factory)), /到账核验|结清回单|cost apportionment/)
  assert.equal((await learn(reviewer)).batch, undefined)
  assert.equal((await learn(who('owner', 'colleague'))).samples.length, 0)
  await assert.rejects(scan(reviewer, [file('a.txt', 'example term')]), { status: 403 })
  await assert.rejects(learn(op), { status: 403 })
  await assert.rejects(learn(who('owner', 'narrow', space, { scope: 'orders', orders: [] })), { status: 403 })
})
test('a blank company can approve a bilingual concept without fabricating model types', async () => {
  const batch = await scan(fresh, [
    file(
      'policy.csv',
      '中文名称,英文名称,别名,中文定义,英文定义\n停线复核,Restart check,Restart clearance,复产前核对故障是否排除。,Verification before restarting the line.',
    ),
  ])
  const proposal = await prepare(fresh, batch.items[0])
  assert.ok(!proposal.version && proposal.target.startsWith('concept:'))
  const impact = await preview(fresh, proposal)
  assert.equal(impact.before.total, 0)
  const id = randomUUID()
  await call(fresh, { action: 'submitTerm', id, ...proposal, impact: impact.digest })
  assert.deepEqual((await ask('Define restart clearance', fresh)).terms!.match!.ids, [])
  const reader = who('operator', 'reader', blank)
  assert.equal((await state(reader)).terms!.assets.length, 0)
  await decideTerm(who('reviewer', 'reviewer', blank), id)
  for (const q of ['解释停线复核', 'Define restart clearance'])
    assert.deepEqual((await ask(q, reader)).terms!.match!.ids, [proposal.target])
  assert.equal((await db`select model_rev from spaces where id=${blank}`)[0].model_rev, 0)
  assert.deepEqual((await ask('解释停线复核', factory)).terms!.match!.ids, [])
})
test('conflicting claims, duplicate shapes and homonyms are not merged', async () => {
  const assets = (await state(factory)).terms!.assets
  const shapes = issues([
    ...assets,
    ...assets
      .filter((a) => a.id === 'type:Device' || a.key.startsWith('Device.'))
      .map((a) => ({
        ...a,
        id: a.id.replace('Device', 'Duplicate'),
        key: a.key.replace('Device', 'Duplicate'),
      })),
  ])
  assert.ok(shapes.some((i) => i.kind === 'duplicate') && shapes.some((i) => i.kind === 'shape'))
  const batch = await scan(factory, [
    file('terms.csv', 'term,alias,definition\nMachine,Workshop,Hot equipment\nMachine,Spindle,Cold equipment'),
  ])
  const c = batch.items.find((c) => c.words.includes('Workshop'))!
  assert.ok(c.conflicting)
  const proposal = await prepare(factory, c, 'type:Device')
  const impact = await preview(factory, proposal)
  assert.ok(impact.collisions)
  await assert.rejects(
    call(factory, { ...proposal, action: 'submitTerm', id: randomUUID(), impact: impact.digest }),
  )
  await scan(factory, [file('different.txt', '车间又称工区。')])
  await assert.rejects(preview(factory, proposal))
  await assert.rejects(scan(factory, [file('bad.xlsx', 'Not a spreadsheet')]))
  await assert.rejects(scan(factory, [file('bad.txt', 'Password: remove this')]))
})
test('forget removes private drafts and measurements, leaving approved terms intact', async () => {
  await call(factory, { action: 'forget' })
  const cleared = await learn(factory)
  assert.equal(cleared.batch, undefined)
  assert.equal(cleared.samples.length, 0)
  assert.equal(cleared.metrics.total, 0)
  assert.deepEqual((await ask('Define ledger release', factory)).terms!.match!.ids, ['type:Device'])
  assert.ok((await learn()).metrics.total > 0)
})
test('a local model can supply both definitions only when grounded in the source', () => {
  const guess = {
    index: 0,
    word: '停线复核',
    alias: '',
    zh: '停线复核',
    en: 'Restart check',
    zhDefinition: '复产前的确认',
    enDefinition: 'Review before resuming work.',
  }
  const evidence = [
    {
      text: '停线复核：产线恢复运行前确认故障已经排除。',
      words: [],
      definitions: [],
      ref: { kind: 'document' as const, file: 1, line: 1 },
    },
  ]
  assert.ok(discover([], evidence, [guess], true, true).items[0].ai)
  assert.equal(
    discover([], evidence, [{ ...guess, zh: '虚构术语', word: 'miss' }], true, true).items[0].ai,
    false,
  )
})

test('a competing publication invalidates a pending alias and requires a new review', async () => {
  const checker = who('reviewer', 'reviewer', other)
  const draft = (await scan(factory, [file('a.txt', '设备又称巡检标的。')])).items[0]
  const proposal = await prepare(factory, draft, 'type:Device')
  const impact = await preview(factory, proposal)
  const id = randomUUID()
  await call(factory, { action: 'submitTerm', id, impact: impact.digest, ...proposal })
  const another = who('owner', 'other-author', other)
  const competing = (await scan(another, [file('b.txt', '车间又称巡检标的。')])).items[0]
  await approve(another, await prepare(another, competing, 'type:Room'))
  assert.equal((await state(checker)).terms!.assets.find((t) => t.id === 'type:Device')!.pending!.stale, true)
  await assert.rejects(decideTerm(checker, id))
  await decideTerm(checker, id, 'returned')
  assert.deepEqual((await ask('解释巡检标的', factory)).terms!.match!.ids, ['type:Room'])
})
test('Word policies and ordinary Excel columns supply terms without storing business cells', async () => {
  const data = execFileSync('.local/engine/bin/python', [
    '-B',
    '-c',
    `from docx import Document
import io,json,base64,openpyxl
doc=Document()
doc.add_paragraph("设备又称生产机具。")
book=openpyxl.Workbook()
book.active.append(["Calibration log","Maintenance interval"])
book.active.append(["ROW-PRIVATE-STRING",987654321])
def encode(item):
    buf=io.BytesIO()
    item.save(buf)
    return base64.b64encode(buf.getvalue()).decode()
print(json.dumps([dict(name=name,data=encode(d)) for name,d in [("policy.docx",doc),("records.xlsx",book)]]))`,
  ])
  const batch = await scan(factory, JSON.parse(data.toString()))
  assert.ok(batch.items.some((c) => c.targets.includes('type:Device') && c.words.includes('生产机具')))
  assert.ok(batch.items.some((c) => c.words.includes('Calibration log')))
  assert.doesNotMatch(JSON.stringify(batch), /ROW-PRIVATE|987654321/)
  const privateView = await learn(who('owner', 'another-owner', other))
  assert.equal(privateView.batch, undefined)
  const [row] = await db`select batch from term_discovery where space=${other} and member='owner'`
  assert.doesNotMatch(JSON.stringify(row), /ROW-PRIVATE|987654321|policy.docx/)
})
test('changing conversations and correcting labels invalidates replay without changing the query count', async () => {
  await ask('Define calibration sheet', factory)
  const term = (await scan(factory, [file('a.txt', 'Machine is also called calibration sheet.')])).items[0]
  const proposed = await prepare(factory, term)
  const impact = await preview(factory, proposed)
  const samples = (await learn(factory)).samples
  const last = samples.at(-1)!
  const label = { action: 'labelQuery', id: last.id, expected: ['type:Device'], relevant: [] }
  await call(factory, label)
  await call(factory, label)
  await assert.rejects(
    call(factory, { ...proposed, action: 'submitTerm', id: randomUUID(), impact: impact.digest }),
  )
  const after = await preview(factory, proposed)
  assert.equal(after.before.total, impact.before.total)
  assert.ok(after.after.correct > impact.after.correct)
  const wrong = who('owner', 'other-author', other)
  await assert.rejects(call(wrong, { action: 'enrichTerm', candidate: term.id }))
  await assert.rejects(call(wrong, label))
})

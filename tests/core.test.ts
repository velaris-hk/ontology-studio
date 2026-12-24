import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool, type DB } from '../src/db.ts'
import { addLink, addObject, decide, readState, saveModel, submit } from '../src/catalog.ts'
import { check, openEvidence, resolve } from '../src/bindings.ts'
import { definition, seed } from '../examples/haohu.ts'
import { importCsv, previewCsv } from '../src/csv.ts'
import { guard } from '../integrations/zhimai/flow.ts'
import { authorize, listRuns, service } from '../src/runs.ts'
import type { Actor, Model } from '../src/shared.ts'
assert.ok(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === '/studio_test')
const db = pool(),
  s = 'lab-' + randomUUID().slice(0, 10)
const writer: Actor = { id: 'author', role: 'owner' },
  reviewer: Actor = { id: 'auditor', role: 'reviewer' },
  visitor: Actor = { id: 'visitor', role: 'viewer' }
const type: Model = {
  types: [
    {
      key: 'Study',
      label: '研究',
      fields: [
        { key: 'amount', label: '费用', type: 'money', required: true },
        { key: 'topic', label: '主题', type: 'string', required: false },
      ],
    },
  ],
  links: [{ key: 'follows', label: '引用', from: 'Study', to: 'Study' }],
}
const obj = { type: 'Study', namespace: 'interviews', key: 'I7' }
const context = { consumerRef: 'local-demo', purpose: 'research.read' }
const query = { ...context, object: obj, modelRelease: 'v1', paths: ['amount'] }
const intake = (objectId: string, amount = 100) => ({
  objectId,
  title: '费用记录',
  ref: randomUUID(),
  audience: 'finance',
  locator: '第1页',
  excerpt: '合成样张',
  values: { amount },
})
const approved = { decision: 'publish', reason: '已核对' }
let objectId: string
async function bind(tx: DB) {
  const { snapshotId, bindingId, facts } = await resolve(tx, s, writer, query)
  return { proof: { snapshotId, bindingId, ...context }, facts }
}
before(async () => {
  await migrate(db)
  await migrate(db)
  await seed(db)
  await seed(db)
  await db.begin(async (tx) => {
    await tx`insert into spaces(id,title) values(${s},'研究')`
    await saveModel(tx, s, writer, { definition: type, seq: 0, note: '首次发布' }, true)
    const o = await addObject(tx, s, writer, {
      kind: obj.type,
      namespace: obj.namespace,
      code: obj.key,
      title: '访谈',
    })
    objectId = o.id
  })
})
after(async () => await db.end({ timeout: 3 }))

test('预置 4 单 41 个对象，重复初始化不覆盖', async () => {
  const rows = await db`select * from scenarios where space='haohu'`
  assert.equal(rows.length, 4)
  assert.equal((await db`select id from objects where space='haohu'`).length, 41)
  assert.equal(definition.types.length, 11)
})
test('并发草稿使用 edit_seq，只有一位编辑者能保存', async () => {
  const save = () => db.begin((tx) => saveModel(tx, s, writer, { definition: type, seq: 1 }, false))
  const out = await Promise.allSettled([save(), save()])
  assert.equal(out.filter((x) => x.status === 'fulfilled').length, 1)
})
test('不可重复发布、破坏既有字段或添加悬空关系', async () => {
  const change = (m: Model) =>
    db.begin((tx) => saveModel(tx, s, writer, { definition: m, seq: 2, note: 'update' }, true))
  await assert.rejects(change(type), /没有变化/)
  const copy = structuredClone(type)
  copy.types[0].fields[0].type = 'integer'
  await assert.rejects(change(copy), /不可删除/)
  const invalid = structuredClone(type)
  invalid.links[0].from = 'Missing'
  await assert.rejects(change(invalid), /关系两端/)
})
test('防止跨空间连边、提交资料和重复对象', async () => {
  const [other] = await db`select id from objects where space='haohu' limit 1`
  await assert.rejects(
    db.begin((tx) =>
      addLink(tx, s, writer, { fromId: objectId, toId: other.id, relation: 'follows', basis: '跨空间' }),
    ),
    /类型不匹配/,
  )
  await assert.rejects(
    db.begin((tx) => submit(tx, s, writer, intake(other.id))),
    /目标对象/,
  )
  await assert.rejects(
    db.begin((tx) =>
      addObject(tx, s, writer, { kind: obj.type, namespace: obj.namespace, code: obj.key, title: '重复' }),
    ),
    { code: '23505' },
  )
})
test('整数分校验、授权截止和字段白名单', async () => {
  await assert.rejects(db.begin((tx) => submit(tx, s, writer, intake(objectId, 0.5))))
  await assert.rejects(
    db.begin((tx) => submit(tx, s, writer, { ...intake(objectId), validUntil: '2001-10-10T00:00:00Z' })),
    /有效期/,
  )
  await assert.rejects(
    db.begin((tx) => submit(tx, s, writer, { ...intake(objectId), values: { invalid: 'a' } })),
    /未知字段/,
  )
})
test('未审核不可见，禁止自审和访客复核', async () => {
  const row = await db.begin((tx) => submit(tx, s, writer, intake(objectId)))
  await assert.rejects(
    db.begin((tx) => bind(tx)),
    /缺少有效/,
  )
  await assert.rejects(
    db.begin((tx) => decide(tx, s, writer, row.id, approved)),
    /不能审核/,
  )
  await assert.rejects(
    db.begin((tx) => decide(tx, s, visitor, row.id, approved)),
    /无审核/,
  )
  await db.begin((tx) => decide(tx, s, reviewer, row.id, approved))
  await assert.rejects(
    db.begin((tx) => decide(tx, s, reviewer, row.id, approved)),
    /状态已变化/,
  )
})
test('财务字段对业务访客不可见，跨工作区解析失败', async () => {
  const data = await readState(db, s, visitor)
  assert.equal(data.facts.length + data.sources.length + data.history.length, 0)
  await assert.rejects(
    db.begin((tx) => resolve(tx, s, visitor, query)),
    /缺少有效/,
  )
  await assert.rejects(
    db.begin((tx) => resolve(tx, 'haohu', writer, query)),
    /对象不存在/,
  )
})
test('绑定限定主体、用途、业务记录、快照和证据集合', async () => {
  const { proof, facts } = await db.begin((tx) => bind(tx))
  const evidenceId = facts[0].evidence[0].evidenceId
  assert.equal(facts[0].value, 100)
  assert.equal(facts[0].unit, 'CNY_fen')
  assert.ok((await db.begin((tx) => check(tx, s, writer, proof))).valid)
  assert.equal(
    (await db.begin((tx) => openEvidence(tx, s, writer, { ...proof, evidenceId }))).excerpt,
    '合成样张',
  )
  for (const other of [{ purpose: 'x' }, { consumerRef: 'x' }, { snapshotId: randomUUID() }])
    await assert.rejects(
      db.begin((tx) => check(tx, s, writer, { ...proof, ...other })),
      /不可用/,
    )
  await assert.rejects(
    db.begin((tx) => check(tx, s, reviewer, proof)),
    /不可用/,
  )
  await assert.rejects(
    db.begin((tx) => openEvidence(tx, s, writer, { ...proof, evidenceId: randomUUID() })),
    /未包含/,
  )
})
test('同值追加证据后旧绑定失效，全部证据仍可追溯', async () => {
  const { proof } = await db.begin((tx) => bind(tx))
  await db.begin(async (tx) => {
    const r = await submit(tx, s, writer, intake(objectId))
    await decide(tx, s, reviewer, r.id, approved)
  })
  await assert.rejects(
    db.begin((tx) => check(tx, s, writer, proof)),
    /发生变化/,
  )
  assert.equal((await db.begin((tx) => bind(tx))).facts[0].evidence.length, 2)
})
test('冲突需明确裁定，撤销替代值不会复活旧值', async () => {
  const row = await db.begin((tx) => submit(tx, s, writer, intake(objectId, 120)))
  await assert.rejects(
    db.begin((tx) => decide(tx, s, reviewer, row.id, approved)),
    /存在不同/,
  )
  const { proof } = await db.begin((tx) => bind(tx))
  await db.begin((tx) => decide(tx, s, reviewer, row.id, { ...approved, replace: true }))
  await assert.rejects(
    db.begin((tx) => check(tx, s, writer, proof)),
    /发生变化/,
  )
  const updated = await db.begin((tx) => bind(tx))
  assert.equal(updated.facts[0].value, 120)
  await db.begin((tx) => decide(tx, s, writer, row.id, { decision: 'revoke', reason: '授权已撤销' }))
  await assert.rejects(
    db.begin((tx) =>
      openEvidence(tx, s, writer, { ...updated.proof, evidenceId: updated.facts[0].evidence[0].evidenceId }),
    ),
    /缺少有效/,
  )
  await assert.rejects(
    db.begin((tx) => bind(tx)),
    /缺少有效/,
  )
})
test('过期凭据及新版本拒绝旧绑定', async () => {
  await db.begin(async (tx) => {
    const r = await submit(tx, s, writer, intake(objectId))
    await decide(tx, s, reviewer, r.id, approved)
  })
  const first = await db.begin((tx) => bind(tx))
  await db`update bindings set valid_until=now()-interval '1 minute' where space=${s} and id=${first.proof.bindingId}`
  await assert.rejects(
    db.begin((tx) => check(tx, s, writer, first.proof)),
    /过期/,
  )
  const { proof } = await db.begin((tx) => bind(tx))
  const second = structuredClone(type)
  second.types[0].label = '研究样本'
  await db.begin((tx) => saveModel(tx, s, writer, { definition: second, seq: 2, note: '版本更新' }, true))
  await assert.rejects(
    db.begin((tx) => check(tx, s, writer, proof)),
    /模型版本/,
  )
  await assert.rejects(
    db.begin((tx) => bind(tx)),
    /模型已变化/,
  )
})
test('连接器只可请求有效案件和空间', async () => {
  await assert.rejects(
    db.begin((tx) => authorize(tx, 'haohu', { consumerRef: randomUUID(), purpose: 'return.review' })),
    /没有有效/,
  )
  assert.equal(service.space, 'haohu')
  assert.deepEqual(await listRuns(db, s), [])
})
test('退款余额、重复提交、冲减、核准和期间防错', () => {
  assert.throws(
    () => guard('O08', { 拟退分: 18000, 可退实付分: 100000, 历史已退分: 82001, 在途冻结分: 0 }, {}),
    /超过/,
  )
  assert.throws(() => guard('O10', { 核准单: 'a', 历史提交数: 1 }, { O08: { 核准单: 'a' } }), /已提交/)
  assert.throws(() => guard('O09', { 核准分: 100 }, { O08: { 拟退分: 101 } }), /核准/)
  assert.throws(() => guard('R02', { 已冲减次数: 1 }, {}), /重复冲减/)
  assert.throws(
    () => guard('R10', { 退款分: 100, 期间: '2026-12' }, { R02: { 本次冲减分: 100, 退款期: '2026-11' } }),
    /期间/,
  )
  assert.throws(() => guard('O06', { inspected: false }, {}), /退件/)
})

test('预检与导入共用校验，成功时也不留下对象、资料、幂等占位或审核事件', async () => {
  const header = 'namespace,code,title,ref,source,locator,excerpt,audience,prop.topic'
  const row = 'trial,X1,访谈 X,CSV-X,访谈,1,测试,business,配送'
  const x = { kind: 'Study', csv: [header, row, row].join('\n') }
  const before = await readState(db, s, writer)
  await assert.rejects(previewCsv(db, s, reviewer, x), /建模管理员/)
  await assert.rejects(
    previewCsv(db, s, writer, { ...x, csv: x.csv + '\n' + row.replace('配送', '时效') }),
    /第 4 行/,
  )
  assert.deepEqual(await previewCsv(db, s, writer, x), { objects: 1, created: 1, skipped: 1 })
  const after = await readState(db, s, writer)
  assert.deepEqual(after, before)
  assert.equal((await db`select 1 from inbox where space=${s} and idem='CSV-X'`).length, 0)
})

test('CSV 指定错误行并整批回滚，支持引号、重复批次和同号冲突', async () => {
  const header = 'namespace,code,title,ref,source,locator,excerpt,audience,prop.topic'
  const first = 'batch,A1,访谈 A,CSV-A,访谈,行 1,"物流,时效",business,配送'
  const run = (csv: string) => db.begin((tx) => importCsv(tx, s, writer, { csv, kind: 'Study' }))
  await assert.rejects(
    run([header, first, 'batch,A2,访谈 B,CSV-B,访谈,行 2,配送,invalid,主题'].join('\n')),
    /第 3 行/,
  )
  assert.equal((await db`select 1 from objects where space=${s} and namespace='batch'`).length, 0)
  const csv = header + '\n' + first
  assert.deepEqual(await run(csv), { objects: 1, created: 1, skipped: 0 })
  assert.deepEqual(await run(csv), { objects: 0, created: 0, skipped: 1 })
  await assert.rejects(run(csv.replace('配送', '包装')), /不同内容/)
  const row = (await readState(db, s, writer)).sources.find((row) => row.ref === 'CSV-A')
  assert.equal(row?.state, 'pending')
})

test('撤销案件引用的依据会隐去派生金额，保留历史办理结果', async () => {
  const [obj] = await db`select * from objects where space=${s} and code='A1'`
  const [src] = await db`select * from sources where space=${s} and ref='CSV-A'`
  await db.begin((tx) => decide(tx, s, reviewer, src.id, approved))
  const bound = await db.begin((tx) =>
    resolve(tx, s, writer, {
      ...context,
      object: { type: obj.kind, namespace: obj.namespace, key: obj.code },
      modelRelease: 'v2',
      paths: ['topic'],
    }),
  )
  await db`insert into scenarios(space,code,label,object_ids) values(${s},'A1','合成测试',${db.json({ Study: obj.id })})`
  const [r] =
    await db`insert into runs(space,scenario,actor,company,version,request_key,state,summary) values(${s},'A1','fixture',${randomUUID()},'fixture',${randomUUID()},'accepted',${db.json({ contribution: 25000 })}) returning id`
  await db`insert into run_steps(space,run_id,ordinal,step,role,action,binding_id,state,remote_rev) values(${s},${r.id},1,'R12','finance','supply',${bound.bindingId},'done',2)`
  assert.equal((await listRuns(db, s))[0].summary.contribution, 25000)
  await db.begin((tx) => decide(tx, s, writer, src.id, { decision: 'revoke', reason: '已过授权期' }))
  const [record] = await listRuns(db, s)
  assert.equal(record.invalid, true)
  assert.equal(record.summary, null)
  assert.equal(record.steps.length, 1)
})

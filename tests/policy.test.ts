import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { initialPolicy } from '../examples/verification.ts'
import { capabilities } from '../examples/recovery.ts'
import { original } from './voucher-original.ts'
import { parseRegister } from '../src/proof-config.ts'
import { configured } from '../src/policy-engine.ts'
import { validatePolicy, policySchema } from '../src/verification-schema.ts'
import { ledger, readVoucher, fingerprint, type Original } from '../src/recognition.ts'
const issued = await ledger()
const sample = (node: string, entry = 'native') => {
  const item = issued.find((t) => t.node === node && t.entry === entry && t.scenario !== 'D1013-L1')!
  const o = structuredClone(original(item))
  const p = initialPolicy(node, o.plan)
  o.plan.policy = p
  return { o, p, item }
}
const csv = await readFile('examples/verification/R12.csv', 'utf8')
test('台账拒绝重复列、重复摘要、错误入口和状态、非法摘要、公式、空行集和超量行', () => {
  const [headers, first] = csv.trim().split(/\r?\n/)
  const bad = [
    headers,
    headers + '\n' + first + '\n' + first,
    csv.replace('明细凭据', '分摊版本'),
    csv.replace('native', 'x'),
    csv.replace('valid', 'OK'),
    csv.replace(/[a-f0-9]{64}/, 'ABC'),
    csv.replace('AL-1012', '=X'),
    headers + ('\n' + first).repeat(501),
  ]
  for (const x of bad) assert.throws(() => parseRegister(x, 'R12'))
  const { records } = parseRegister(csv, 'R12')
  assert.equal(records.length, 10)
  assert.equal(new Set(records.map((r) => r.sha256)).size, 10)
  assert.equal(records.filter((r) => r.scenario === 'D1012-L1').length, 4)
})
test('标准模板只绑定节点允许的材料和更正字段', () => {
  for (const [node, c] of Object.entries(capabilities)) {
    const plan = { ...c.preset, verification: 'required' as const, policy: initialPolicy(node, c.preset) }
    validatePolicy(node, plan)
    assert.deepEqual(policySchema.parse(plan.policy), plan.policy)
  }
  const { o, p } = sample('O09')
  const invalid = (change: (q: typeof p) => void) => {
    const q = structuredClone(p)
    change(q)
    assert.throws(() => validatePolicy('O09', { ...o.plan, policy: policySchema.parse(q) }))
  }
  invalid((q) => q.fields.pop())
  invalid((q) => q.fields[0].aliases.push(' 支付单号 '))
  invalid((q) => (q.fields[0].column = 'SHA256'))
  invalid((q) => (q.fields[0].target = 'Receipt.approved'))
  invalid((q) => (q.confidence = 20))
  invalid((q) => (q.formats = []))
  invalid((q) => (q.source = 'https://invalid.example'))
  invalid((q) => (q.comparisons[0].original = 'Receipt.status'))
  invalid((q) => (q.comparisons[0].op = 'within'))
  invalid((q) => (q.comparisons[0] = { field: 'Receipt.status', op: 'lte', original: 'Receipt.status' }))
  invalid((q) => (q.comparisons[0].tolerance = 1))
  invalid((q) => (q.comparisons[0].original = 'Approval.proposed'))
  invalid((q) => (q.comparisons[0].field = 'Receipt.approved'))
  assert.throws(() => validatePolicy('O09', { ...o.plan, verification: undefined }))
  assert.throws(() => validatePolicy('O09', { ...o.plan, fields: ['Receipt.approved'] }))
})
for (const entry of ['native', 'agent'])
  test('改表头和验真台账列名后的真实 Excel 文件 ' + entry, async () => {
    const { o, p, item } = sample('R12', entry)
    const bytes = await readFile('examples/verification/' + item.name)
    const lines = await readVoucher(item.name, bytes)
    const records = parseRegister(csv, 'R12').records
    const reg = { title: '模拟分摊', records }
    const verify = (orig: Original = o) => configured(orig, item.name, bytes, lines, reg)
    assert.equal(verify().exception?.category, 'extract')
    const field = (target: string) => p.fields.find((f) => f.target === target)!
    field('doc.1').label = '费用清单索引'
    field('Allocation.version').aliases = ['核算批次']
    assert.equal(verify().exception?.category, 'source')
    field('doc.1').column = '明细凭据'
    p.comparisons = [
      { field: 'Allocation.variable', op: 'gte', original: 'Allocation.variable' },
      { field: 'Allocation.unallocated', op: 'lte', original: 'Allocation.unallocated' },
    ]
    const r = verify()
    assert.ok(r.verified, JSON.stringify(r.rows))
    assert.equal(r.digest, fingerprint(bytes))
    assert.deepEqual(r.materials.values, capabilities.R12.example)
    assert.ok(r.comparisons?.length === 2 && r.comparisons.every((c) => c.ok))
    assert.ok(r.rows.every((c) => c.locator))
    assert.equal(verify({ ...o, vals: { ...o.vals, variable: 7501 } }).exception?.category, 'compare')
    assert.equal(verify({ ...o, vals: { ...o.vals, version: 'alloc-demo-v2' } }).verified, false)
    p.comparisons[0].op = 'lte'
    assert.equal(verify().exception?.action, 'track')
    p.comparisons = []
    assert.equal(verify({ ...o, vals: { ...o.vals, unallocated: 101 } }).verified, false)
    p.formats = ['pdf']
    assert.equal(verify().exception?.category, 'extract')
  })
test('到账容差以分为单位，不放宽核准金额、回执号和来源', async () => {
  const { o, p, item } = sample('O09')
  const bytes = await readFile('examples/vouchers/' + item.name)
  const lines = await readVoucher(item.name, bytes)
  const check = (orig = o, records = [item], input = lines) =>
    configured(orig, item.name, bytes, input, { title: '演练', records })
  p.comparisons = [{ field: 'Receipt.paidBack', op: 'within', original: 'Receipt.paidBack', tolerance: 1 }]
  assert.ok(check().verified)
  p.comparisons[0].tolerance = 0
  assert.equal(check().exception?.category, 'compare')
  p.comparisons = []
  assert.equal(check({ ...o, vals: { ...o.vals, approved: 18001 } }).verified, false)
  assert.equal(check({ ...o, vals: { ...o.vals, voucher: item.fields.支付回执号 } }).verified, false)
  assert.equal(check({ ...o, code: 'X', vals: { ...o.vals, payment: 'X' } }).exception?.category, 'subject')
  p.exceptions.source = { action: 'hold', message: '转复核岗' }
  for (const records of [
    [],
    [{ ...item, status: 'revoked' }],
    [{ ...item, entry: 'agent' }],
    [{ ...item, fields: { ...item.fields, 到账金额: '180.01' } }],
  ]) {
    assert.deepEqual(check(o, records).exception, { category: 'source', action: 'hold', message: '转复核岗' })
  }
  const extra = { text: '  实退金额：179.99', page: 1, confidence: 1 }
  p.fields.find((f) => f.target === 'Receipt.paidBack')!.aliases = ['实退金额']
  assert.equal(check(o, [item], [...lines, extra]).exception?.category, 'extract')
  p.confidence = 90
  assert.equal(
    check(
      o,
      [item],
      lines.map((x) => ({ ...x, confidence: 0.89 })),
    ).exception?.category,
    'extract',
  )
})
test('标准样例以外的签收节点也可自定义材料、字段和比对', () => {
  const plan = {
    ...capabilities.O05.preset,
    verification: 'required' as const,
    documents: ['签收记录号', '库位单'],
  }
  const policy = initialPolicy('O05', plan)
  const values = ['A-02', 'P-1', 'C-90', 'L28', '是']
  const lines = policy.fields.map((f, i) => ({ text: f.label + '：' + values[i], page: 1, confidence: 1 }))
  const fields = Object.fromEntries(policy.fields.map((f, i) => [f.column, values[i]]))
  const bytes = Buffer.from('%PDF-1.4')
  const o = {
    node: 'O05',
    entry: 'agent',
    scenario: 'A-02',
    code: 'P-1',
    vals: { received: false },
    plan: { ...plan, policy },
  }
  const doc = {
    node: o.node,
    entry: o.entry,
    scenario: o.scenario,
    issuer: '仓库',
    status: 'valid',
    name: 'a.pdf',
    sha256: fingerprint(bytes),
    fields,
  }
  const r = configured(o, doc.name, bytes, lines, { title: '仓储演练', records: [doc] })
  assert.ok(r.verified)
  assert.deepEqual(r.materials, { documents: ['C-90', 'L28'], values: { 'ReturnParcel.received': true } })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { capabilities } from '../examples/recovery.ts'
import { original } from './voucher-original.ts'
import { readVoucher, compare, ledger, fileType } from '../src/recognition.ts'
const issued = await ledger()
test('格式、大小与活动内容限制', () => {
  assert.throws(() => fileType('x.png', Buffer.from('not an image')))
  assert.throws(() => fileType('x.pdf', Buffer.from('%PDF-1.4 /JavaScript')))
  assert.throws(() => fileType('x.xlsx', Buffer.alloc(5 * 1024 * 1024 + 1)))
  assert.throws(() => fileType('x.xlsm', Buffer.from('504b0304', 'hex')))
})
for (const item of issued)
  test('本机识别 ' + item.name, async () => {
    const bytes = await readFile('examples/vouchers/' + item.name)
    const lines = await readVoucher(item.name, bytes)
    const o = original(item)
    const report = compare(o, 'renamed.' + item.name.split('.').at(-1), bytes, lines, issued)
    assert.ok(report.verified, JSON.stringify(report.rows))
    assert.deepEqual(report.materials.values, capabilities[o.node].example)
    assert.ok(report.rows.every((r) => r.locator))
    assert.equal(compare(o, item.name, bytes, lines, []).verified, false)
    assert.equal(compare(o, item.name, bytes, lines, [{ ...item, status: 'revoked' }]).verified, false)
    assert.equal(compare(o, item.name, Buffer.concat([bytes, Buffer.from('x')]), lines, issued).verified, false)
    assert.equal(compare({ ...o, entry: 'other' }, item.name, bytes, lines, issued).verified, false)
    assert.equal(compare({ ...o, scenario: 'other' }, item.name, bytes, lines, issued).verified, false)
    assert.equal(
      compare(
        o,
        item.name,
        bytes,
        lines.map((l) => ({ ...l, confidence: 0.02 })),
        issued,
      ).verified,
      false,
    )
    assert.equal(
      compare(o, item.name, bytes, [...lines, { text: '订单行号：X', page: 1, confidence: 1 }], issued)
        .verified,
      false,
    )
    assert.equal(compare(o, item.name, bytes, [], issued).verified, false)
    if (o.node === 'R12') {
      assert.equal(
        compare({ ...o, vals: { ...o.vals, variable: 7501 } }, item.name, bytes, lines, issued).verified,
        false,
      )
      assert.equal(
        compare({ ...o, vals: { ...o.vals, version: 'alloc-demo-v2' } }, item.name, bytes, lines, issued)
          .verified,
        false,
      )
    }
    if (o.node === 'O09') {
      assert.equal(
        compare({ ...o, vals: { ...o.vals, approved: 18001 } }, item.name, bytes, lines, issued).verified,
        false,
      )
      assert.equal(
        compare({ ...o, vals: { ...o.vals, payment: 'X' } }, item.name, bytes, lines, issued).verified,
        false,
      )
      for (const value of ['1.7999', '179.99', '-180.00', '18,0', '180.009']) {
        const changed = lines.map((l) => ({ ...l, text: l.text.replace('180.00', value) }))
        assert.equal(compare(o, item.name, bytes, changed, issued).verified, false)
      }
    }
  })

for (const name of ['scan.jpg', 'scan.pdf', 'wide.xlsx'])
  test('内容相符但未登记的副本不能送审 ' + name, async () => {
    const file = await readFile('tests/unissued/' + name)
    const lines = await readVoucher(name, file)
    const item = issued.find(
      (t) => t.entry === 'native' && t.scenario === (name === 'wide.xlsx' ? 'D1012-L1' : 'D1011-L1'),
    )!
    const report = compare(original(item), name, file, lines, issued)
    assert.deepEqual(
      report.checks.map((t) => t.ok),
      [true, false, false, true],
    )
    assert.deepEqual(report.materials.values, capabilities[item.node].example)
    assert.equal(report.verified, false)
    assert.equal(report.id, undefined)
  })
for (const name of ['formula.xlsx', 'over.pdf'])
  test('拒绝含公式或超页文件 ' + name, async () => {
    const file = await readFile('tests/unissued/' + name)
    await assert.rejects(readVoucher(name, file), { status: 422 })
  })

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { extraction, proposals, plan, vote, type Proposal } from '../src/proposals.ts'
import { definition as base } from '../examples/haohu.ts'

const batch = randomUUID()
function raw(
  kind: Proposal['kind'],
  label: string,
  parent = '',
  target = '',
  type: Proposal['type'] = 'string',
) {
  return {
    kind,
    label,
    parent,
    target,
    type,
    rule: kind === 'rule' ? label + '必须按单核实' : '',
    detail: '',
    engines: ['doc' as const],
    evidence: [{ file: 0, at: '第 1 行', text: label }],
  }
}
const input = [
  raw('object', '验收单'),
  raw('property', '编号', '验收单'),
  raw('relation', '涉及', '验收单', '订单行'),
  raw('rule', '复核', '验收单'),
]
const accept = (t: Proposal) => ({ id: t.id, accept: true })

test('只接受有来源的候选，字段编辑无法伪造证据、类型或审核人', () => {
  assert.throws(() => extraction.parse({ stats: {}, warnings: [], items: [{ ...input[0], evidence: [] }] }))
  assert.throws(() => vote.parse({ id: batch, accept: true, edit: { evidence: [] } }))
  assert.throws(() => vote.parse({ id: batch, accept: true, reviewer: 'x' }))
  const items = proposals(base, input)
  assert.throws(
    () =>
      plan(
        base,
        batch,
        items,
        items.map((t) => ({ ...accept(t), edit: { rule: '替换原文' } })),
      ),
    /类别/,
  )
})
test('审核修改对象标识后，同批属性、关系和规则共同追随新标识', () => {
  const items = proposals(base, input)
  const next = plan(
    base,
    batch,
    items,
    items.map((t) => (t.kind === 'object' ? { ...accept(t), edit: { key: 'Inspection' } } : accept(t))),
  )!
  assert.equal(next.types.at(-1)?.key, 'Inspection')
  assert.equal(next.types.at(-1)?.fields[0].required, false)
  assert.equal(next.links.at(-1)?.from, 'Inspection')
  assert.equal(next.links.at(-1)?.to, 'OrderLine')
  assert.equal(next.rules?.[0].target, 'Inspection')
  assert.equal(next.rules?.[0].batch, batch)
  assert.ok(!base.rules && !base.types.some((t) => t.key === 'Inspection'))
})
test('同型金额别名沿用原标识，字段类型冲突不会覆盖已发布模型', () => {
  const items = proposals(base, [
    raw('property', '拟退分', '退款核准单', '', 'money'),
    raw('property', '已退金额（分）', '渠道回执', '', 'money'),
    raw('property', '数量', '订单行'),
  ])
  assert.deepEqual(
    items.map((t) => [t.key, t.match]),
    [
      ['proposed', 'same'],
      ['paidBack', 'same'],
      ['qty', 'conflict'],
    ],
  )
  assert.throws(() => plan(base, batch, items, [accept(items[2])]), /字段已存在/)
})
test('缺票、重复投票、驳回被引用对象、对象无属性均阻断发布', () => {
  const items = proposals(base, input)
  const votes = items.map(accept)
  assert.throws(() => plan(base, batch, items, votes.slice(1)), /遗漏/)
  assert.throws(() => plan(base, batch, items, [votes[1], ...votes.slice(1)]), /重复/)
  for (const kind of ['property', 'object'])
    assert.throws(
      () =>
        plan(
          base,
          batch,
          items,
          items.map((t) => ({ id: t.id, accept: t.kind !== kind })),
        ),
      /缺少|至少/,
    )
  assert.equal(
    plan(
      base,
      batch,
      items,
      items.map((t) => ({ id: t.id, accept: false })),
    ),
    null,
  )
})
test('不认识的规则对象必须人工明确归属，禁止静默生成全局规则', () => {
  const items = proposals(base, [raw('rule', '送检', '未定义类型')])
  assert.equal(items[0].match, 'conflict')
  assert.throws(() => plan(base, batch, items, items.map(accept)), /选择条款/)
  const result = plan(base, batch, items, [{ ...accept(items[0]), edit: { parent: 'OrderLine' } }])
  assert.equal(result?.rules?.[0]?.target, 'OrderLine')
})
test('从空白工作区建模，发布条款后按原名称重提不会重复增加条款', () => {
  const blank = { types: [], links: [] }
  const source = input.filter((i) => i.kind !== 'relation')
  const items = proposals(blank, source)
  const next = plan(blank, batch, items, items.map(accept))!
  assert.equal(next.types.length, 1)
  assert.ok(proposals(next, source).every((t) => t.match === 'same'))
})

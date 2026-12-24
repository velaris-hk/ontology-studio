import type { Field, Model, Actor, Facts } from '../src/shared.ts'
import { saveModel, submit, decide, addObject, addLink } from '../src/catalog.ts'
import type { Pool } from '../src/db.ts'

// The step mapping uses stable property keys. A display label edit never changes a wire key.
export const mapping: Record<string, [string, string, Record<string, string>]> = {
  O01: ['OrderLine', '订单行', { line: '订单行', request: '诉求', qty: '数量', proof: '问题凭证' }],
  N10: [
    'Shipment',
    '物流包裹',
    { parcel: '关联包裹', outbound: '出库时间', deadline: '服务时限', trace: '最新轨迹', feedback: '收货反馈' },
  ],
  O02: ['Policy', '售后规则', { path: 'return.allowedPath' }],
  O03: ['ReturnParcel', '退回包裹', { authorized: '授权退货' }],
  O04: ['ReturnParcel', '退回包裹', { matched: '匹配运单' }],
  O05: ['ReturnParcel', '退回包裹', { received: '退件实收' }],
  O06: ['ReturnParcel', '退回包裹', { inspected: '品相核验' }],
  O08: [
    'Approval',
    '退款核准单',
    { cap: '可退实付分', prior: '历史已退分', frozen: '在途冻结分', proposed: '拟退分', approval: '核准单' },
  ],
  O10: ['Submission', '退款提交单', { approval: '核准单', submission: '提交编号', times: '历史提交数' }],
  O09: [
    'Receipt',
    '渠道回执',
    {
      payment: '支付单号',
      refund: '退款号',
      matchedPay: '回执支付单号',
      matchedRefund: '回执退款号',
      approved: '核准分',
      paidBack: '已退分',
      status: '渠道终态',
      voucher: '入账凭证',
    },
  ],
  R02: [
    'Reversal',
    '退款冲减单',
    {
      period: '原成交期',
      reversedPeriod: '退款期',
      deduction: '本次冲减分',
      times: '已冲减次数',
      match: '对账标识',
    },
  ],
  R10: [
    'Period',
    '商品毛利',
    {
      period: '期间',
      tax: '税费口径',
      paid: '实付分',
      refund: '退款分',
      subsidy: '补贴分',
      cost: '销售成本分',
    },
  ],
  R12: [
    'Allocation',
    '费用分摊',
    {
      variable: '变动费用分',
      version: '分摊版本',
      unallocated: '未分摊分',
      maturity: '退款成熟度',
      estimate: '是否暂估',
    },
  ],
  E03: ['Baseline', '经营基线', { definition: '指标定义卡', reference: '可比期明细', calendar: '活动日历' }],
}
const edges = [
  ['ships', '发货', 'OrderLine', 'Shipment'],
  ['governs', '适用', 'OrderLine', 'Policy'],
  ['approves', '核准', 'OrderLine', 'Approval'],
  ['returns', '寄回', 'OrderLine', 'ReturnParcel'],
  ['requests', '提交', 'Approval', 'Submission'],
  ['confirms', '核销', 'Submission', 'Receipt'],
  ['reverses', '冲减', 'Receipt', 'Reversal'],
  ['calculates', '计入', 'Reversal', 'Period'],
  ['allocates', '分摊', 'Period', 'Allocation'],
  ['compares', '对照', 'Allocation', 'Baseline'],
]
export const definition: Model = {
  types: [],
  links: edges.map(([key, label, from, to]) => ({ key, label, from, to })),
}
for (const [kind, label, fields] of Object.values(mapping)) {
  let t = definition.types.find((t) => t.key === kind)
  if (!t) {
    t = { key: kind, label, fields: [] }
    definition.types.push(t)
  }
  for (const [key, name] of Object.entries(fields)) {
    const type: Field['type'] =
      kind === 'ReturnParcel'
        ? 'boolean'
        : name.endsWith('分')
          ? 'money'
          : ['qty', 'times'].includes(key)
            ? 'integer'
            : 'string'
    t.fields.push({
      key,
      label: key === 'path' ? '允许路径' : type === 'money' ? name.slice(0, -1) + '金额' : name,
      type,
      required: true,
    })
  }
}
definition.types[0].fields.push({ key: 'note', label: '客服备注', type: 'string', required: false })

const author: Actor = { id: 'sample-import', role: 'owner' },
  reviewer: Actor = { id: 'sample-audit', role: 'reviewer' }
export async function seed(pool: Pool, extended = false) {
  const s = 'haohu'
  await pool.begin(async (db) => {
    const [created] =
      await db`insert into spaces(id,title) values(${s},'皓湖电商') on conflict do nothing returning id`
    if (!created && !extended) return
    if (created)
      await saveModel(db, s, author, { definition, seq: 0, note: '退款与经营贡献 · 合成样例模型' }, true)
    for (const [line, label, path] of [
      ['D1007-L2', '仅退款', '仅退款'],
      ['D1008-L1', '退货退款', '退货退款'],
      ['D1009-L1', '维修转人工', '维修'],
      ['D1010-L1', '回执少一分', '仅退款'],
      ...(extended
        ? [
            ['D1011-L1', '退回运单未匹配', '退货退款'],
            ['D1012-L1', '成本分摊差异', '仅退款'],
            ['D1013-L1', '物流、到账与分摊差异', '退货退款'],
          ]
        : []),
    ]) {
      if (
        !created &&
        (!['D1011-L1', 'D1012-L1', 'D1013-L1'].includes(line) ||
          (await db`select code from scenarios where space=${s} and code=${line}`).length)
      )
        continue
      const n = line.slice(1, 5),
        pay = 'DEMO-P' + n,
        refund = 'DEMO-R' + n,
        approval = 'A-' + n
      const unmatched = n === '1011' || n === '1013',
        shortPaid = n === '1010' || n === '1013',
        provisional = n === '1012' || n === '1013'
      const data: Record<string, [string, Facts, string]> = {
        OrderLine: [
          line,
          { line, request: '申请售后', qty: 1, proof: '登记示例' },
          '单件商品，客户提交售后申请。',
        ],
        Shipment: [
          'PK-' + n,
          {
            parcel: 'PK-' + n,
            outbound: '2026-11-28T10:00+08:00',
            deadline: '48小时',
            trace: '超时未投递',
            feedback: '未收到',
          },
          '超过承诺送达时限，客户反馈未收货。',
        ],
        Policy: ['T-' + n, { path }, '售后条款第 3 条，适用路径为' + path + '。'],
        Approval: [
          approval,
          { cap: 100000, prior: 0, frozen: 0, proposed: 18000, approval },
          '本次拟退 180 元，无历史退款和在途冻结。',
        ],
        Submission: [
          'S-' + n,
          { approval, submission: 'S-' + n, times: 0 },
          '已绑定核准单。仅演练，不会提交到支付渠道。',
        ],
        Receipt: [
          refund,
          {
            payment: pay,
            refund,
            matchedPay: pay,
            matchedRefund: refund,
            approved: 18000,
            paidBack: shortPaid ? 17999 : 18000,
            status: '已到账',
            voucher: 'DEMO-V' + n,
          },
          '模拟回执记录的到账金额为 ' + (shortPaid ? '179.99' : '180.00') + ' 元。',
        ],
        Reversal: [
          'RV-' + n,
          { period: '2026-11', reversedPeriod: '2026-12', deduction: 18000, times: 0, match: refund },
          '原成交期为 11 月。12 月单列冲减，本笔尚未记账。',
        ],
        Period: [
          'GM-' + n,
          { period: '2026-12', tax: '含税', paid: 100000, refund: 18000, subsidy: 3000, cost: 51000 },
          '同一结算口径的实付、退款、补贴与销售成本。',
        ],
        Allocation: [
          'AL-' + n,
          provisional
            ? { variable: 7500, version: 'alloc-demo-v1', unallocated: 2700, maturity: '成熟', estimate: '是' }
            : { variable: 9000, version: 'alloc-demo-v1', unallocated: 1200, maturity: '成熟', estimate: '否' },
          provisional
            ? '变动费用暂估 75 元、未分摊 27 元，需与分摊底稿核对。'
            : '变动费用 90 元，另有 12 元未分摊，单独列示。',
        ],
        Baseline: [
          'BL-' + n,
          { definition: '经营贡献对比定义', reference: '同口径对照期样本', calendar: '活动期已标记' },
          '经营贡献采用可比期，标记同期活动。',
        ],
      }
      if (path === '退货退款')
        data.ReturnParcel = [
          'RP-' + n,
          { authorized: true, matched: !unmatched, received: true, inspected: true },
          unmatched ? '退货已授权，承运商尚未匹配退回运单。' : '退货已授权，退回运单、实收与品相均已核对。',
        ]
      const ids: Record<string, string> = {}
      for (const [kind, [code, values, excerpt]] of Object.entries(data)) {
        const title = definition.types.find((t) => t.key === kind)!.label
        const obj = await addObject(db, s, author, { kind, namespace: 'demo-shop', code, title })
        ids[kind] = obj.id
        const src = await submit(db, s, author, {
          objectId: obj.id,
          ref: 'SRC-' + code,
          title: title + ' · ' + code,
          locator: '演练台账 / ' + code,
          values,
          excerpt,
          audience: ['Period', 'Allocation', 'Reversal'].includes(kind) ? 'finance' : 'business',
        })
        await decide(db, s, reviewer, src.id, { decision: 'publish', reason: '已核对合成数据与场景定义' })
      }
      for (const edge of definition.links)
        if (ids[edge.to])
          await addLink(db, s, author, {
            relation: edge.key,
            fromId: ids[edge.from],
            toId: ids[edge.to],
            basis: '台账关联键 ' + line,
          })
      await db`insert into scenarios(space,code,label,object_ids) values(${s},${line},${label},${db.json(ids)})`
      if (n === '1007')
        await submit(db, s, author, {
          objectId: ids.OrderLine,
          ref: 'MEMO-1007',
          title: '客服跟进记录',
          locator: '跟进日志 / 第 2 行',
          values: { note: '客户希望核验后同步处理进度' },
          excerpt: '处理完毕后请同步进度。',
          audience: 'business',
        })
    }
  })
}

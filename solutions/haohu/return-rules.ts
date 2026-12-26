import type { Facts } from '../../src/shared.ts'
export type Sample = { label: string; values: Facts; expected: number | boolean }
export type Slot = {
  step: string
  label: string
  description: string
  expression: string
  effect: 'manual' | 'need' | 'block' | 'amount'
  samples: Sample[]
}
function samples(defaults: Facts, rows: [string, Facts, number | boolean][]): Sample[] {
  return rows.map(([label, override, expected]) => ({ label, values: { ...defaults, ...override }, expected }))
}
// Fixed expectations are maintained independently from the operator's editable expressions.
export const returns: Slot[] = [
  {
    step: 'O02',
    label: '售后路径',
    description: '仅退款、退货退款进入审核，其他诉求转人工。',
    effect: 'manual',
    expression: 'Policy.path == "仅退款" || Policy.path == "退货退款"',
    samples: samples({ 'Policy.path': '仅退款' }, [
      ['仅退款', {}, true],
      ['退货退款', { 'Policy.path': '退货退款' }, true],
      ['维修转人工', { 'Policy.path': '维修' }, false],
    ]),
  },
  {
    step: 'O06',
    label: '退件实收与品相',
    description: '退货退款需核对退件实收和品相，避免未验收入账。',
    effect: 'block',
    expression: 'ReturnParcel.received && ReturnParcel.inspected',
    samples: samples({ 'ReturnParcel.received': true, 'ReturnParcel.inspected': true }, [
      ['已验收', {}, true],
      ['缺少实收', { 'ReturnParcel.received': false }, false],
      ['品相不符', { 'ReturnParcel.inspected': false }, false],
    ]),
  },
  {
    step: 'O08',
    label: '可退余额',
    description: '拟退金额必须为正，不得超过可退实付减去历史已退和在途冻结。',
    effect: 'block',
    expression:
      'Approval.proposed > 0 && Approval.cap >= 0 && Approval.prior >= 0 && Approval.frozen >= 0 && Approval.proposed <= Approval.cap - Approval.prior - Approval.frozen',
    samples: samples(
      { 'Approval.cap': 100000, 'Approval.prior': 0, 'Approval.frozen': 0, 'Approval.proposed': 18000 },
      [
        ['正常退款', {}, true],
        ['等于剩余额度', { 'Approval.prior': 80000, 'Approval.frozen': 2000 }, true],
        ['超出一分', { 'Approval.prior': 80000, 'Approval.frozen': 2001 }, false],
        ['零退款', { 'Approval.proposed': 0 }, false],
        ['负数冻结', { 'Approval.frozen': -1 }, false],
        ['历史异常', { 'Approval.prior': -1 }, false],
      ],
    ),
  },
  {
    step: 'O10',
    label: '核准单与重复提交',
    description: '核准单应与提交单一致，已提交的请求不再发起。',
    effect: 'block',
    expression: 'Submission.approval == Approval.approval && Submission.times == 0',
    samples: samples(
      { 'Submission.approval': 'A-1007', 'Approval.approval': 'A-1007', 'Submission.times': 0 },
      [
        ['首次提交', {}, true],
        ['重复提交', { 'Submission.times': 1 }, false],
        ['其他核准单', { 'Approval.approval': 'A-1008' }, false],
      ],
    ),
  },
  {
    step: 'O09',
    label: '渠道回执核对',
    description: '实退必须等于核准金额，并核对支付单、退款号和到账状态。差异转补证。',
    effect: 'need',
    expression:
      'Receipt.paidBack == Receipt.approved && Receipt.approved == Approval.proposed && Receipt.payment == Receipt.matchedPay && Receipt.refund == Receipt.matchedRefund && Receipt.status == "已到账"',
    samples: samples(
      {
        'Receipt.paidBack': 18000,
        'Receipt.approved': 18000,
        'Approval.proposed': 18000,
        'Receipt.payment': 'P-1',
        'Receipt.matchedPay': 'P-1',
        'Receipt.refund': 'R-1',
        'Receipt.matchedRefund': 'R-1',
        'Receipt.status': '已到账',
      },
      [
        ['足额到账', {}, true],
        ['少退一分', { 'Receipt.paidBack': 17999 }, false],
        ['多退一分', { 'Receipt.paidBack': 18001 }, false],
        ['与核准单不符', { 'Approval.proposed': 17000 }, false],
        ['支付单不符', { 'Receipt.matchedPay': 'P-2' }, false],
        ['退款号不符', { 'Receipt.matchedRefund': 'R-2' }, false],
        ['未到账', { 'Receipt.status': '处理中' }, false],
      ],
    ),
  },
  {
    step: 'R02',
    label: '退款冲减',
    description: '同一退款只冲减一次，金额和对账标识都应与回执一致。',
    effect: 'block',
    expression:
      'Reversal.times == 0 && Reversal.deduction == Receipt.paidBack && Reversal.match == Receipt.refund',
    samples: samples(
      {
        'Reversal.times': 0,
        'Reversal.deduction': 18000,
        'Receipt.paidBack': 18000,
        'Reversal.match': 'R-1',
        'Receipt.refund': 'R-1',
      },
      [
        ['一次冲减', {}, true],
        ['重复冲减', { 'Reversal.times': 1 }, false],
        ['冲减额不符', { 'Reversal.deduction': 17999 }, false],
        ['标识不符', { 'Reversal.match': 'R-2' }, false],
      ],
    ),
  },
  {
    step: 'R10',
    label: '商品毛利',
    description: '按退款期核算实付、已退、补贴和销售成本，金额以分计。',
    effect: 'amount',
    expression: 'Period.paid - Period.refund + Period.subsidy - Period.cost',
    samples: samples(
      { 'Period.paid': 100000, 'Period.refund': 18000, 'Period.subsidy': 3000, 'Period.cost': 51000 },
      [
        ['皓湖演练单', {}, 34000],
        ['没有补贴', { 'Period.subsidy': 0 }, 31000],
        ['部分退款', { 'Period.refund': 8123 }, 43877],
        ['亏损订单', { 'Period.cost': 90000 }, -5000],
        ['零毛利', { 'Period.paid': 66000 }, 0],
      ],
    ),
  },
  {
    step: 'R12',
    label: '经营贡献',
    description: '从商品毛利扣除变动费用，未分摊费用单列，避免二次扣减。',
    effect: 'amount',
    expression: 'Result.gross - Allocation.variable',
    samples: samples({ 'Result.gross': 34000, 'Allocation.variable': 9000, 'Allocation.unallocated': 1200 }, [
      ['皓湖演练单', {}, 25000],
      ['未分摊单列', { 'Allocation.unallocated': 5000 }, 25000],
      ['负贡献', { 'Result.gross': 6000 }, -3000],
      ['费用为零', { 'Allocation.variable': 0 }, 34000],
    ]),
  },
]

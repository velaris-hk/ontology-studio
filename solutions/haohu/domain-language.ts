// Bounded vocabulary for legacy replay and guidance. Never send raw titles or rejection text to a model.
export const knownFields = [
  '退货运单号',
  '承运商',
  '签收时间',
  '支付流水号',
  '退款单号',
  '到账金额',
  '到账时间',
  '交易日期',
  '分摊批次号',
  '分摊月份',
  '分摊依据',
  '归属月份',
  '设备编号',
  '所属车间',
  '凭证编号',
]

export function topicFor(context: string, period: number) {
  return period
    ? '跨期分摊月份'
    : /分摊|费用|成本/.test(context)
      ? '成本分摊'
      : /退货|物流|运单/.test(context)
        ? '退货物流'
        : /到账|退款/.test(context)
          ? '退款到账'
          : /设备|交接/.test(context)
            ? '设备交接'
            : '业务记录'
}

export const round = process.argv.includes('--trial-first')
  ? 1
  : process.argv.includes('--trial-second')
    ? 2
    : 0
export const lines = {
  O04: '提交前核对签收时间及承运商。',
  O09: '提交前核对到账时间及到账金额。',
  R12: '提交前核对分摊月份及分摊依据。',
}
export const ids = { O04: 'D1011-L1', O09: 'D1010-L1', R12: 'D1012-L1' }
export const baseline = (node) => (node === 'R12' ? 3 : 2)
export const version = (node, arm) => baseline(node) + Number(arm === 'variant')
// Synthetic interventions only. Logistics improves, refund stays unchanged and allocation deteriorates.
export const direct = (node, arm) =>
  node === 'O04' ? arm === 'variant' : node === 'R12' ? arm === 'control' : false

// Both rounds exercise identical returns. An improved forecast must not force a better result.
import { round, version } from './trial-fixture.mjs'
export const afterImpact = !!round || process.argv.includes('--impact-after')
export const impact = afterImpact || process.argv.includes('--impact-before')
export const impactPrefix = round
  ? 'trial29-' + round + '-'
  : afterImpact
    ? 'impact28-after-'
    : 'impact28-before-'
export const fields = { O04: '退货运单号', O09: '支付流水号', R12: '分摊批次号' }
export const returnNote = (node) => '演练，未核对' + fields[node] + '，请退回补交。'
export const edition = (node, arm) =>
  round ? version(node, arm) : (node === 'R12' ? 2 : 1) + Number(afterImpact)
export const revisedText = (node) => '提交前逐项核对' + fields[node] + '并留存核对记录。'

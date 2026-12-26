// Forecast rounds use identical returns. Later controlled trials script specific rework patterns.
import { round, version, direct } from './trial-fixture.mjs'
const runtime = process.argv.includes('--runtime')
const governance = runtime || process.argv.includes('--rollout')
const autonomous = governance || process.argv.includes('--autonomy')
const market = autonomous || process.argv.includes('--market')
const canvas = market || process.argv.includes('--capabilities')
const platform = canvas || process.argv.includes('--platform')
const followup = platform || process.argv.includes('--goals-followup')
const goals = followup || process.argv.includes('--goals')
export const optimize = goals
  ? 'goals'
  : ['baseline', 'a', 'b'].find((tag) => process.argv.includes('--optimize-' + tag))
export const allocated = (node) =>
  goals ? followup || node !== 'R12' : !!round || (!!optimize && (node === 'O04' || optimize !== 'baseline'))
export const stage = (node) => (optimize && node === 'O04' ? 2 : 1)
export const firstPass = (node, arm) =>
  allocated(node) && (round ? direct(node, arm) : (followup || node !== 'R12') && arm === 'variant')
export const afterImpact = !!optimize || !!round || process.argv.includes('--impact-after')
export const impact = afterImpact || process.argv.includes('--impact-before')
export const impactPrefix = runtime
  ? 'runtime37-'
  : governance
    ? 'governance36-'
    : autonomous
      ? 'autonomy35-'
      : market
        ? 'market34-'
        : canvas
          ? 'capabilities33-'
          : platform
            ? 'platform32-'
            : followup
              ? 'goals31-followup-'
              : goals
                ? 'goals31-'
                : optimize
                  ? 'opt30-' + optimize + '-'
                  : round
                    ? 'trial29-' + round + '-'
                    : afterImpact
                      ? 'impact28-after-'
                      : 'impact28-before-'
export const fields = { O04: '退货运单号', O09: '支付流水号', R12: '分摊批次号' }
export const returnNote = (node) => '演练，未核对' + fields[node] + '，请退回补交。'
export const edition = (node, arm) =>
  optimize
    ? { O04: 2, O09: 4, R12: goals ? 7 : 5 }[node] + Number(arm === 'variant')
    : round
      ? version(node, arm)
      : (node === 'R12' ? 2 : 1) + Number(afterImpact)
export const revisedText = (node) => '提交前逐项核对' + fields[node] + '并留存核对记录。'

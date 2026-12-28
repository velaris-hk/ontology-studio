import type { Pair } from '../../src/response-language.ts'
import { language, t, count } from './locale.ts'

export function assistantText(original: string, display?: Pair) {
  return display?.[language()] ?? t(original)
}

export function simulationReport(r: {
  total: number
  passed: number
  proofs: unknown[]
  diff: unknown[]
  affected: number
  impact: unknown[]
}) {
  const en = language() === 'en'
  const evidence = r.proofs.length
  const parts = [
    r.total
      ? en
        ? `${r.passed} of ${count(r.total, 'rule test')} passed.`
        : `${r.total} 项规则测试中，${r.passed} 项通过。`
      : en
        ? 'Model and access checks passed. No rule tests ran.'
        : '模型与权限结构检查通过。本次未运行规则测试。',
    evidence
      ? en
        ? `Verified ${count(evidence, 'document')} and blocked ${count(evidence, 'invalid submission')}.`
        : `已核验 ${evidence} 份凭证，拦截 ${evidence} 次不符合条件的提交。`
      : '',
    r.impact.length
      ? en
        ? `Replayed ${count(r.impact.length, 'evidence request')}.`
        : `已预演 ${r.impact.length} 条补证路径。`
      : '',
    r.diff.length
      ? en
        ? `Access changes affect ${count(r.affected, 'account')}.`
        : `权限变更涉及 ${r.affected} 个账号。`
      : en
        ? 'Access stays the same.'
        : '权限不变。',
  ]
  return parts.filter(Boolean).join(en ? ' ' : '')
}

const review = {
  draft: [
    '请核对变更范围和模拟结果，再提交审核。',
    'Check the proposed changes and simulation results before submitting for review.',
  ],
  pending: ['等待另一位审核人核对本次变更。', 'An independent reviewer must check these changes.'],
  approved: ['审核已通过，等待发布。', 'Approved. The changes are ready to publish.'],
  rejected: [
    '方案已退回，请按审核意见修改后重新验证。',
    'Changes requested. Revise the proposal and run the simulation again.',
  ],
  published: ['审核已通过，变更已发布。', 'Approved and published.'],
}

export function reviewSummary(stage: keyof typeof review, revision: number) {
  return language() === 'en'
    ? `Revision ${revision} · ${review[stage][1]}`
    : `第 ${revision} 版 · ${review[stage][0]}`
}

import { createHash } from 'node:crypto'
import { ensure } from '../../src/shared.ts'
import { z } from 'zod'

export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const paths = {
  'D1011-L1': ['O04', 'R12'],
  'D1010-L1': ['O09', 'R12'],
  'D1012-L1': ['R12'],
  'D1013-L1': ['O04', 'O09', 'R12'],
}
export const guide =
  'Haohu exercise. Refund audit nodes: O04 return logistics, O09 refund settlement, R12 cost allocation. Amounts in integer fen. Contribution = gross - variable. Never aggregate across native and agent because they are paired exercises.\n'
export const fields = {
  exercise: 'Unique synthetic journey key',
  scenario: 'Exercise scenario code',
  entry: 'Zhimai entry, native or agent',
  approved_steps: 'Approved evidence nodes in execution order',
  returned: 'Rejected submissions before successful review',
  refund_fen: 'Refund in fen',
  gross_fen: 'Gross profit in fen',
  variable_fen: 'Variable expense in fen',
  contribution_fen: 'Operating contribution in fen',
  unallocated_fen: 'Unallocated expenses in fen',
}
const envelope = z.object({
  id: z.string(),
  scenario: z.string(),
  entry: z.string(),
  source_mode: z.string(),
  state: z.string(),
  rule_rev: z.number().nullable(),
  invalid: z.boolean(),
  resumable: z.boolean(),
  calls: z.array(z.object({ model_rev: z.number(), rule_rev: z.number() })),
  supplements: z.array(z.object({ node: z.string(), state: z.string() })),
  summary: z.unknown(),
})
const amount = z.number().int()
const balances = z.object({
  refund: amount,
  gross: amount,
  variable: amount,
  contribution: amount,
  unallocated: amount,
})
// listRuns is newest first. Use a single signed result for each entry and scenario.
export function projection(input: unknown[], model: number, rules: number, ceilingFen = 1000) {
  ensure(
    Number.isSafeInteger(ceilingFen) && ceilingFen >= 700 && ceilingFen < 2700,
    '当前分摊阈值不适用这组演练凭证',
  )
  const runs = input.map((t) => envelope.safeParse(t).data).filter((t) => !!t)
  const rows = []
  const ids: string[] = []
  for (const [scenario, nodes] of Object.entries(paths)) {
    // The two settled scenarios have 12 yuan outstanding. Equality passes the R12 rule.
    const steps = ceilingFen >= 1200 && ['D1010-L1', 'D1011-L1'].includes(scenario) ? nodes.slice(0, 1) : nodes
    for (const entry of ['native', 'agent']) {
      const run = runs.find(
        (r) =>
          r.scenario === scenario &&
          r.entry === entry &&
          r.source_mode === 'synthetic' &&
          r.state === 'accepted' &&
          r.rule_rev === rules,
      )
      ensure(
        run &&
          !run.invalid &&
          !run.resumable &&
          run.calls.length &&
          run.calls.every((t) => t.model_rev === model && t.rule_rev === rules),
        '需完成当前版本的双入口签收，并核对证据有效期',
      )
      const approved = run.supplements.filter((t) => t.state === 'approved').map((t) => t.node)
      ensure(
        approved.join(',') === steps.join(',') &&
          run.supplements.every((t) => ['approved', 'rejected'].includes(t.state)),
        '补证节点尚未通过审核',
      )
      const m = balances.safeParse(run.summary).data
      ensure(m && m.gross - m.variable === m.contribution, '经营贡献未对账')
      rows.push({
        exercise: scenario + '-' + entry,
        scenario,
        entry,
        approved_steps: steps.join('_'),
        returned: run.supplements.length - steps.length,
        refund_fen: m.refund,
        gross_fen: m.gross,
        variable_fen: m.variable,
        contribution_fen: m.contribution,
        unallocated_fen: m.unallocated,
      })
      ids.push(run.id)
    }
  }
  const csv =
    [Object.keys(fields), ...rows.map((row) => Object.values(row))].map((row) => row.join(',')).join('\n') +
    '\n'
  const key = digest(JSON.stringify({ model, rules, ids, csv, guide, fields }))
  return { model, rules, rows, csv, key, tag: 'V' + model + ' R' + rules + ' ' + key.slice(0, 12) }
}
export type Snapshot = ReturnType<typeof projection>

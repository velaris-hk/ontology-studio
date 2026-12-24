import { z } from 'zod'
import type { Connection } from '../integrations/zhimai/client.ts'
import { listRuns } from './runs.ts'
import type { DB } from './db.ts'
import type { Report } from '../integrations/engines/plan.ts'

const amount = z.number().int()
const signed = z.object({
  entry: z.enum(['native', 'agent']),
  scenario: z.string(),
  company: z.string(),
  version: z.string(),
  case_id: z.string(),
  created_at: z.date(),
  rule_rev: z.number(),
  state: z.literal('accepted'),
  resumable: z.literal(false),
  invalid: z.literal(false),
  source_mode: z.literal('synthetic'),
  calls: z.array(z.object({ rule_rev: z.number(), model_rev: z.number() })).min(1),
  recalculations: z.array(z.unknown()),
  supplements: z.array(z.object({ state: z.enum(['approved', 'rejected']), node: z.string() })),
  summary: z.object({
    contribution: amount,
    gross: amount,
    variable: amount,
    refund: amount,
    unallocated: amount,
  }),
})
export function summarize(
  records: unknown[],
  report: Pick<Report, 'modelRev' | 'ruleRev' | 'routes'>,
  host: Pick<Connection, 'version' | 'companyId'>,
  published: Date,
) {
  // listRuns returns newest first. Compare only matching scenarios across the two entries.
  const selected = new Map<string, z.infer<typeof signed>>()
  for (const row of records) {
    const run = signed.safeParse(row).data
    if (
      !run ||
      run.company !== host.companyId ||
      run.version !== host.version ||
      run.created_at < published ||
      run.rule_rev !== report.ruleRev ||
      run.calls.some((t) => t.model_rev !== report.modelRev || t.rule_rev !== run.rule_rev) ||
      !report.routes.some((t) => t.entries.includes(run.entry))
    )
      continue
    const key = run.entry + '-' + run.scenario
    if (!selected.has(key)) selected.set(key, run)
  }
  const runs = [...selected.values()]
  const native = runs.filter((t) => t.entry === 'native')
  let pairs = 0,
    differences = 0
  for (const n of native) {
    const a = selected.get('agent-' + n.scenario)
    if (!a) continue
    pairs++
    const signature = (r: typeof n) =>
      JSON.stringify([r.summary, r.supplements.filter((s) => s.state === 'approved').map((s) => s.node)])
    if (signature(n) !== signature(a)) differences++
  }
  return {
    native: native.length,
    agent: runs.length - native.length,
    pairs,
    differences,
    unbalanced: runs.filter((r) => r.summary.gross - r.summary.variable !== r.summary.contribution).length,
    calls: runs.reduce((n, r) => n + r.calls.length, 0),
    recalculations: runs.reduce((n, r) => n + r.recalculations.length, 0),
  }
}
export async function outcome(db: DB, s: string, report: Report, c: Connection, published: Date) {
  return summarize(await listRuns(db, s), report, c, published)
}
export type Outcome = ReturnType<typeof summarize>

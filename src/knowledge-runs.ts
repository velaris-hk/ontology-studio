import type { DB } from './db.ts'
import type { Access } from './access.ts'
import { toolsFor } from '../examples/workspace.ts'
import { inRange } from '../examples/access.ts'
import { current, receipts, type Origin } from './knowledge-signals.ts'
import { canReadCase } from './knowledge.ts'
import { verifyAccess } from './foundry-workbench.ts'
import { ensure } from './shared.ts'

type Note = { id: string; revision: number; title: string; guidance: string; evidence: string }
type Ref = { id: string; scenario: string; entry: string; invalid?: boolean }

async function available(tx: DB, s: string, u: Access) {
  const profile = u.view.current
  if (!toolsFor(profile).includes('recall') || !profile.menus.includes('runs')) return []
  const rows = await tx<
    (Note & { origin: Origin; scenario: string })[]
  >`select id,revision,title,guidance,evidence,origin,scenario
 from enterprise_lessons where space=${s} and issuer=${u.identity.issuer} and state='published'
 and scenario is not null and valid_until>now() and ${profile.key}=any(audience)`
  const allowed = rows.filter((r) => canReadCase(profile, r.scenario) && r.origin.type === 'case')
  if (!allowed.length) return []
  const samples = await receipts(
    tx,
    s,
    allowed.flatMap((r) => r.origin.refs),
  )
  return allowed.filter((r) => current(r.origin, r.scenario, undefined, samples))
}

// At first start, pin references in the same transaction as the case. Never pass advice to the rule VM.
export async function pinKnowledge(tx: DB, s: string, u: Access, run: Ref) {
  if (!['native', 'agent'].includes(run.entry)) return
  await verifyAccess(tx, s, u)
  const p = u.view.current
  ensure(
    u.session.selected.get(s) === p.key && inRange(p, run.scenario, run.entry),
    '办理身份或数据范围已变化',
    403,
  )
  for (const row of await available(tx, s, u))
    if (row.scenario === run.scenario) {
      await tx`insert into run_lessons(space,issuer,run_id,lesson_id,revision)
   values(${s},${u.identity.issuer},${run.id},${row.id},${row.revision}) on conflict do nothing`
    }
}

export async function caseGuidance(tx: DB, s: string, u: Access, runs: Ref[]) {
  const notes = new Map<string, Note[]>()
  const visible = runs.filter((r) => !r.invalid && inRange(u.view.current, r.scenario, r.entry))
  if (!visible.length || !toolsFor(u.view.current).includes('recall')) return notes
  const uses =
    await tx`select * from run_lessons where space=${s} and issuer=${u.identity.issuer} and run_id in ${tx(visible.map((r) => r.id))}`
  if (!uses.length) return notes
  const lessons = await available(tx, s, u)
  for (const use of uses) {
    const row = lessons.find((r) => r.id === use.lesson_id && r.revision === use.revision)
    if (!row || !visible.some((r) => r.id === use.run_id && r.scenario === row.scenario)) continue
    const { id, revision, title, guidance, evidence } = row
    notes.set(use.run_id, [...(notes.get(use.run_id) ?? []), { id, revision, title, guidance, evidence }])
  }
  return notes
}

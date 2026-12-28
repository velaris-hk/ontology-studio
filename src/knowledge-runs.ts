import { pinOutcome } from './semantic-outcomes.ts'
import { authority } from './org-access.ts'
import { allocation, included } from './knowledge-trials.ts'
import { z } from 'zod'
import { audit, type Pool, type DB } from './db.ts'
import { lock } from './catalog.ts'
import { invalidRun } from './run-validity.ts'
import { assertSafe } from './implementation.ts'
import type { Access } from './access.ts'
import { toolsFor } from '../examples/workspace.ts'
import { can, inRange } from '../examples/access.ts'
import { current, receipts, type Origin } from './knowledge-signals.ts'
import { canReadCase } from './knowledge.ts'
import { verifyAccess } from './foundry-workbench.ts'
import { ensure } from './shared.ts'

type Note = {
  id: string
  revision: number
  title: string
  guidance: string
  evidence: string
  edition?: number
  adopted?: boolean | null
  canRespond?: boolean
  arm?: 'control' | 'variant'
  phase?: number
}
type Ref = { id: string; scenario: string; entry: string; invalid?: boolean; state?: string; actor?: string }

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
  await pinOutcome(tx, s, u, { kind: 'run', id: run.id, entry: run.entry, scenario: run.scenario })
  for (const row of await available(tx, s, u))
    if (row.scenario === run.scenario) {
      const pin = await allocation(tx, s, u, row, run.entry)
      if (!pin) continue
      await tx`insert into run_lessons(space,issuer,run_id,lesson_id,revision,trial_id,arm,phase)
   values(${s},${u.identity.issuer},${run.id},${row.id},${pin.revision},${pin.trial ?? null},${pin.arm ?? null},${pin.phase ?? null}) on conflict do nothing`
    }
}

export async function caseGuidance(tx: DB, s: string, u: Access, runs: Ref[]) {
  const notes = new Map<string, Note[]>()
  const visible = runs.filter((r) => !r.invalid && inRange(u.view.current, r.scenario, r.entry))
  if (!visible.length || !toolsFor(u.view.current).includes('recall')) return notes
  const uses = await tx`select u.*,e.edition,e.guidance,f.adopted,c.rollout from run_lessons u
    left join lesson_changes c on (c.space,c.issuer,c.lesson_id,c.id)=(u.space,u.issuer,u.lesson_id,u.trial_id)
    join lesson_editions e on (e.space,e.issuer,e.lesson_id,e.revision)=(u.space,u.issuer,u.lesson_id,u.revision)
    left join lesson_feedback f on (f.space,f.issuer,f.run_id,f.lesson_id)=(u.space,u.issuer,u.run_id,u.lesson_id)
    where u.space=${s} and u.issuer=${u.identity.issuer} and u.run_id in ${tx(visible.map((r) => r.id))} and e.valid_until>now()`
  if (!uses.length) return notes
  const lessons = await available(tx, s, u)
  const govern = toolsFor(u.view.current).includes('govern')
  const org = !govern && uses.some((x) => x.arm === 'variant') ? await authority(tx, s) : undefined
  for (const use of uses) {
    const row = lessons.find((r) => r.id === use.lesson_id)
    const run = visible.find((r) => r.id === use.run_id && r.scenario === row?.scenario)
    if (!row || !run) continue
    if (use.arm === 'variant' && !govern && (!use.rollout || !included(use.rollout, u, org, run.scenario)))
      continue
    const { id, title, evidence } = row
    const { revision, guidance, edition, adopted } = use
    const canRespond = adopted === null && canRespondTo(run, u)
    notes.set(use.run_id, [
      ...(notes.get(use.run_id) ?? []),
      {
        id,
        revision,
        title,
        guidance,
        evidence,
        edition,
        adopted,
        canRespond,
        arm: use.arm ?? undefined,
        phase: use.phase ?? undefined,
      },
    ])
  }
  return notes
}

function canRespondTo(run: Ref, u: Access) {
  const p = u.view.current
  return (
    ['operator', 'owner'].includes(p.key) &&
    run.actor === u.actor.id &&
    ['need', 'waiting'].includes(run.state ?? '') &&
    (run.entry === 'agent' || run.entry === 'native') &&
    can(p, run.entry) &&
    inRange(p, run.scenario, run.entry)
  )
}
const feedback = z.strictObject({
  id: z.uuid(),
  lesson: z.uuid(),
  revision: z.number().int().positive(),
  adopted: z.boolean(),
  reason: z.string().trim().max(180),
})
export async function recordFeedback(db: Pool, s: string, u: Access, input: unknown) {
  const x = feedback.parse(input)
  assertSafe(x)
  ensure(x.adopted || x.reason.length >= 3, '请说明没有采纳的原因', 400)
  return db.begin(async (tx) => {
    await lock(tx, s)
    await verifyAccess(tx, s, u)
    ensure(
      u.spaces.some((r) => r.id === s) &&
        u.view.subject === u.identity.user.key &&
        u.identity.user.status === 'active' &&
        u.session.selected.get(s) === u.view.current.key,
      '当前身份已变更',
      403,
    )
    const [run] = await tx<
      Ref[]
    >`select id,state,scenario,actor,entry,${invalidRun(tx)} as invalid from runs r where r.space=${s} and r.id=${x.id} for update`
    ensure(run && canRespondTo(run, u), '仅办理人在办理过程中可以反馈', 403)
    const list = (await caseGuidance(tx, s, u, [run])).get(run.id)
    const note = list?.find((l) => l.id === x.lesson && l.revision === x.revision)
    ensure(note, '引用已失效或没有使用权限', 403)
    const [saved] = await tx`insert into lesson_feedback(space,issuer,run_id,lesson_id,actor,adopted,reason)
     values(${s},${u.identity.issuer},${x.id},${x.lesson},${u.actor.id},${x.adopted},${x.reason}) on conflict do nothing returning actor`
    if (!saved) {
      const [prior] =
        await tx`select * from lesson_feedback where space=${s} and issuer=${u.identity.issuer} and run_id=${x.id} and lesson_id=${x.lesson}`
      ensure(
        prior?.actor === u.actor.id && prior.adopted === x.adopted && prior.reason === x.reason,
        '本次办理已反馈',
      )
    } else
      await audit(tx, s, u.actor.id, x.adopted ? '采纳企业知识' : '未采纳企业知识', x.lesson, {
        revision: x.revision,
        entry: run.entry,
      })
    return { adopted: x.adopted }
  })
}

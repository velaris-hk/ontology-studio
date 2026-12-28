import { randomUUID } from 'node:crypto'
import { pinKnowledge } from '../src/knowledge-runs.ts'
import type { Access } from '../src/access.ts'
import { inspectSemantics } from '../src/semantic-worker.ts'
import { db, space, owner, factory, fresh, ask, label, tuning, call } from './semantic-fixture.ts'
const local = (u: Access): Access => ({ ...u, view: { ...u.view, mode: 'demo' } })
const retail = local(owner),
  plant = local(factory),
  empty = local(fresh)
const run = (u: Access) => inspectSemantics(db, async () => u, u.spaces[0].id)
async function control(u: Access, step = 'enable', personal = true) {
  const revision = (await tuning(u)).operations!.patrol.revision
  const cmd = { action: 'semanticPatrol', step, personal, request: randomUUID(), revision, hours: 6 }
  await call(u, cmd)
  await call(u, cmd)
}
async function observe(u: Access, phrases: string[], target: string) {
  for (const [i, n] of phrases.entries()) {
    const q = i ? '解释' + n : 'Define ' + n
    await ask(q, u)
    await label(u, target)
  }
}
const cases = [
  ['ReturnParcel', 'D1011-L1', 'inbound freight', '逆向运抵'],
  ['Receipt', 'D1010-L1', 'ledger release', '清账核对'],
  ['Allocation', 'D1012-L1', 'expense apportionment', '销项摊派'],
] as const
async function object(s: string, kind: string, code: string) {
  const [o] =
    await db`insert into objects(space,kind,namespace,code,title,rev)values(${s},${kind},'ops',${code},${code},1) returning id`
  return o.id as string
}
async function receipt(u: Access, scenario: string, entry: string, signed = true) {
  return db.begin(async (tx) => {
    const id = randomUUID()
    await tx`insert into runs(space,id,scenario,actor,company,version,request_key,entry,state)values(
    ${space},${id},${scenario},${u.actor.id},${randomUUID()},'fixture',${randomUUID()},${entry},'running')`
    await pinKnowledge(tx, space, u, { id, scenario, entry })
    await tx`update runs set state='accepted',case_id=${randomUUID()},summary=${tx.json({ contribution: 12500 })},
    handoff=${tx.json({ decision: signed ? 'accept' : 'return', lastState: 'done' })},changed_at=created_at+interval '9 minutes' where space=${space} and id=${id}`
    return id
  })
}

export { local, retail, plant, empty, run, control, observe, cases, object, receipt }

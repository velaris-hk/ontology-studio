import { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrate, pool } from '../src/db.ts'
import { saveModel } from '../src/catalog.ts'
import { demoDirectory } from '../examples/organization.ts'
import { firstPolicy, type Profile } from '../examples/access.ts'
import { desk } from '../src/workspace.ts'
import type { Access } from '../src/access.ts'
import { definition as retail } from '../solutions/haohu/index.ts'
import { withLanguage } from '../src/response-language.ts'
assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  space = randomUUID(),
  other = randomUUID()
const directory = demoDirectory()
const policy = firstPolicy(directory, directory.members[0], true)
function who(key: string, member = key, s: string = space, overrides: Partial<Profile> = {}): Access {
  const current = { ...policy.profiles.find((p) => p.key === key)!, ...overrides }
  const user = { ...directory.members[0], key: member, local: false }
  return {
    identity: { directory, user, issuer: 'org', mode: 'session' },
    policy,
    actor: { id: member, role: current.role },
    spaces: [{ id: s, title: s }],
    session: {
      subject: member,
      issuer: 'org',
      selected: new Map([[s, key]]),
      confirmed: true,
      last: Date.now(),
    },
    view: { version: 1, current, choices: [], subject: member, label: member, mode: 'session' },
  }
}
const owner = who('owner'),
  reviewer = who('reviewer'),
  op = who('operator')
const state = (a = owner) => desk(db, a.spaces[0].id, a, { action: 'status' })
const call = async (a: Access, body: object, lang = 'en') => {
  const { cursor } = await state(a)
  return withLanguage(lang, () =>
    desk(db, a.spaces[0].id, a, { cursor, ...body }, async () => {
      throw Error('Local only')
    }),
  )
}
const ask = (question: string, a = owner, lang = 'en') => call(a, { action: 'ask', question }, lang)
import { concept, wordingFor, type Candidate } from '../examples/learning.ts'
import type { Experiment, TrialStep } from '../examples/semantic-trial.ts'
import { changqing } from '../solutions/changqing/index.ts'
const blank = randomUUID()
const factory = who('owner', 'owner', other),
  fresh = who('owner', 'owner', blank)
const learn = async (a = owner) => (await call(a, { action: 'learning' })).terms!.learning!
const file = (name: string, value: string) => ({ name, data: Buffer.from(value).toString('base64') })
const scan = async (a: Access, files: { name: string; data: string }[], history = false, model = false) =>
  (await call(a, { action: 'discoverTerms', files, history, model })).terms!.learning!.batch!
const prepare = async (a: Access, c: Candidate, id = c.targets[0]) => {
  const target = id
    ? (await state(a)).terms!.assets.find((t) => t.id === id)!
    : concept('concept:' + c.id, c.words[0], c.newStamp!, true)
  return {
    target: target.id,
    version: target.version,
    stamp: target.stamp,
    candidate: c.id,
    text: wordingFor(target, c),
  }
}
const preview = async (a: Access, proposal: object) =>
  (await call(a, { action: 'previewTerm', ...proposal })).terms!.learning!.preview!
const decideTerm = (a: Access, id: string, decision = 'published') =>
  call(a, { action: 'decideTerm', id, decision, note: 'Independent check' })
const approve = async (a: Access, proposal: object) => {
  const impact = (await preview(a, proposal)).digest
  const id = randomUUID()
  await call(a, { action: 'submitTerm', id, ...proposal, impact })
  await decideTerm(who('reviewer', 'check', a.spaces[0].id), id)
}
before(async () => {
  await migrate(db)
  await db.begin(async (tx) => {
    for (const [s, title, definition] of [
      [space, 'Haohu Retail', retail],
      [other, 'Changqing Manufacturing', changqing.blueprint.definition],
      [blank, 'Blank', undefined],
    ] as const) {
      await tx`insert into spaces(id,title) values(${s},${title})`
      await tx`insert into access_versions(space,version,issuer,policy,author,reason) values(${s},1,'org',${tx.json(policy)},'owner','test')`
      if (definition) await saveModel(tx, s, owner.actor, { definition, seq: 0, note: 'Fixture' }, true)
    }
  })
})
after(() => db.end())

const tuning = async (a = owner) => (await call(a, { action: 'optimization' })).terms!.learning!.tuning!
const label = async (a: Access, target: string, articles: string[] = []) => {
  const row = (await learn(a)).samples.at(-1)!
  await call(a, { action: 'labelQuery', id: row.id, expected: [target], relevant: articles })
}
const decision = (trial: Experiment, step: TrialStep) => ({
  action: 'decideOptimization',
  step,
  id: trial.id,
  revision: trial.revision,
  check: trial.check,
  request: randomUUID(),
  note: 'Independent review of the paired outcomes',
})
async function trial(a: Access, id: string) {
  const t = (await tuning(a)).trials.find((x) => x.id === id)
  assert.ok(t)
  return t
}
export {
  who,
  db,
  owner,
  label,
  other,
  space,
  blank,
  factory,
  ask,
  scan,
  file,
  fresh,
  prepare,
  reviewer,
  approve,
  op,
  state,
  call,
  tuning,
  learn,
  decision,
  trial,
}

import { tmpdir } from 'node:os'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { after, before } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { migrate, pool } from '../src/db.ts'
import { firstPolicy } from '../examples/access.ts'
import { demoDirectory } from '../examples/organization.ts'
import type { Access } from '../src/access.ts'
import { createPublisher, seal, type Release } from '../modules/market.ts'
import { market, type MarketItem } from '../src/market.ts'
import { compositions } from '../src/compositions.ts'

assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/studio_test')
const db = pool(),
  alpha = randomUUID(),
  beta = randomUUID(),
  directory = demoDirectory()
const policy = firstPolicy(directory, directory.members[0], true)
function user(s: string, role = 'owner', subject = role, issuer = s): Access {
  const current = policy.profiles.find((p) => p.key === role)!
  return {
    identity: {
      issuer,
      mode: 'session',
      directory,
      user: { ...directory.members[0], local: false, key: subject },
    },
    actor: { role: current.role, id: subject + '-' + role },
    policy,
    view: { subject, mode: 'session', version: 1, label: subject, current, choices: [] },
    spaces: [{ id: s, title: 'lab' }],
    session: { issuer, subject, last: Date.now(), confirmed: true, selected: new Map([[s, role]]) },
  }
}
const status = { action: 'status' }
const invoke = async (s: string, body: object, agent = user(s)) =>
  (await compositions(db, s, agent, body)) as Record<string, any>
before(async () => {
  await migrate(db)
  for (const s of [alpha, beta]) {
    await db`insert into spaces(id,title) values(${s},'隔离测试')`
    await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${s},1,${s},${db.json(policy)},'owner','test')`
  }
})
after(async () => {
  await db.end()
})
const reviewer = user(alpha, 'reviewer')
const query = async (s = alpha) => (await market(db, s, user(s), status)) as { items: MarketItem[] }
const request = async (digest: string, previous: string | null = null, s = alpha) => {
  const cmd = { action: 'request', id: randomUUID(), digest, previous }
  await market(db, s, user(s), cmd)
  return { action: 'review', id: cmd.id, digest, approve: true, reason: '独立复核能力与范围' }
}
const prompt = (question: string) => ({
  id: randomUUID(),
  action: 'generate',
  question,
  files: [],
  useModel: false,
})
const accept = async (key: object, trial: string) => {
  await invoke(alpha, { action: 'submit', ...key, trial })
  await invoke(alpha, { action: 'review', ...key, trial, approve: true, reason: '核对模拟通过' }, reviewer)
}
const flow = async (id: string) => (await invoke(alpha, status)).editions.find((e: any) => e.id === id)
async function setup(t: import('node:test').TestContext, routes: object[] = []) {
  const dir = await mkdtemp(join(tmpdir(), 'partner-'))
  const keys = createPublisher(),
    publisher = 'lab-' + randomUUID().slice(0, 8)
  process.env.STUDIO_MARKET = join(dir, 'trust.json')
  const trust = async (publicKey = keys.publicKey) =>
    writeFile(
      process.env.STUDIO_MARKET!,
      JSON.stringify([{ id: publisher, name: '测试发布方', publicKey, spaces: [alpha], routes }]),
    )
  await trust()
  t.after(async () => {
    delete process.env.STUDIO_MARKET
    await rm(dir, { recursive: true })
  })
  const sign = (r: Release) => seal({ ...r, publisher }, keys.privateKey)
  return { sign, publisher, trust }
}

export { db, alpha, beta, policy, user, invoke, status, reviewer, query, request, prompt, accept, flow, setup }

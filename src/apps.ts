import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { sid } from './catalog.ts'
import { ensure, text, type Actor } from './shared.ts'

const client = z.strictObject({
  id: sid,
  space: sid,
  purpose: text,
  rev: z.uuid(),
  key: z.string().regex(/^[a-f0-9]{64}$/),
  enabled: z.boolean(),
})
type Client = z.infer<typeof client>
const folder = process.env.STUDIO_APP_DIR || '.local/apps'
const file = (id: string) => folder + '/' + sid.parse(id) + '.json'
export async function register(id: string, space: string, purpose: string) {
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const row = client.parse({
    id,
    space,
    purpose,
    rev: randomUUID(),
    key: randomBytes(32).toString('hex'),
    enabled: true,
  })
  await writeFile(file(id), JSON.stringify(row), { mode: 0o600, flag: 'wx' })
  return row
}
async function lookup(id: string) {
  return client.parse(JSON.parse(await readFile(file(id), 'utf8')))
}
export type AppSummary = {
  id: string
  space: string
  purpose: string
  rev: string
  enabled: boolean
}
export async function list(space: string): Promise<AppSummary[]> {
  const names = await readdir(folder).catch(() => [])
  const out: AppSummary[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const row = client.parse(JSON.parse(await readFile(folder + '/' + name, 'utf8')))
      if (row.space === space)
        out.push({ id: row.id, space: row.space, purpose: row.purpose, rev: row.rev, enabled: row.enabled })
    } catch {
      /* Ignore malformed or unrelated files in app directory. */
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
}
export async function disable(id: string, space?: string) {
  const row = await lookup(id).catch(() => null)
  ensure(row && (!space || row.space === space), '应用不存在', 404)
  await writeFile(file(id), JSON.stringify({ ...row, enabled: false }), { mode: 0o600 })
}
export async function application(header: string, s: string, x: Record<string, unknown>): Promise<Actor> {
  const pair = /^Bearer ([a-z0-9_-]{2,51})\.([a-f0-9]{64})$/.exec(header)
  ensure(pair, '应用身份无效', 401)
  const row: Client | null = await lookup(pair[1]).catch(() => null)
  ensure(
    row && row.enabled && row.id === pair[1] && timingSafeEqual(Buffer.from(row.key), Buffer.from(pair[2])),
    '应用身份无效',
    401,
  )
  ensure(
    row.space === s &&
      row.purpose === x.purpose &&
      typeof x.consumerRef === 'string' &&
      x.consumerRef.startsWith(row.id + '/'),
    '应用授权范围不匹配',
    403,
  )
  return { id: 'app/' + row.id + '/' + row.rev, role: 'viewer', space: s }
}

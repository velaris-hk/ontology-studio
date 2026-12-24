import postgres from 'postgres'
import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import type { Foundry } from './foundry.ts'
import type { Snapshot } from './snapshot.ts'

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const sync = z.object({ id, status: z.string(), rowsSynced: z.string() })
const connector = z.object({
  id,
  kind: z.literal('postgres'),
  name: z.literal('Velaris · Haohu reviews'),
  config: z.object({
    postgres: z.object({
      host: z.literal('velaris-feed19'),
      database: z.literal('haohu'),
      schema: z.literal('studio'),
      user: z.literal('reader'),
      tables: z.tuple([z.literal('reviews')]),
    }),
  }),
  lastSync: sync.nullish(),
})
export async function source(h: Foundry) {
  const list = z.object({ connectors: z.array(z.unknown()) }).parse(await h.call('/connectors'))
  return list.connectors.map((c) => connector.safeParse(c).data).find((c) => !!c)
}
export function exercises(s: Snapshot) {
  return s.rows.map((row) => ({ ...row, exercise: row.exercise + '-' + s.key.slice(0, 12) }))
}
export async function feed(h: Foundry, s: Snapshot, config: string) {
  const { reader, writer } = z
    .object({ reader: z.string().length(64), writer: z.string().length(64) })
    .parse(JSON.parse(config))
  const sql = postgres({
    host: '127.0.0.1',
    port: 39898,
    database: 'haohu',
    user: 'writer',
    password: writer,
    max: 1,
    connect_timeout: 4,
  })
  try {
    const rows = exercises(s).map((row) => ({ ...row, snapshot: s.key }))
    await sql.begin(async (tx) => {
      await tx`insert into studio.reviews ${tx(rows)} on conflict(exercise) do nothing`
      const [{ n }] = await tx`select count(*)::int n from studio.reviews where snapshot=${s.key}`
      ensure(n === rows.length, '演练库行数不一致')
    })
  } finally {
    await sql.end()
  }
  const linked =
    (await source(h)) ??
    connector.parse(
      z.object({ connector }).parse(
        await h.call('/connectors', {
          name: 'Velaris · Haohu reviews',
          config: {
            postgres: {
              host: 'velaris-feed19',
              port: 5432,
              database: 'haohu',
              schema: 'studio',
              tables: ['reviews'],
              user: 'reader',
              password: reader,
              disableTls: true,
            },
          },
        }),
      ).connector,
    )
  const active = linked.lastSync
  if (active && ['CONNECTOR_SYNC_STATUS_RUNNING', 'CONNECTOR_SYNC_STATUS_QUEUED'].includes(active.status))
    return { connector: linked.id, sync: active.id }
  const result = z.object({ sync }).parse(await h.call('/connectors/' + linked.id + ':sync', {}))
  return { connector: linked.id, sync: result.sync.id }
}

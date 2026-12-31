import postgres from 'postgres'
import { readFile } from 'node:fs/promises'
import { ensure } from './shared.ts'
export type DB = postgres.ISql
export type Pool = postgres.Sql
export function pool() {
  ensure(process.env.DATABASE_URL, '缺少专用数据库连接', 500)
  return postgres(process.env.DATABASE_URL, {
    max: 8,
    onnotice: () => {},
    idle_timeout: 10,
    connect_timeout: 4,
  })
}
export async function migrate(db: Pool) {
  await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(13014050)`
    await tx`create table if not exists studio_migrations (id text primary key, applied_at timestamptz default now())`
    for (const name of [
      '001-core',
      '002-entry',
      '003-review',
      '004-modeling',
      '005-execution',
      '006-routing',
      '007-recovery',
      '008-vouchers',
      '009-verification',
      '010-feeds',
      '011-operations',
      '012-dispatch',
      '013-organization',
      '014-access',
      '015-ai-center',
      '016-implementation',
      '017-engines',
      '018-studio-jobs',
      '019-job-communications',
      '020-foundry-bindings',
      '021-workspace',
      '022-knowledge',
      '023-governance',
      '024-knowledge-impact',
      '025-knowledge-trials',
      '026-optimization',
      '027-objectives',
      '028-modules',
      '029-compositions',
      '030-market',
      '031-flow-preview',
      '032-operations',
      '033-flow-health',
      '034-governance',
      '035-runtime',
      '036-terminology',
      '037-term-learning',
      '038-semantic-trials',
      '039-semantic-feedback',
      '040-semantic-operations',
      '041-semantic-goals',
      '042-rd-bridge',
    ]) {
      const [exists] = await tx`select 1 from studio_migrations where id=${name}`
      if (!exists) {
        const ddl = await readFile(new URL('../db/' + name + '.sql', import.meta.url), 'utf8')
        await tx.unsafe(ddl)
        await tx`insert into studio_migrations(id) values(${name})`
      }
    }
  })
}
// Join the caller's transaction when validating or applying an entire reviewed change set.
export async function writeIn<T>(db: Pool, active: DB | undefined, change: (tx: DB) => Promise<T>): Promise<T> {
  if (active) return change(active)
  return db.begin(change) as Promise<T>
}
export async function audit(
  db: DB,
  s: string,
  actor: string,
  op: string,
  target: string,
  info: Record<string, string | number | boolean> = {},
) {
  await db`insert into audit(space,actor,operation,subject,info) values(${s},${actor},${op},${target},${db.json(info)})`
}

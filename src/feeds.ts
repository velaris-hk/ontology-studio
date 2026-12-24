import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { audit, type DB, type Pool } from './db.ts'
import { ensure, Problem, type Actor } from './shared.ts'
import { capabilities, type Plan } from '../examples/recovery.ts'
import type { Access, FeedConfig } from '../examples/feeds.ts'
import { feedSchema, accessSchema } from './feed-schema.ts'
import { pull } from './feed-adapters.ts'
import { fingerprint } from './recognition.ts'
import type { Register } from './policy-engine.ts'

const scope = z.strictObject({ node: z.string().refine((k) => Object.hasOwn(capabilities, k)) })
const existing = scope.extend({ id: z.uuid() })
const newFeed = scope.extend({ config: feedSchema, access: accessSchema })
type Result = Awaited<ReturnType<typeof pull>>
const hash = (rows: Result) => fingerprint(Buffer.from(JSON.stringify(rows.records)))
async function master() {
  const path = '.local/verification.key'
  try {
    await writeFile(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  return readFile(path)
}
async function seal(id: string, a: Access) {
  if (!Object.keys(a).length) return null
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', await master(), iv)
  cipher.setAAD(Buffer.from(id))
  const payload = Buffer.concat([cipher.update(JSON.stringify(a), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString('base64')
}
async function unlock(id: string, data: string | null): Promise<Access> {
  if (!data) return {}
  const raw = Buffer.from(data, 'base64'),
    cipher = createDecipheriv('aes-256-gcm', await master(), raw.subarray(0, 12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(raw.subarray(12, 28))
  return JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString('utf8'))
}
export async function feeds(tx: DB, s: string, node: string) {
  return await tx`select f.id,f.title,f.config,f.enabled,f.author,f.current_batch,f.last_success,f.next_at,f.fault,f.failures,
 coalesce(f.lease_until>now(),false) syncing, f.last_success+make_interval(mins=>(f.config->>'maxAge')::int)<=now() stale,
 b.digest,jsonb_array_length(b.records) as count,
 (select coalesce(jsonb_agg(h order by h.id desc),'[]'::jsonb) from (
 select id,actor,result,message,count,created_at from proof_sync_log l where l.space=f.space and l.feed=f.id order by id desc limit 6) h) history
 from proof_feeds f join proof_feed_batches b on (b.space,b.feed,b.id)=(f.space,f.id,f.current_batch)
 where f.space=${s} and f.node=${node} order by f.created_at desc`
}
export async function resolveFeed(tx: DB, s: string, node: string, p: Plan): Promise<Register | undefined> {
  const [f] = await tx`select f.title,f.enabled,f.fault,f.config,f.current_batch,b.records,b.digest,
 f.last_success+make_interval(mins=>(f.config->>'maxAge')::int)<=now() stale
 from proof_feeds f join proof_feed_batches b on (b.space,b.feed,b.id)=(f.space,f.id,f.current_batch)
 where f.space=${s} and f.node=${node} and f.id=${p.policy!.source} for share of f`
  if (!f) return
  const config = f.config as FeedConfig
  ensure(
    p.policy!.fields.every((k) => config.mapping.some((r) => r.to === k.column)),
    '连接缺少对应的台账列',
    400,
  )
  const blocked = !f.enabled ? '数据源已暂停' : f.fault ? '同步失败，暂不可用' : f.stale ? '同步数据已过期' : ''
  return {
    title: f.title,
    records: blocked ? [] : f.records,
    batch: { id: f.current_batch, kind: config.kind, digest: f.digest, demo: config.demo },
    blocked,
  }
}
async function record(
  tx: DB,
  s: string,
  id: string,
  actor: string,
  result: string,
  message: string,
  batch: string | null = null,
  count: number | null = null,
) {
  await tx`insert into proof_sync_log(space,feed,actor,result,message,batch,count) values(${s},${id},${actor},${result},${message},${batch},${count})`
}
async function saveBatch(tx: DB, s: string, id: string, actor: string, f: FeedConfig, out: Result) {
  const digest = hash(out)
  const [last] =
    await tx`select b.digest,b.id from proof_feeds f join proof_feed_batches b on (b.space,b.feed,b.id)=(f.space,f.id,f.current_batch) where f.space=${s} and f.id=${id}`
  const changed = last?.digest !== digest
  const batch = changed ? randomUUID() : last.id
  if (changed)
    await tx`insert into proof_feed_batches(space,feed,id,digest,records) values(${s},${id},${batch},${digest},${tx.json(out.records)})`
  await tx`update proof_feeds set current_batch=${batch},last_success=now(),failures=0,fault=null,claim=null,lease_until=null,
 next_at=case when ${f.every}::int>0 then now()+make_interval(mins=>${f.every}) end where space=${s} and id=${id}`
  await record(
    tx,
    s,
    id,
    actor,
    changed ? 'updated' : 'same',
    changed ? '已切换至新批次' : '无变化，沿用原批次',
    batch,
    out.records.length,
  )
  return { id, batch, digest, count: out.records.length, changed }
}
export function onFailure(config: FeedConfig, failures: number) {
  const enabled = config.failure !== 'pause'
  const wait = config.failure === 'retry' && failures <= 3 ? [1, 5, 15][failures - 1] : config.every
  return { enabled, wait: enabled ? wait : 0 }
}
export async function sync(db: Pool, s: string, node: string, id: string, actor: string, auto = false) {
  const claim = randomUUID()
  const [row] = await db`update proof_feeds set claim=${claim},lease_until=now()+interval '90 seconds'
  where space=${s} and id=${id} and node=${node} and enabled and (lease_until is null or lease_until<now())
  and (not ${auto} or next_at<=now()) returning config,sealed,failures`
  ensure(row, '数据源已暂停、正在同步或不属于当前节点')
  let out: Result
  try {
    out = await pull(db, node, row.config, await unlock(id, row.sealed))
  } catch (e) {
    const msg = e instanceof Problem ? e.message : '连接凭据或查询配置不可用，请新建连接版本'
    const { enabled, wait } = onFailure(row.config, row.failures + 1)
    await db.begin(async (tx) => {
      const [updated] =
        await tx`update proof_feeds set enabled=${enabled},fault=${msg},failures=failures+1,claim=null,lease_until=null,
   next_at=case when ${wait}::int>0 then now()+make_interval(mins=>${wait}) end
   where space=${s} and id=${id} and claim=${claim} returning id`
      if (updated) await record(tx, s, id, actor, 'failed', msg)
    })
    throw new Problem(409, msg)
  }
  return db.begin(async (tx) => {
    const [ready] =
      await tx`select id from proof_feeds where space=${s} and id=${id} and claim=${claim} and enabled for update`
    ensure(ready, '同步已取消或已被新任务接管')
    return saveBatch(tx, s, id, actor, row.config, out)
  })
}
export async function tick(db: Pool) {
  const due =
    await db`select id,node,space from proof_feeds where enabled and next_at<=now() and (lease_until is null or lease_until<now()) order by next_at limit 3`
  await Promise.allSettled(due.map((t) => sync(db, t.space, t.node, t.id, '定时同步', true)))
}
export function schedule(db: Pool) {
  let working = false
  const run = async () => {
    if (working) return
    working = true
    try {
      await tick(db)
    } catch {
      console.error('验真同步队列暂不可用')
    } finally {
      working = false
    }
  }
  void run()
  return setInterval(run, 15000).unref()
}
export async function feedCommand(db: Pool, s: string, a: Actor, verb: string, input: unknown) {
  ensure(s === 'haohu' && a.role === 'owner' && !a.post, '仅建模管理员可管理连接', 403)
  if (verb === 'preview' || verb === 'create') {
    const { node, config, access } = newFeed.parse(input)
    const out = await pull(db, node, config, access)
    if (verb === 'preview')
      return {
        count: out.records.length,
        digest: hash(out),
        headers: out.headers,
        rows: out.records.slice(0, 3).map((t) => ({
          entry: t.entry,
          scenario: '…' + t.scenario.slice(-5),
          status: t.status,
          sha: t.sha256.slice(0, 10),
        })),
      }
    const id = randomUUID(),
      sealed = await seal(id, access)
    return db.begin(async (tx) => {
      await tx`insert into proof_feeds(space,id,node,title,author,config,sealed) values(${s},${id},${node},${config.title},${a.id},${tx.json(config)},${sealed})`
      const result = await saveBatch(tx, s, id, a.id, config, out)
      await audit(tx, s, a.id, '新建验真连接', node, { feed: id, kind: config.kind, demo: config.demo })
      return result
    })
  }
  const { node, id } = existing.parse(input)
  if (verb === 'sync') return sync(db, s, node, id, a.id)
  ensure(verb === 'pause' || verb === 'resume', '不支持的连接操作', 404)
  const enabled = verb === 'resume'
  await db.begin(async (tx) => {
    const [updated] =
      await tx`update proof_feeds set enabled=${enabled},claim=null,lease_until=null,next_at=null,
  fault=${enabled ? '待重新同步' : '管理员暂停'} where space=${s} and id=${id} and node=${node} and enabled<>${enabled} returning id`
    ensure(updated, '连接状态已变化，请刷新')
    await record(tx, s, id, a.id, verb, enabled ? '已恢复，等待重新同步' : '已暂停同步与核验')
    await audit(tx, s, a.id, enabled ? '恢复验真连接' : '暂停验真连接', node, { feed: id })
  })
  return enabled ? sync(db, s, node, id, a.id) : { id }
}

import { managed } from '../integrations/jeecg/identity.ts'
import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { available, type Connection } from '../integrations/zhimai/client.ts'
import { readDirectory, roleCode } from '../integrations/zhimai/directory.ts'
import {
  demoDirectory,
  initialOrganization,
  routeProblems,
  type Directory,
  type Organization,
} from '../examples/organization.ts'
import { lock } from './catalog.ts'
import { writeIn, audit, type DB, type Pool } from './db.ts'
import { ensure, type Actor, Problem } from './shared.ts'
import { authority } from './org-access.ts'

const label = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\p{C}]+$/u)
const parent = z.union([z.uuid(), z.literal('')])
const config = z.strictObject({
  units: z.array(z.strictObject({ id: z.uuid(), name: label, parent })).max(200),
  posts: z
    .array(
      z.strictObject({
        key: roleCode,
        unit: parent,
        title: z
          .string()
          .trim()
          .min(1)
          .max(256)
          .regex(/^[^\p{C}]+$/u),
        enabled: z.boolean(),
        duties: z.array(z.enum(['review', 'handle', 'escalate', 'transfer'])).max(4),
      }),
    )
    .max(500),
  people: z
    .array(z.strictObject({ key: z.string().min(1).max(40), unit: parent, denied: z.array(roleCode).max(500) }))
    .max(5000),
  routes: z
    .array(
      z.strictObject({
        node: roleCode,
        entry: z.enum(['all', 'native', 'agent']),
        reviewer: roleCode,
        handler: roleCode,
        escalation: roleCode,
      }),
    )
    .max(100),
})
const revision = z.number().int().nonnegative()
const proposal = z.strictObject({
  config,
  previous: revision,
  revision,
  reason: z
    .string()
    .trim()
    .min(3)
    .max(180)
    .regex(/^[^\p{C}]+$/u),
})
const distinct = (list: string[]) => list.length === new Set(list).size
export function validateOrganization(d: Directory, cfg: Organization) {
  const units = new Map(cfg.units.map((t) => [t.id, t]))
  ensure(
    units.size === cfg.units.length && distinct(cfg.units.map((u) => u.parent + '/' + u.name)),
    '部门标识或同级名称重复',
    400,
  )
  for (const u of cfg.units) {
    let p = u.parent
    const seen = new Set([u.id])
    while (p) {
      const parent = units.get(p)
      ensure(parent && !seen.has(p), '上级部门不存在或形成循环', 400)
      seen.add(p)
      p = parent.parent
    }
  }
  ensure(
    [...cfg.posts, ...cfg.people].every((x) => !x.unit || units.has(x.unit)),
    '有岗位或用户仍引用已移除的部门',
    400,
  )
  const matches = (a: { key: string }[], b: { key: string }[]) =>
    distinct(a.map((x) => x.key)) && a.length === b.length && a.every((t) => b.some((p) => p.key === t.key))
  ensure(
    matches(cfg.posts, d.positions) && matches(cfg.people, d.members),
    '人员或岗位与同步目录不符，请刷新',
    400,
  )
  ensure(distinct(cfg.posts.map((t) => t.title)), '岗位名称重复，请使用不同名称', 400)
  for (const p of cfg.posts) {
    ensure(
      distinct(p.duties) &&
        (!(p.duties.includes('escalate') || p.duties.includes('transfer')) || p.duties.includes('handle')),
      '承接升级或转派需要工单处理权限',
      400,
    )
  }
  for (const u of cfg.people) {
    const user = d.members.find((m) => m.key === u.key)!
    ensure(
      distinct(u.denied) && u.denied.every((k) => user.roles.includes(k)),
      '用户设置超出智脉授予的岗位',
      400,
    )
  }
  ensure(distinct(cfg.routes.map((t) => t.node + '/' + t.entry)), '同一节点和入口只能配置一次', 400)
  for (const r of cfg.routes) {
    const issues = routeProblems(d, cfg, r)
    ensure(!issues.length, r.node + ' · ' + issues.join('，'), 400)
  }
}

async function log(tx: DB, s: string, actor: string, success: boolean, note: string) {
  await tx`insert into org_sync_log(space,actor,success,note)values(${s},${actor},${success},${note})`
}
const companyKey = (c: Connection | null) => c?.companyId ?? 'demo'
async function fetchSource(c: Connection | null) {
  if (!c) return demoDirectory()
  ensure(await available(c), '智脉组织或工作流实例不匹配', 403)
  return readDirectory(c)
}
export async function syncDirectory(
  db: Pool,
  s: string,
  actor: string,
  c: Connection | null,
  scheduled = false,
) {
  ensure(!managed, '请到 JeecgBoot 管理组织和成员', 403)
  const company = companyKey(c)
  const [prior] = await db`select revision,company,synced_at from org_directory where space=${s}`
  ensure(
    !prior || prior.company === company || (prior.company === 'demo' && !!c && !scheduled),
    '本地组织与当前连接不匹配，禁止跨组织覆盖',
    403,
  )
  let data: Directory
  try {
    data = await fetchSource(c)
  } catch {
    const note = '智脉组织读取失败，已保留上次目录。请检查成员读取权限与服务连接。'
    await db.begin(async (tx) => {
      await lock(tx, s)
      await tx`update org_directory set last_error=${note},next_at=case when minutes>0 then now()+make_interval(mins=>minutes) end where space=${s} and company=${company} and revision=${prior?.revision ?? 0}`
      await log(tx, s, actor, false, note)
    })
    throw new Problem(503, note)
  }
  return db.begin(async (tx) => {
    await lock(tx, s)
    const [old] = await tx`select * from org_directory where space=${s} for update`
    ensure(
      (old?.revision ?? 0) === (prior?.revision ?? 0) && old?.company === prior?.company,
      '其他人已同步，请刷新',
    )
    const changed = !isDeepStrictEqual(old?.snapshot, data)
    const next = (old?.revision ?? 0) + Number(changed)
    const mins = c && old?.company === company ? old.minutes : 0
    await tx`insert into org_directory(space,company,source,revision,snapshot,minutes,next_at)
 values(${s},${company},${data.source},${next},${tx.json(data)},${mins},case when ${mins}>0 then now()+make_interval(mins=>${mins}) end)
 on conflict(space) do update set company=excluded.company,source=excluded.source,snapshot=excluded.snapshot,revision=excluded.revision,synced_at=clock_timestamp(),last_error=null,minutes=excluded.minutes,next_at=excluded.next_at`
    const summary =
      (changed ? '目录更新至 V' + next : '目录无变化') +
      ' · ' +
      data.tree.length +
      ' 个节点 · ' +
      data.members.length +
      ' 位用户 · ' +
      data.positions.length +
      ' 个岗位'
    await log(tx, s, actor, true, summary)
    if (changed) await audit(tx, s, actor, '同步组织目录', s, { source: data.source, revision: next })
    return { revision: next, changed }
  })
}

export async function organization(
  db: Pool,
  s: string,
  a: Actor,
  c: Connection | null,
  verb: string,
  input: unknown,
  transaction?: DB,
) {
  ensure(!managed, '请到 JeecgBoot 管理组织和成员', 403)
  ensure(!transaction || verb === 'publish', '事务仅支持发布组织方案')
  ensure(a.role === 'owner' && !a.post, '仅建模管理员可管理组织与权限', 403)
  ensure(!c || s === pilotSpace, '组织与工作区不匹配', 403)
  const company = companyKey(c)
  if (verb === 'sync') {
    z.strictObject({}).parse(input)
    return syncDirectory(db, s, a.id, c)
  }
  if (verb === 'overview')
    return db.begin('isolation level repeatable read read only', async (tx) => {
      const [row] =
        await tx`select revision,synced_at,minutes,next_at,snapshot,last_error from org_directory where space=${s} and company=${company}`
      const history =
        await tx`select success,note,actor,created_at from org_sync_log where space=${s} order by id desc limit 12`
      const versions =
        await tx`select version,directory_rev,reason,author,created_at from org_versions where space=${s} and company=${company} order by version desc limit 12`
      const active = await authority(tx, s)
      const stats =
        await tx`select node, count(*)::int as policies from (select distinct on(p.scope,p.entry,f.node) f.node,p.config
 from notice_policies p join proof_feeds f on f.space=p.space and (p.scope=f.id::text or p.scope='*')
 where p.space=${s} order by p.scope,p.entry,f.node,p.version desc) t where (config->>'enabled')::boolean group by node`
      return {
        connected: !!c,
        history,
        versions,
        stats,
        version: versions[0]?.version ?? 0,
        directory: row ?? null,
        config: row ? initialOrganization(row.snapshot, active?.config ?? undefined) : null,
      }
    })
  if (verb === 'schedule') {
    const { minutes } = z
      .strictObject({
        minutes: z.union([z.literal(0), z.literal(15), z.literal(60), z.literal(360), z.literal(1440)]),
      })
      .parse(input)
    ensure(c, '独立演练无需定时同步', 400)
    return db.begin(async (tx) => {
      await lock(tx, s)
      const [ok] =
        await tx`update org_directory set minutes=${minutes},next_at=case when ${minutes}::int>0 then now()+make_interval(mins=>${minutes}) end where space=${s} and company=${company} returning revision`
      ensure(ok, '请先同步组织')
      await audit(tx, s, a.id, '调整组织同步周期', s, { minutes })
      return { minutes }
    })
  }
  ensure(verb === 'publish', '未找到组织操作', 404)
  const x = proposal.parse(input)
  const fresh = await fetchSource(c).catch(() => {
    throw new Problem(503, '暂时无法核实智脉授权，未发布')
  })
  return writeIn(db, transaction, async (tx) => {
    await lock(tx, s)
    const current = await authority(tx, s)
    const [directory] =
      await tx`select revision,snapshot from org_directory where space=${s} and company=${company} for update`
    ensure(
      directory && current?.version === x.previous && directory.revision === x.revision,
      '目录或方案已更新，请重新载入',
    )
    ensure(isDeepStrictEqual(fresh, directory.snapshot), '智脉组织授权已变化，请先重新同步')
    validateOrganization(fresh, x.config)
    const [v] = await tx`insert into org_versions(space,company,version,directory_rev,config,author,reason)
 values(${s},${company},(select coalesce(max(version),0)+1 from org_versions where space=${s}),${x.revision},${tx.json(x.config)},${a.id},${x.reason}) returning version`
    await audit(tx, s, a.id, '发布组织与职责', s, {
      version: v.version,
      revision: x.revision,
      routes: x.config.routes.length,
    })
    return { version: v.version }
  })
}

export function scheduleDirectory(db: Pool, c: Connection | null) {
  let busy = false
  const timer = setInterval(async () => {
    if (!c || busy) return
    busy = true
    try {
      const [due] =
        await db`update org_directory set next_at=now()+interval '2 minutes' where space=${pilotSpace} and company=${c.companyId} and minutes>0 and next_at<=now() returning space`
      if (due) await syncDirectory(db, due.space, '定时同步', c, true)
    } catch {
      console.warn('组织目录自动同步未完成')
    } finally {
      busy = false
    }
  }, 15000)
  timer.unref()
  return timer
}

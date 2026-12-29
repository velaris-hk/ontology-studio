import type { Pool } from '../../src/db.ts'
import { ensure } from '../../src/shared.ts'
import { firstPolicy } from '../../examples/access.ts'
import type { Identity } from './identity.ts'

export const home = 'studio'

// Check ownership before scheduling any worker or running data migrations.
export async function assertInstallation(db: Pool, issuer: string) {
  const [state] = await db`select to_regclass('spaces') is not null as spaces,
    to_regclass('access_versions') is not null as policies,
    to_regclass('studio_migrations') is not null as migrations`
  if (!state.spaces && !state.policies && !state.migrations) {
    const [other] = await db`select 1 from information_schema.tables
      where table_schema=current_schema() and table_type='BASE TABLE' limit 1`
    ensure(!other, '首次部署请使用独立的空数据库', 403)
    return
  }
  ensure(state.spaces && state.policies && state.migrations, '工作区数据库结构不完整', 403)
  const [foreign] = await db`select 1 from spaces s
    where (select issuer from access_versions v where v.space=s.id order by v.version desc limit 1)
    is distinct from ${issuer} limit 1`
  ensure(!foreign, '数据库包含其他身份源的工作区', 403)
}

// Only an active, tenant-specific Jeecg studio administrator can initialize an empty installation.
export async function prepareWorkspace(db: Pool, i: Identity) {
  await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(13014051)`
    const [space] = await tx`select id from spaces where id=${home}`
    if (space) {
      const [entry] =
        await tx`select issuer from access_versions where space=${home} order by version desc limit 1`
      ensure(entry?.issuer === i.issuer, '工作区已绑定其他身份源，请使用独立数据库', 403)
      return
    }
    ensure(i.user.level === 'admin' && !i.user.local, '请先由本体管理员初始化工作区', 403)
    const [other] = await tx`select id from spaces limit 1`
    ensure(!other, '请使用独立的空数据库', 403)
    const policy = firstPolicy(i.directory, i.user, false)
    await tx`insert into spaces(id,title) values(${home},${i.directory.name})`
    await tx`insert into access_versions(space,version,issuer,policy,author,reason)
      values(${home},1,${i.issuer},${tx.json(policy)},${i.user.key},'JeecgBoot 组织首次接入')`
  })
}

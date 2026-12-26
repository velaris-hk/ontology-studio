import { pilotSpace, preparePilot } from '../integrations/zhimai/pilot.ts'
import { firstPolicy } from '../examples/access.ts'
import { principal } from './access.ts'
import { ensure } from './shared.ts'
import type { Pool } from './db.ts'

export async function startSpace(db: Pool, connected: boolean) {
  const mode = process.env.STUDIO_STARTER ?? (connected ? 'pilot' : 'empty')
  ensure(mode === 'pilot' || (mode === 'empty' && !connected), '请核对工作区启动模式和智脉绑定')
  if (mode === 'pilot') {
    await preparePilot(db, connected)
    return pilotSpace
  }
  const i = await principal(null)
  const p = firstPolicy(i.directory, i.user, false)
  p.mappings[0].profiles.push('reviewer')
  await db.begin(async (tx) => {
    const [created] =
      await tx`insert into spaces(id,title) values('studio','我的工作区') on conflict do nothing returning id`
    if (created)
      await tx`insert into access_versions(space,version,issuer,policy,author,reason) values('studio',1,${i.issuer},${tx.json(p)},'studio','空白工作区')`
  })
  return 'studio'
}

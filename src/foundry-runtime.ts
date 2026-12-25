import { ensure } from './shared.ts'
import type { DB } from './db.ts'
import { fingerprint, inventory, openTarget } from './foundry-targets.ts'
import { head, load } from '../integrations/engines/workbench.ts'
import { read } from '../integrations/engines/lifecycle.ts'

// A new case consumes one approved graph. Resumptions keep the original case's pin.
export async function runtimeGraph(
  db: DB,
  space: string,
  issuer: string,
  entry: 'native' | 'agent' | 'board',
  open = openTarget,
) {
  const [row] = await db`select b.issuer,b.target,b.fingerprint,b.revision,b.release_id,r.load,r.version
    from foundry_bindings b join foundry_releases r on r.space=b.space and r.id=b.release_id and r.binding=b.revision
    where b.space=${space}`
  if (!row) return null
  const t = (await inventory(space, issuer)).find((v) => v.key === row.target)
  ensure(row.issuer === issuer && t && fingerprint(t) === row.fingerprint, '图谱绑定已变化，请联系管理员', 403)
  const h = await open(t)
  const current = await load(h, row.load, row.version)
  ensure(
    current.current && current.status === 'ready' && !current.unread && (await head(h)).load === row.load,
    '已发布图谱与当前装载不一致',
  )
  const [violations] = await read(h, row.load, [{ violations: { limit: 1 } }], undefined, entry === 'agent')
  ensure(Array.isArray(violations.records) && !violations.records.length, '已发布图谱存在规则冲突')
  return row.release_id as string
}

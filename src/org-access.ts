import { hostRequest } from '../integrations/zhimai/session.ts'
import type { DB } from './db.ts'
import type { Plan } from '../examples/recovery.ts'
import { eligible, routeFor, type Organization, type Directory, type Duty } from '../examples/organization.ts'
import { ensure } from './shared.ts'

export type Authority = { directory: Directory; config: Organization | null; version: number; company: string }
export async function authority(tx: DB, s: string): Promise<Authority | undefined> {
  const [row] = await tx`select d.snapshot as directory,d.company,o.version,o.config from org_directory d
 left join lateral (select version,config from org_versions where space=d.space and company=d.company order by version desc limit 1)o on true
 where d.space=${s}`
  if (row)
    return { directory: row.directory, company: row.company, version: row.version ?? 0, config: row.config }
}
export async function versionAt(tx: DB, s: string, version: number | null | undefined, company?: string) {
  if (!version) return
  const [row] = await tx`select config,company from org_versions where space=${s} and version=${version}`
  ensure(row && (!company || row.company === company), '原组织方案不可用，需核对组织与版本')
  return row.config as Organization
}

export function locallyAllowed(auth: Authority | undefined, role: string, duty: Duty, entry: string) {
  if (!auth?.config) return true
  if (entry === 'local' && auth.directory.source !== 'demo') return true
  if (entry !== 'local' && auth.directory.source === 'demo') return false
  const subject = hostRequest.getStore()?.subject
  const person = auth.directory.members.find((t) => t.key === subject)
  if (subject && !person && (entry !== 'agent' || duty === 'review')) return false
  return eligible(auth.directory, auth.config, role, duty, entry === 'agent' ? 'agent' : 'native', person)
}
export async function requireDuty(
  tx: DB,
  s: string,
  role: string,
  duty: Duty,
  entry: string,
  company?: string,
) {
  const current = await authority(tx, s)
  ensure(!current || !company || current.company === company, '工作区组织已改变，请重新同步', 403)
  ensure(locallyAllowed(current, role, duty, entry), '岗位权限已停用或职责不匹配，请联系组织管理员', 403)
}

export function applyReviewer<T extends Plan | undefined | null>(
  plan: T,
  cfg: Organization | undefined,
  node: string,
  entry: string,
): T {
  const rule = routeFor(cfg, node, entry)
  return rule && plan ? { ...plan, reviewer: rule.reviewer } : plan
}
export async function originalPlan(
  tx: DB,
  s: string,
  r: { org_version?: number; company?: string; entry?: string },
  node: string,
  plan: Plan | null | undefined,
) {
  return applyReviewer(plan, await versionAt(tx, s, r.org_version, r.company), node, r.entry ?? '')
}

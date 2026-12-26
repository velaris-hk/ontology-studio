import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { validateFlow } from './routing.ts'
import { activeRule } from './rulebook.ts'
import { lock } from './catalog.ts'
import { ensure, type Actor, text } from './shared.ts'
import { audit, type Pool } from './db.ts'
import { uuid } from './catalog.ts'
import { available, call, request, type Connection } from '../integrations/zhimai/client.ts'
import { allow } from '../integrations/zhimai/runtime.ts'
const marker = (token: string) => 'OT' + token.replaceAll('-', '')
export async function prepare(db: Pool, c: Connection | null, s: string, a: Actor, scenario: unknown) {
  ensure(c && a.role === 'owner' && s === pilotSpace && (await available(c)), '只允许在隔离组织准备联调', 403)
  await allow(c, 'native', 'logistics')
  const code = text.parse(scenario)
  return await db.begin(async (tx) => {
    validateFlow((await activeRule(tx, s, (await lock(tx, s)).model_rev)).program, c)
    const [sample] = await tx`select 1 from scenarios where space=${s} and code=${code}`
    ensure(sample, '没有此演练单', 404)
    const [ticket] = await tx`insert into native_tickets(space,scenario,actor,company,version)
      values(${s},${code},${a.id},${c.companyId},${c.version}) returning token,valid_until`
    await audit(tx, s, a.id, '准备智脉原生接入', code)
    return {
      token: ticket.token,
      line: marker(ticket.token) + '=' + code,
      until: ticket.valid_until,
      url: c.origin + '/' + c.prefix + '/business-flows',
    }
  })
}
export async function findNative(
  db: Pool,
  c: Connection,
  s: string,
  a: Actor,
  scenario: string,
  token: unknown,
) {
  const [t] =
    await db`select * from native_tickets where space=${s} and scenario=${scenario} and actor=${a.id} and company=${c.companyId}
    and version=${c.version} and valid_until>now() and run_id is null and token=${uuid.parse(token)}`
  ensure(t, '关联码不匹配、已使用或已过期', 403)
  const key = marker(t.token)
  const flows = await request(c, 'plugins/zhimai.plugin-org/data/flows', { scene: 'return', limit: 100 })
  const matched = flows.data.cases.filter((item: { materialKeys: string[] }) =>
    item.materialKeys?.includes(key),
  )
  ensure(
    matched.length === 1,
    matched.length ? '发现重复关联码，停止接管' : '还未找到新案卷，请先在智脉确认发起，再回来读取',
  )
  const v = await call(c, 'detail', { caseId: matched[0].id })
  ensure(
    v.currentStep?.code === 'N10' &&
      v.case.state === 'need' &&
      v.case.materialKeys?.length === 1 &&
      v.case.materialKeys[0] === key &&
      !v.case.delivery &&
      !v.case.manualTransfer &&
      v.case.linkedIssueId &&
      Date.parse(v.case.createdAt ?? '') >= t.created_at.getTime() - 1000,
    '仅允许接入未办理、只含关联码的原生案卷',
  )
  return v
}

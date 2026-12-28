import { z } from 'zod'
import type { Health, Operations, Check } from '../examples/semantic-operations.ts'
import type { Sample } from '../examples/learning.ts'
import type { Identity } from './knowledge-signals.ts'
import { audit, type DB } from './db.ts'
import { signals } from './semantic-signals.ts'
import { empty, score } from './term-impact.ts'
import { permissions } from './term-learning.ts'
import { currentGrant } from './job-grants.ts'
import type { Access } from './access.ts'
import { ensure } from './shared.ts'
import { fingerprint } from './implementation.ts'

export const patrolAction = z.strictObject({
  action: z.literal('semanticPatrol'),
  cursor: z.string().regex(/^[a-f0-9]{64}$/),
  request: z.uuid(),
  revision: z.int().nonnegative(),
  step: z.enum(['enable', 'pause', 'inspect']),
  hours: z.union([z.literal(1), z.literal(6), z.literal(24)]),
  personal: z.boolean(),
})
export async function configurePatrol(tx: DB, w: Identity, u: Access, x: z.infer<typeof patrolAction>) {
  ensure(
    permissions(u.view.current).editor && permissions(u.view.current).canLearn,
    '当前身份未获此操作权限',
    403,
  )
  const { space, issuer, member, policy } = w
  const scope = tx`space=${space} and issuer=${issuer} and policy=${policy}`
  const [row] =
    await tx`select *,lease_until>clock_timestamp() as busy from semantic_patrols where ${scope} for update`
  const hash = fingerprint({ ...x, cursor: undefined, member })
  if (row?.last_request === x.request) {
    ensure(row.request_hash === hash, '请求内容已变化，请重新核对')
    return
  }
  ensure((row?.revision ?? 0) === x.revision, '巡检配置已变化，请刷新')
  if (x.step === 'enable') {
    ensure(row?.stage !== 'active', '巡检配置已变化，请刷新')
    const [goal] = await tx`select submitted,spec from semantic_goals where ${scope} and stage='active'`
    if (goal)
      ensure(
        goal.submitted === member && goal.spec.hours === x.hours && goal.spec.personal === x.personal,
        '请由目标发起人按已审核的频率和分享范围恢复巡检。',
        403,
      )
    const grant = await currentGrant(tx, space, u)
    await tx`insert into semantic_patrols(space,issuer,policy,member,author,submitted,grant_id,hours,personal,stage,revision,last_request,request_hash)
   values(${space},${issuer},${policy},${u.identity.user.key},${u.actor.id},${member},${grant},${x.hours},${x.personal},'active',1,${x.request},${hash})
   on conflict(space,issuer,policy) do update set member=excluded.member,author=excluded.author,submitted=excluded.submitted,
    grant_id=excluded.grant_id,hours=excluded.hours,personal=excluded.personal,stage='active',revision=semantic_patrols.revision+1,
    due=now(),lease=null,lease_until=null,failures=0,last_request=excluded.last_request,request_hash=excluded.request_hash`
  } else {
    ensure(row?.stage === 'active', '巡检配置已变化，请刷新')
    if (x.step === 'inspect') {
      ensure(row.submitted === member && !row.busy, '请由巡检发起人操作，或等待本轮巡检结束')
      ensure((await currentGrant(tx, space, u)) === row.grant_id, '后台授权已变化', 403)
    }
    await tx`update semantic_patrols set revision=revision+1,stage=${x.step === 'pause' ? 'paused' : 'active'},
    due=now(),lease=null,lease_until=null,last_request=${x.request},request_hash=${hash} where ${scope}`
  }
  await audit(tx, space, u.actor.id, '语义巡检配置', x.request, { step: x.step, policy })
}

export async function health(tx: DB, w: Identity, window?: { start: Date; end: Date }): Promise<Health> {
  const rows = await tx<
    (Omit<Sample, 'question' | 'id'> & { language: 'zh' | 'en' | 'other' | null })[]
  >`select language,predicted,ambiguous,recalled,expected,relevant,searched,followup
 from term_observations where space=${w.space} and issuer=${w.issuer} and policy=${w.policy} and topic_hash is not null
 ${window ? tx`and observed_at>=${window.start} and observed_at<${window.end}` : tx``}
 and observed_at>=now()-interval '30 days' order by observed_at desc,id limit 1000`
  const data: Health = {
    total: empty(),
    zh: empty(),
    en: empty(),
    other: empty(),
    signals: { unknown: 0, repeat: 0, wrong: 0, miss: 0 },
  }
  for (const row of rows) {
    score(data.total, row)
    score(data[row.language ?? 'other'], row)
    for (const flag of signals(row)) data.signals[flag]++
  }
  return data
}
export async function operations(tx: DB, w: Identity): Promise<Operations> {
  const scope = tx`space=${w.space} and issuer=${w.issuer} and policy=${w.policy}`
  const [r] = await tx`select *,lease_until>clock_timestamp() as working from semantic_patrols where ${scope}`
  const checks = await tx<
    { checked_at: Date; snapshot: Omit<Check, 'at'> }[]
  >`select checked_at,snapshot from semantic_checks where ${scope} order by checked_at desc limit 12`
  return {
    quality: await health(tx, w),
    checks: checks.map((x) => ({ ...x.snapshot, at: x.checked_at.toISOString() })),
    patrol: r
      ? {
          stage: r.stage,
          revision: r.revision,
          hours: r.hours,
          personal: r.personal,
          mine: r.submitted === w.member,
          working: !!r.working,
          failures: r.failures,
          due: r.stage === 'active' ? r.due.toISOString() : undefined,
        }
      : { stage: 'off', hours: 6, revision: 0, personal: false, mine: false },
  }
}

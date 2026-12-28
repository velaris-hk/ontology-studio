import { businessRisk } from '../examples/semantic-operations.ts'
import { randomUUID } from 'node:crypto'
import type { Connection } from '../integrations/zhimai/client.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import { normalize, resolveTerms } from '../examples/semantics.ts'
import type { Idea, Tuning } from '../examples/semantic-trial.ts'
import { jobAccess, type Access } from './access.ts'
import { currentGrant, type Owner } from './job-grants.ts'
import { lock } from './catalog.ts'
import { audit, type DB, type Pool } from './db.ts'
import { verifyAccess } from './foundry-workbench.ts'
import { ensure, Problem } from './shared.ts'
import { scopedData } from './workspace-data.ts'
import { knowledge } from './knowledge.ts'
import { fingerprint } from './implementation.ts'
import { startTrace } from './runtime-metrics.ts'
import type { Recall } from './workspace-query.ts'
import { permissions } from './term-learning.ts'
import { terminology } from './semantics.ts'
import { catalogStamp } from './term-impact.ts'
import { semanticMember } from './semantic-outcomes.ts'
import { recommend } from './semantic-advice.ts'
import { tune } from './semantic-tuning.ts'

type Job = Owner & {
  space: string
  policy: number
  submitted: string
  personal: boolean
  revision: number
  hours: number
}
type Authorize = (r: Job) => Promise<Access>
type Pass = { stamp: string; hints?: Map<string, string>; attempted: boolean }
function available(view: Tuning) {
  const inUse = new Set(
    view.trials
      .filter((t) => ['pending', 'running', 'promoted'].includes(t.state))
      .flatMap((t) => t.plan.phrases.map(normalize)),
  )
  return view.ideas.filter((i) => !i.conflict && !inUse.has(normalize(i.phrase)))
}
function proposals(ideas: Idea[], hints: Pass['hints']) {
  const groups = new Map<string, Idea[]>()
  for (const idea of ideas) {
    const target = idea.target ?? hints?.get(idea.key)
    if (!target) continue
    // A statistical or model suggestion needs repeated evidence. Explicit corrections are actionable immediately.
    if (!['knowledge', 'label'].includes(idea.why) && idea.count < 2) continue
    groups.set(target, [...(groups.get(target) ?? []), idea])
  }
  return [...groups].sort(
    (a, b) => b[1].reduce((v, i) => v + i.count, 0) - a[1].reduce((v, i) => v + i.count, 0),
  )
}

// Do not hold a transaction across model inference. Claim a lease, resolve the
// delegation twice and reject answers based on a different authorized catalog.
export async function inspectSemantics(
  db: Pool,
  authorize: Authorize,
  only?: string,
  rank: typeof recommend = recommend,
) {
  const lease = randomUUID()
  const [job] = await db<
    Job[]
  >`update semantic_patrols set lease=${lease},lease_until=clock_timestamp()+interval '6 minutes'
 where (space,issuer,policy)=(select space,issuer,policy from semantic_patrols where stage='active' and due<=clock_timestamp()
 and (lease is null or lease_until<=clock_timestamp()) ${only ? db`and space=${only}` : db``}
 order by due,space limit 1 for update skip locked) returning *`
  if (!job) return false
  const { space, issuer, policy, submitted: member, author, revision } = job
  const w = { space, issuer, policy, member, profile: 'owner' }
  const fence = (tx: DB) =>
    tx`space=${space} and issuer=${issuer} and policy=${policy} and revision=${revision} and lease=${lease} and stage='active'`
  async function visit(pass?: Pass) {
    const u = await authorize(job)
    return db.begin(async (tx) => {
      await lock(tx, space)
      const [live] =
        await tx`select 1 from semantic_patrols where ${fence(tx)} and lease_until>clock_timestamp() for update`
      if (!live) return
      await verifyAccess(tx, space, u)
      const p = u.view.current
      ensure(
        u.identity.issuer === issuer &&
          u.view.version === policy &&
          u.identity.user.key === job.member &&
          u.actor.id === author &&
          semanticMember(u) === member &&
          u.identity.user.status === 'active' &&
          u.spaces.some((s) => s.id === space) &&
          u.session.selected.get(space) === 'owner' &&
          permissions(p).editor &&
          permissions(p).canLearn,
        '后台授权已变化',
        403,
      )
      ensure((await currentGrant(tx, space, u)) === job.grant_id, '后台授权已变化', 403)
      const v = await scopedData(tx, space, p, true)
      const memory = await knowledge(tx, w, p, v, author, '')
      const [row] = job.personal
        ? await tx<
            { turns: Recall[] }[]
          >`select turns from workspace_recall where space=${space} and issuer=${issuer}
      and member=${member} and profile='owner' and policy=${policy}`
        : []
      const turns = (row?.turns ?? [])
        .slice(-8)
        .filter((t) => ['records', 'memory', 'knowledge'].includes(t.intent.type))
      const cursor = '0'.repeat(64)
      const { assets, learning } = await terminology(
        tx,
        w,
        p,
        v,
        author,
        memory,
        { action: 'learning', cursor },
        turns,
      )
      const args = [tx, w, p, author, assets, v, memory, turns, learning!] as const
      const view = await tune(...args)
      const ideas = available(view)
      const stamp = fingerprint([catalogStamp(assets), ideas, view.trials.map((t) => [t.id, t.revision])])
      if (!pass) return { stamp, ideas, assets }
      if (stamp !== pass.stamp) {
        await tx`update semantic_patrols set lease=null,lease_until=null,due=now()+interval '15 seconds' where ${fence(tx)}`
        return
      }
      let proposed = 0
      const slots = 3 - view.trials.filter((t) => t.state === 'pending').length
      for (const [target, all] of proposals(ideas, pass.hints)) {
        if (proposed >= slots) break
        const group = all
          .filter((i) => i.why === 'label' || !resolveTerms(assets, i.phrase).ids.some((id) => id !== target))
          .slice(0, 4)
        if (!group.length) continue
        const keys = group.map((i) => i.key).sort()
        const key = fingerprint([target, keys])
        const [prior] =
          await tx`select 1 from semantic_trials where space=${space} and issuer=${issuer} and policy=${policy} and patrol_key=${key}`
        if (prior) continue
        const automatic = {
          key,
          origin: group.some((i) => !i.target) ? ('model' as const) : ('signals' as const),
        }
        const fields = { cursor, keys, target, percent: 50 as const, minimum: 5 as const }
        let preview
        try {
          preview = (await tune(...args, { ...fields, action: 'previewOptimization' }, automatic)).preview
            ?.replay
        } catch (e) {
          if (e instanceof Problem) continue
          throw e
        }
        if (
          !preview?.changed ||
          preview.regressions ||
          preview.after.correct < preview.before.correct ||
          preview.after.retrieved < preview.before.retrieved
        )
          continue
        await tune(
          ...args,
          { action: 'submitOptimization', id: randomUUID(), ...fields, impact: preview.digest },
          automatic,
        )
        proposed++
      }
      const active = view.trials.filter((t) => ['promoted', 'running'].includes(t.state))
      const outcomes = view.trials.flatMap((t) => t.effects)
      const records = outcomes.filter((x) => !x.synthetic)
      const snapshot = {
        quality: view.operations!.quality,
        proposed,
        risks: active.filter((t) => t.stale || t.results.losses || t.monitor?.losses || businessRisk(t.effects))
          .length,
        linked: outcomes.reduce((n, x) => n + x.total, 0),
        records: records.reduce((n, x) => n + x.total, 0),
        published: records.reduce((n, x) => n + x.closed, 0),
        closed: outcomes.reduce((n, x) => n + x.closed, 0),
        model: pass.attempted
          ? pass.hints?.size
            ? 'used'
            : pass.hints
              ? 'unresolved'
              : 'unavailable'
          : undefined,
      }
      const [done] =
        await tx`update semantic_patrols set due=clock_timestamp()+make_interval(hours=>hours),lease=null,lease_until=null,failures=0
       where ${fence(tx)} and lease_until>clock_timestamp() returning revision`
      ensure(done, '巡检配置已变化，请刷新')
      await tx`insert into semantic_checks(space,issuer,policy,id,snapshot) values(${space},${issuer},${policy},${lease},${tx.json(snapshot)})`
      await tx`delete from semantic_checks where space=${space} and issuer=${issuer} and checked_at<now()-interval '30 days'`
      await audit(tx, space, author, '语义运营巡检', lease, { proposed, policy, risks: snapshot.risks })
    })
  }
  try {
    const first = await visit()
    if (first) {
      const pending = first.ideas.filter((i) => !i.target && i.count >= 2)
      const hints = pending.length
        ? await startTrace(db, space, issuer, 'inspection', 'semantic', () => rank(first.assets, pending))
        : undefined
      await visit({ stamp: first.stamp, hints, attempted: pending.length > 0 })
    }
  } catch (e) {
    const blocked = e instanceof Problem && [403, 409].includes(e.status)
    await db`update semantic_patrols set stage=case when ${blocked} or failures>=2 then 'blocked' else 'active' end,
      lease=null,lease_until=null,failures=failures+1,due=now()+(failures+1)*interval '1 minute' where ${fence(db)}`
  }
  return true
}
export function startSemanticPatrol(db: Pool, c: Connection | null) {
  let closed = false,
    timer: NodeJS.Timeout
  async function tick() {
    const more = await hostRequest
      .run({}, () => inspectSemantics(db, (r) => jobAccess(db, c, r.space, r)))
      .catch(() => false)
    if (!closed) timer = setTimeout(tick, more ? 150 : 4000)
  }
  void tick()
  return () => {
    closed = true
    clearTimeout(timer)
  }
}

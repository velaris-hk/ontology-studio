import { startTrace } from './runtime-metrics.ts'
import { randomUUID } from 'node:crypto'
import { hostRequest } from '../integrations/zhimai/session.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { toolsFor } from '../examples/workspace.ts'
import type { Reading } from '../examples/objectives.ts'
import { modelReady } from './model-gateway.ts'
import { jobAccess, type Access } from './access.ts'
import { lock } from './catalog.ts'
import { verifyAccess } from './foundry-workbench.ts'
import { currentGrant } from './job-grants.ts'
import { audit, type Pool } from './db.ts'
import { ensure, Problem } from './shared.ts'
import { knowledge } from './knowledge.ts'
import { scopedData } from './workspace-data.ts'
import { at, child, type RecordGoal } from './objectives.ts'
import { readMetric, readingStamp } from './objective-sources.ts'
import { opportunities, planObjectives, keyFor } from './objective-planner.ts'
import { day, evaluate, recap } from './objective-measures.ts'
import { recordPlans } from './experiment-planner.ts'

type Resolver = (r: RecordGoal) => Promise<Access>
type Plans = Awaited<ReturnType<typeof planObjectives>>
export async function patrol(db: Pool, resolve: Resolver, send: typeof fetch = fetch, only?: string) {
  const lease = randomUUID()
  const [r] = await db<
    RecordGoal[]
  >`update objectives set lease=${lease},lease_until=clock_timestamp()+interval '180 seconds'
   where (space,issuer,id)=(select space,issuer,id from objectives where stage='active' and next_at<=clock_timestamp()
   and (lease is null or lease_until<=clock_timestamp()) ${only ? db`and space=${only}` : db``}
   order by next_at,created_at limit 1 for update skip locked) returning *`
  if (!r) return false
  const { space, issuer, spec } = r
  const asOf = Math.min(Date.now(), r.deadline.getTime())
  const finished = asOf >= r.deadline.getTime()
  async function observe(commit?: { stamp: string; plans: Plans }) {
    const u = await resolve(r)
    return db.begin(async (tx) => {
      await lock(tx, space)
      const [live] =
        await tx`select id from objectives where ${at(tx, r)} and lease=${lease} and lease_until>clock_timestamp() and stage='active' for update`
      if (!live) return
      await verifyAccess(tx, space, u)
      const p = u.view.current,
        tools = toolsFor(p)
      ensure(
        p.key === 'owner' &&
          r.member === u.identity.user.key &&
          u.identity.issuer === issuer &&
          r.author === u.actor.id &&
          u.view.version === r.policy &&
          tools.includes('govern') &&
          u.spaces.some((s) => s.id === space) &&
          u.identity.user.status === 'active',
        '后台授权已变化',
        403,
      )
      ensure((await currentGrant(tx, space, u)) === (r.grant_id ?? null), '委托已变更', 403)
      const who = { space, issuer, member: r.submitted, profile: p.key, policy: r.policy }
      const v = await scopedData(tx, space, p, true)
      ensure(v.rev === r.baseline.rev, '模型版本已变化')
      const g =
        r.baseline.source === 'graph' ? undefined : (await knowledge(tx, who, p, v, u.actor.id, ''))?.governance
      const completed =
        await tx`select distinct on(segment) segment,id,changed_at from objective_plans where ${child(tx, r)} and stage='measuring' order by segment,changed_at desc`
      const after = new Map(
        completed.map((p) => [String(p.segment), { id: String(p.id), since: p.changed_at.getTime() }]),
      )
      const reading = await readMetric(
        { tx, who, v, g },
        spec.metric,
        spec.scope,
        asOf,
        r.starts.getTime(),
        undefined,
        after,
      )
      ensure(reading.source === r.baseline.source, '数据来源已改变')
      const result = evaluate(spec, r.baseline, reading)
      const old =
        await tx`select segment,basis,stage,proposal->>'source' as source from objective_plans where ${child(tx, r)}`
      const candidates = finished ? [] : opportunities(spec, result)
      const eligible = candidates.filter((s) => {
        if (old.some((o) => o.segment === s.id && o.stage === 'working')) return false
        // Avoid assigning the same investigation on every new receipt during a controlled trial.
        if (s.follow && result.signal !== 'risk') {
          const trial = g?.reports.find((t) => t.id === s.id)?.trial
          if (s.follow.n < (trial?.plan.minimum ?? 2) || !s.follow.native || !s.follow.agent) return false
        }
        return true
      })
      const fresh = eligible.filter((s) => !old.some((o) => o.segment === s.id && o.basis === keyFor(s, spec)))
      // A retry can replace only an unreviewed fallback. New gaps take priority.
      const retry = modelReady()
        ? eligible.filter((s) =>
            old.some(
              (o) =>
                o.segment === s.id &&
                o.stage === 'pending' &&
                o.source === 'local' &&
                o.basis === keyFor(s, spec),
            ),
          )
        : []
      const selected = [...fresh, ...retry].slice(0, 6)
      const stamp = readingStamp(reading)
      if (!commit) return { stamp, selected, result }
      if (
        stamp !== commit.stamp ||
        commit.plans.some((a) => !selected.some((s) => s.id === a.segment && a.basis === keyFor(s, spec)))
      ) {
        await tx`update objectives set next_at=now()+interval '2 seconds',lease=null,lease_until=null where ${at(tx, r)}`
        return
      }
      const [last] = await tx`select coalesce(max(seq),0)+1 as seq from objective_checks where ${child(tx, r)}`
      const seq = Number(last.seq)
      for (const p of old.filter((o) => o.stage === 'pending')) {
        if (!candidates.some((s) => p.segment === s.id && p.basis === keyFor(s, spec)))
          await tx`update objective_plans set stage='superseded',revision=revision+1 where ${child(tx, r)} and segment=${p.segment} and stage='pending'`
      }
      const report = finished || r.report_at.getTime() <= asOf
      await tx`insert into objective_checks(space,issuer,objective,seq,observed_at,result)
    values(${space},${issuer},${r.id},${seq},${new Date(asOf)},${tx.json(result)})`
      for (const a of commit.plans) {
        const [plan] =
          await tx`insert into objective_plans(space,issuer,objective,id,segment,basis,seq,proposal)
     values(${space},${issuer},${r.id},${randomUUID()},${a.segment},${a.basis},${seq},${tx.json(a.proposal)}) on conflict(space,issuer,objective,segment,basis) do update set
      proposal=excluded.proposal,seq=excluded.seq,revision=objective_plans.revision+1,changed_at=now()
      where objective_plans.stage='pending' and objective_plans.proposal->>'source'='local' and excluded.proposal->>'source'='model' returning id`
        if (!plan) continue
        const brief = a.proposal.brief
        if (brief && g?.operations.briefs.some((b) => b.key === brief && !b.draft))
          await recordPlans(tx, who, u.actor.id, g, [
            { key: brief, source: a.proposal.source, tactic: a.tactic },
          ])
        await audit(tx, space, u.actor.id, '规划目标实验', plan.id, {
          objective: r.id,
          source: a.proposal.source,
        })
      }
      if (report) {
        const [previous] =
          await tx`select observed_at,result from objective_checks where ${child(tx, r)} and recap is not null order by seq desc limit 1`
        const [counts] =
          await tx`select count(*) filter(where stage in ('pending','working'))::int as pending,count(*) filter(where stage='measuring')::int as done from objective_plans where ${child(tx, r)}`
        const summary = recap(
          spec,
          r.baseline,
          result,
          previous?.observed_at ?? r.starts,
          previous?.result.reading as Reading | undefined,
          counts.pending,
          counts.done,
        )
        await tx`update objective_checks set recap=${tx.json(summary)} where ${child(tx, r)} and seq=${seq}`
      }
      const deadline = r.deadline.getTime()
      const nextReport = report ? new Date(Math.min(asOf + spec.reportDays * day, deadline)) : r.report_at
      const nextTime = new Date(Math.min(asOf + spec.hours * 3600000, nextReport.getTime(), deadline))
      await tx`update objectives set stage=${finished ? 'finished' : 'active'},next_at=${nextTime},report_at=${nextReport},
    revision=revision+1,lease=null,lease_until=null,issue=null,failures=0 where ${at(tx, r)}`
      await audit(tx, space, u.actor.id, '目标巡检', r.id, { seq, report, signal: result.signal })
    })
  }
  try {
    const first = await observe()
    if (first) {
      const plans = await startTrace(db, space, issuer, 'inspection', 'objective', () =>
        planObjectives(spec, first.result, first.selected, send),
      )
      await observe({ stamp: first.stamp, plans })
    }
  } catch (e) {
    const blocked = e instanceof Problem && [403, 409].includes(e.status)
    await db`update objectives set stage=case when ${blocked} or failures>=2 then 'blocked' else 'active' end,
     issue=${blocked ? '授权、模型或数据口径已变化，请核对后重新授权或另建目标。' : '本次巡检未完成，连续三次失败后暂停。'},
     lease=null,lease_until=null,failures=failures+1,revision=revision+1,next_at=now()+(failures+1)*interval '1 minute'
     where ${at(db, r)} and lease=${lease}`
  }
  return true
}
export function startPatrol(db: Pool, c: Connection | null) {
  let timer: NodeJS.Timeout,
    closed = false
  async function tick() {
    const again = await hostRequest
      .run({}, () => patrol(db, (r) => jobAccess(db, c, r.space, r)))
      .catch(() => false)
    if (!closed) timer = setTimeout(tick, again ? 100 : 3500)
  }
  void tick()
  return () => {
    closed = true
    clearTimeout(timer)
  }
}

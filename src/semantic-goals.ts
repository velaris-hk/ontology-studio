import { z } from 'zod'
import {
  type Goals,
  type SemanticGoal,
  type Snapshot,
  type Spec,
  type Reading,
  type GoalStep,
} from '../examples/semantic-goals.ts'
import { type DB, audit } from './db.ts'
import { type Access } from './access.ts'
import type { Identity } from './knowledge-signals.ts'
import { permissions } from './term-learning.ts'
import { currentGrant } from './job-grants.ts'
import { fingerprint } from './implementation.ts'
import { ensure, Problem } from './shared.ts'
import { makeProposal } from './semantic-targets.ts'

const check = z.string().regex(/^[a-f0-9]{64}$/)
const description = z.string().trim().min(1).max(2000)
const decision = { id: z.uuid(), request: z.uuid(), revision: z.int().positive(), check }
export const semanticGoalAction = z.strictObject({
  action: z.literal('semanticGoal'),
  cursor: check,
  command: z.discriminatedUnion('step', [
    z.strictObject({ step: z.literal('preview'), description }),
    z.strictObject({ step: z.literal('submit'), description, id: z.uuid(), request: z.uuid(), check }),
    z.strictObject({ step: z.literal('report'), ...decision }),
    z.strictObject({
      step: z.enum(['approve', 'return', 'withdraw', 'stop']),
      ...decision,
      note: z.string().trim().min(3).max(240),
    }),
  ]),
})
type Command = z.infer<typeof semanticGoalAction>['command']
export type GoalRow = {
  id: string
  spec: Spec
  baseline: Reading[]
  stage: SemanticGoal['stage']
  revision: number
  submitted: string
  member: string
  author: string
  grant_id: string | null
  started_at: Date
  deadline: Date
  next_report: Date
  report_requested: boolean
}
type Patrol = {
  stage: string
  hours: Spec['hours']
  revision: number
  submitted: string
  personal: boolean
  grant_id: string | null
}
const stale = '目标、巡检计划或样本已变化，请刷新后重新核对。'
const denied = '请由另一位有权限的审核人处理'
const scope = (tx: DB, w: Identity) => tx`space=${w.space} and issuer=${w.issuer} and policy=${w.policy}`

async function preview(tx: DB, w: Identity, p: Patrol | undefined, description: string) {
  const active = p?.stage === 'active'
  ensure(!active || p.submitted === w.member, '请由当前巡检发起人提交目标，或先暂停巡检。')
  const proposal = await makeProposal(tx, w, description, active ? p.hours : undefined, !!active && p.personal)
  return { ...proposal, check: fingerprint([w, proposal, p?.revision]) }
}

async function card(
  tx: DB,
  w: Identity,
  row: GoalRow,
  p: Patrol | undefined,
  reviewer: boolean,
): Promise<SemanticGoal> {
  const key = tx`${scope(tx, w)} and goal=${row.id}`
  const decisions = await tx<
    { action: GoalStep; note: string }[]
  >`select action,note from semantic_goal_events where ${key} and note<>'' order by at`
  const entries = await tx<
    { snapshot: Snapshot }[]
  >`select snapshot from semantic_goal_samples where ${key} and (report is not null or inspection=(
 select inspection from semantic_goal_samples where ${key} order by observed_at desc limit 1)) order by observed_at desc limit 7`
  const latest = entries[0]?.snapshot
  return {
    id: row.id,
    revision: row.revision,
    stage: row.stage,
    mine: w.member === row.submitted,
    review: reviewer && w.member !== row.submitted,
    spec: row.spec,
    baseline: row.baseline,
    start: row.started_at?.toISOString(),
    deadline: row.deadline?.toISOString(),
    due: row.stage === 'active' ? row.next_report?.toISOString() : undefined,
    requested: row.report_requested,
    check: fingerprint([row.id, row.revision, row.spec, row.baseline, latest, p?.revision]),
    decisions,
    latest,
    reports: entries
      .map((e) => e.snapshot)
      .filter((s) => !!s.report)
      .slice(0, 6),
  }
}

export async function semanticGoals(
  tx: DB,
  w: Identity,
  u: Access,
  cmd?: Command,
  question?: string,
): Promise<Goals> {
  const { space, issuer, member, policy } = w
  const { editor, reviewer, canLearn } = permissions(u.view.current)
  ensure(canLearn, '当前身份未获此操作权限', 403)
  const where = scope(tx, w)
  const patrol = async () => (await tx<Patrol[]>`select * from semantic_patrols where ${where}`)[0]
  const initial = await patrol()
  const goals: Goals = { archive: [] }
  if (cmd && cmd.step !== 'preview') {
    const hash = fingerprint([member, cmd])
    const [old] = await tx`select hash from semantic_goal_events where ${where} and request=${cmd.request}`
    if (old) ensure(old.hash === hash, '请求内容已变化，请重新核对')
    else {
      const id = cmd.id
      const key = tx`${where} and id=${id}`
      if (cmd.step === 'submit') {
        ensure(editor, '当前身份未获此操作权限', 403)
        const grant = await currentGrant(tx, space, u)
        const plan = await preview(tx, w, initial, cmd.description)
        ensure(cmd.check === plan.check, stale)
        ensure(
          !(
            await tx`select 1 from semantic_goals where ${where} and (stage in ('pending','active') or id=${id})`
          ).length,
          '已有待审核或执行中的目标，请先处理。',
        )
        await tx`insert into semantic_goals(space,issuer,policy,id,submitted,member,author,grant_id,spec,baseline,stage)
    values(${space},${issuer},${policy},${id},${member},${u.identity.user.key},${u.actor.id},${grant},${tx.json(plan.spec)},${tx.json(plan.baseline)},'pending')`
      } else {
        const [g] = await tx<GoalRow[]>`select * from semantic_goals where ${key} for update`
        ensure(g, '当前企业没有该语义目标。', 404)
        const owner = editor && member === g.submitted
        ensure(
          cmd.step === 'withdraw' || cmd.step === 'report' ? owner : reviewer && member !== g.submitted,
          denied,
          403,
        )
        const state = cmd.step === 'stop' || cmd.step === 'report' ? 'active' : 'pending'
        ensure(
          g.stage === state &&
            g.revision === cmd.revision &&
            cmd.check === (await card(tx, w, g, initial, reviewer)).check,
          stale,
        )
        if (cmd.step === 'approve') {
          const { hours, personal, days } = g.spec
          if (g.grant_id)
            ensure(
              (
                await tx`select 1 from studio_grants where space=${space} and issuer=${issuer} and id=${g.grant_id} and member=${g.member} and author=${g.author} and revoked_at is null and expires_at>now() for share`
              ).length,
              '后台授权已变化',
              403,
            )
          const existing = initial?.stage === 'active'
          ensure(
            existing
              ? initial.submitted === g.submitted &&
                  initial.hours === hours &&
                  initial.personal === personal &&
                  initial.grant_id === g.grant_id
              : !personal,
            stale,
          )
          // The author supplied the delegation. A reviewer never lends credentials or opts into sharing.
          await tx`insert into semantic_patrols(space,issuer,policy,member,author,submitted,grant_id,hours,personal,stage,revision,last_request,request_hash,managed_goal)
       values(${space},${issuer},${policy},${g.member},${g.author},${g.submitted},${g.grant_id},${hours},${personal},'active',1,${cmd.request},${hash},${existing ? null : id})
       on conflict(space,issuer,policy) do update set member=excluded.member,author=excluded.author,submitted=excluded.submitted,grant_id=excluded.grant_id,
       hours=excluded.hours,personal=excluded.personal,stage='active',revision=semantic_patrols.revision+1,due=now(),lease=null,lease_until=null,failures=0,
       managed_goal=excluded.managed_goal,last_request=excluded.last_request,request_hash=excluded.request_hash`
          await tx`update semantic_goals set stage='active',started_at=now(),deadline=now()+make_interval(days=>${days}),next_report=now(),changed_at=now(),revision=revision+1 where ${key}`
        } else if (cmd.step === 'report') {
          ensure(initial?.stage === 'active' && initial.submitted === member && !g.report_requested, stale)
          ensure((await currentGrant(tx, space, u)) === initial.grant_id, '后台授权已变化', 403)
          const [ready] =
            await tx`update semantic_patrols set due=now(),revision=revision+1,lease=null,lease_until=null where ${where} and (lease is null or lease_until<=now()) returning revision`
          ensure(ready, '请等待当前巡检完成。')
          await tx`update semantic_goals set report_requested=true,revision=revision+1,changed_at=now() where ${key}`
        } else {
          const stage = { return: 'returned', stop: 'stopped', withdraw: 'withdrawn' }[cmd.step]
          await tx`update semantic_goals set stage=${stage},revision=revision+1,report_requested=false,changed_at=now() where ${key}`
          if (cmd.step === 'stop')
            await tx`update semantic_patrols set stage=case when managed_goal=${id} then 'paused' else stage end,managed_goal=null,
      lease=null,lease_until=null,revision=revision+1 where ${where}`
        }
      }
      await tx`insert into semantic_goal_events(space,issuer,policy,goal,request,principal,action,note,hash)
   values(${space},${issuer},${policy},${id},${cmd.request},${member},${cmd.step},${'note' in cmd ? cmd.note : ''},${hash})`
      await audit(tx, space, u.actor.id, '语义目标决策', id, { policy, step: cmd.step })
    }
  }
  const p = await patrol()
  const rows = await tx<
    GoalRow[]
  >`select * from semantic_goals where ${where} order by stage in ('active','pending') desc,changed_at desc limit 5`
  for (const row of rows) {
    const c = await card(tx, w, row, p, reviewer)
    if (['pending', 'active'].includes(c.stage)) goals.current = c
    else if (goals.archive.length < 4) goals.archive.push(c)
  }
  const text = cmd?.step === 'preview' ? cmd.description : question
  if (text && editor) {
    goals.question = text
    if (goals.current) goals.clarify = '已有待审核或执行中的目标，请先处理。'
    else
      try {
        goals.draft = await preview(tx, w, p, text)
      } catch (e) {
        if (!(e instanceof Problem)) throw e
        goals.clarify = e.message
      }
  }
  return goals
}

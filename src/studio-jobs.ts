import { currentGrant } from './job-grants.ts'
import { queueDelivery } from './job-outbox.ts'
import type postgres from 'postgres'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { audit, type DB, type Pool } from './db.ts'
import { ensure, Problem } from './shared.ts'
import type { Access } from './access.ts'
import { assertSafe, fingerprint } from './implementation.ts'
import type { Dispatch } from './orchestration.ts'
import type { Report } from '../integrations/engines/plan.ts'
import { threshold, yuan } from './studio-catalog.ts'

export type Question = {
  kind: 'clarify' | 'confirm' | 'graph'
  message: string
  display?: import('./response-language.ts').Pair
  prompts?: string[]
  round?: number
}
type Stage = 'interpret' | Dispatch['phase']
type State = 'queued' | 'running' | 'retrying' | 'waiting' | 'failed' | 'done' | 'superseded'
type Kind = 'describe' | 'converse' | 'validate'
export type Job = {
  space: string
  id: string
  author: string
  issuer: string
  member: string
  kind: Kind
  engines: boolean
  grant_id?: string | null
  plan: string | null
  revision: number | null
  title: string
  phase: Stage
  state: State
  attempt: number
  retries: number
  input: Record<string, unknown> | null
  lease: string | null
  question: Question | null
  error: string | null
}
export type Claim = Job & { lease: string }
export function supportsJobs(a: Access) {
  return (
    ['local_implicit', 'demo', 'session', 'cloud_tenant'].includes(a.view.mode) &&
    a.view.current.key === 'owner' &&
    a.actor.role === 'owner'
  )
}
export const phaseName: Record<Stage, string> = {
  interpret: '解析业务需求',
  simulate: '模拟规则与影响',
  semantic: '核对语义目录',
  prepare: '准备图谱资料',
  build: '构建方案图谱',
  verify: '验证关系与来源',
  done: '验证完成',
}
const tag = (j: Job) => fingerprint([j.space, j.issuer, j.member, j.author])
async function event(tx: DB, j: Job, message: string, notice = false) {
  const [record] =
    await tx`insert into studio_job_events(space,job,state,phase,message,notice) values(${j.space},${j.id},${j.state},${j.phase},${message},${notice}) returning seq`
  await queueDelivery(tx, j, record.seq)
  await tx`select pg_notify('studio_progress',${tag(j)})`
}
export const audience = (space: string, a: Access) =>
  fingerprint([space, a.identity.issuer, a.identity.user.key, a.actor.id])
const scope = (tx: DB, s: string, a: Access) =>
  tx`space=${s} and author=${a.actor.id} and issuer=${a.identity.issuer} and member=${a.identity.user.key}`
export type JobDetail = Pick<
  Job,
  'id' | 'plan' | 'state' | 'revision' | 'phase' | 'question' | 'error' | 'attempt' | 'retries' | 'title'
> & {
  result: import('./studio-contract.ts').Reading | null
  events: {
    seq: string
    created_at: string
    state: State
    phase: Stage
    message: string
    notice: boolean
    seen_at: string | null
  }[]
}
type Ref = { id: string; revision: number }
export async function enqueue(
  tx: DB,
  s: string,
  a: Access,
  kind: Kind,
  engines: boolean,
  input: Record<string, unknown>,
  ref?: Ref,
  request: string = randomUUID(),
  start: Stage = 'simulate',
) {
  ensure(supportsJobs(a), '当前登录方式未授权后台执行', 403)
  // Serialize repeated submissions even when a client reconnects before the first commit.
  await tx`select pg_advisory_xact_lock(hashtextextended(${s + ':' + request},0))`
  const [seen] = await tx<Job[]>`select * from studio_jobs where ${scope(tx, s, a)} and id=${request}`
  if (seen) return { job: seen.id }
  const grant = await currentGrant(tx, s, a)
  let previous: Job | undefined
  if (ref) {
    const [p] =
      await tx`select author,revision,stage from configuration_plans where space=${s} and id=${ref.id} for update`
    ensure(
      p && p.author === a.actor.id && p.revision === ref.revision && p.stage !== 'published',
      '方案已变化，请重新打开',
    )
    ;[previous] = await tx<
      Job[]
    >`select * from studio_jobs where ${scope(tx, s, a)} and plan=${ref.id} and state in ('waiting','queued','running','retrying') for update`
    if (previous) {
      if (kind === 'validate') return { job: previous.id }
      ensure(previous.state === 'waiting', '方案已在后台处理中')
      if (previous.question?.kind === 'clarify') {
        await markSeen(tx, previous)
        const [next] = await tx<
          Job[]
        >`update studio_jobs set grant_id=${grant},state='queued',phase='interpret',kind=${kind},input=${tx.json(input as postgres.JSONValue)},attempt=0,error=null,question=null,due_at=now(),changed_at=clock_timestamp()
          where space=${s} and id=${previous.id} returning *`
        await event(tx, next, '已收到补充信息，继续生成方案')
        return { job: next.id }
      }
      // Keep the original decision gate until a replacement actually commits.
      // The new input still carries the original revision for the optimistic check.
      ref = undefined
    }
  }
  const title = String(input.text ?? '继续验证方案').slice(0, 65)
  const [job] = await tx<
    Job[]
  >`insert into studio_jobs(space,id,issuer,member,author,kind,engines,grant_id,plan,revision,input,title,phase,state)
    values(${s},${request},${a.identity.issuer},${a.identity.user.key},${a.actor.id},${kind},${engines},${grant},${ref?.id ?? null},${ref?.revision ?? null},${kind === 'validate' ? null : tx.json(input as postgres.JSONValue)},${title},${kind === 'validate' ? start : 'interpret'},'queued') returning *`
  await event(tx, job, '已加入后台任务')
  await audit(tx, s, a.actor.id, '创建后台任务', job.id, { kind, engines })
  return { job: job.id }
}
async function markSeen(tx: DB, j: Job) {
  await tx`update studio_job_events set seen_at=clock_timestamp() where space=${j.space} and job=${j.id} and notice and seen_at is null`
}
export async function supersede(tx: DB, space: string, plan: string, keep?: string) {
  const rows = await tx<
    Job[]
  >`update studio_jobs set state='superseded',question=null,lease=null,expires_at=null,input=null,changed_at=clock_timestamp()
    where space=${space} and plan=${plan} and id is distinct from ${keep ?? null}::uuid and state in ('waiting','queued','running','retrying','failed') returning *`
  for (const row of rows) {
    await markSeen(tx, row)
    await event(tx, row, '已由新方案替代')
  }
}
export async function claim(db: Pool): Promise<Claim | undefined> {
  return db.begin(async (tx) => {
    const [next] = await tx<
      Job[]
    >`select * from studio_jobs where (state in ('queued','retrying') and due_at<=clock_timestamp())
     or (state='running' and expires_at<clock_timestamp()) order by due_at,created_at for update skip locked limit 1`
    if (!next) return
    const [job] = await tx<
      Claim[]
    >`update studio_jobs set state='running',lease=${randomUUID()},expires_at=clock_timestamp()+interval '30 seconds'
     where space=${next.space} and id=${next.id} returning *`
    if (next.state === 'queued' && next.phase === 'interpret') await event(tx, job, '正在解析业务需求')
    if (next.state === 'running' || next.state === 'retrying')
      await event(tx, job, next.state === 'running' ? '执行中断，已从上次进度恢复' : '正在自动重试')
    return job
  })
}
type Progress = {
  phase: Stage
  ref?: Ref
  title?: string
  question?: Question
  reading?: object
  step?: number
}
export async function checkpoint(tx: DB, j: Claim, p: Progress) {
  if (j.grant_id) {
    const [ok] =
      await tx`select 1 from studio_grants where space=${j.space} and id=${j.grant_id} and revoked_at is null and expires_at>clock_timestamp() for share`
    ensure(ok, '当前委托已失效', 403)
  }
  const state = p.question ? 'waiting' : p.phase === 'done' ? 'done' : 'queued'
  const delay = p.phase === 'build' && j.phase === 'build' ? 4 : 0
  const [next] = await tx<
    Job[]
  >`update studio_jobs set state=${state},phase=${p.phase},plan=${p.ref?.id ?? j.plan},revision=${p.ref?.revision ?? j.revision},
    title=${p.title ?? j.title},lease=null,expires_at=null,error=null,attempt=0,input=null,
    question=${p.question ? tx.json(p.question) : null},result=${p.reading ? tx.json(p.reading as postgres.JSONValue) : null},
    due_at=clock_timestamp()+make_interval(secs=>${delay}),changed_at=clock_timestamp()
    where space=${j.space} and id=${j.id} and lease=${j.lease} and expires_at>clock_timestamp() returning *`
  ensure(next, '任务已由其他执行器接管')
  const message =
    p.question?.message ??
    (p.reading
      ? '查询结果已就绪'
      : p.phase === 'done'
        ? '验证完成，可以提交审核'
        : phaseName[p.phase] +
          (p.step !== undefined && p.phase === 'build'
            ? p.step
              ? ' · 第 ' + p.step + ' 步'
              : ' · 已开始'
            : ''))
  if (j.phase !== p.phase || state !== 'queued' || p.step !== undefined)
    await event(tx, next, message, state === 'waiting' || state === 'done')
}
export function impactQuestion(report: Report): Question | undefined {
  const cost = report.routes.find((t) => t.node === 'R12')
  const before = cost ? threshold(cost.before) : NaN,
    after = cost ? threshold(cost.expression) : NaN
  const history = report.replay?.history
  const extra = history ? history.after - history.before : 0
  const changes: string[] = []
  if (after > before) changes.push('未分摊上限将从 ' + yuan(before) + '提高至 ' + yuan(after) + '。')
  if (after < before) changes.push('未分摊上限将从 ' + yuan(before) + '降至 ' + yuan(after) + '。')
  if (history && extra > 0)
    changes.push('回放 ' + history.compared + ' 份已办案卷，预计增加 ' + extra + ' 次补证。')
  if (history && extra < 0)
    changes.push('回放 ' + history.compared + ' 份已办案卷，预计减少 ' + Math.abs(extra) + ' 次补证。')
  const decisions = new Set([
    '审核岗位',
    '处理岗位',
    '升级岗位',
    '验真连接',
    '重算范围',
    '流程入口',
    '判断表达式',
  ])
  const topics = [...new Set(report.differences?.map((t) => t.field).filter((f) => decisions.has(f)))]
  if (topics.length) changes.push('方案将调整' + topics.join('、') + '，请核对变更明细。')
  if (report.diff.length)
    changes.push('涉及 ' + report.diff.length + ' 项权限调整，影响 ' + report.affected + ' 名成员。')
  if (!changes.length) return
  const message = changes.join('') + '是否保留这些变更？'
  const labels: Record<string, string> = {
    审核岗位: 'reviewers',
    处理岗位: 'assignees',
    升级岗位: 'escalation roles',
    验真连接: 'verification sources',
    重算范围: 'recalculation scope',
    流程入口: 'workflow entry points',
    判断表达式: 'rule expressions',
  }
  const en = [
    after > before || after < before
      ? `The limit on unallocated costs will change from CNY ${before / 100} to CNY ${after / 100}.`
      : '',
    history && extra
      ? `Replaying ${history.compared} closed cases predicts ${Math.abs(extra)} ${extra > 0 ? 'more' : 'fewer'} ${Math.abs(extra) === 1 ? 'request' : 'requests'} for evidence.`
      : '',
    topics.length ? `Check the proposed changes to ${topics.map((key) => labels[key]).join(', ')}.` : '',
    report.diff.length
      ? `Access changes (${report.diff.length}) would affect ${report.affected} ${report.affected === 1 ? 'member' : 'members'}.`
      : '',
    'Keep these changes?',
  ]
    .filter(Boolean)
    .join(' ')
  return { kind: 'confirm', message, display: { en, 'zh-CN': message } }
}
export function failure(error: unknown) {
  const issue = error instanceof Problem ? error : new Problem(502, '服务暂时不可用，请稍后重试')
  const retry = (issue.status === 429 || issue.status >= 500) && !/(认证|凭据|权限|401|403)/.test(issue.message)
  return { retry, message: issue.message.slice(0, 200) }
}
const delays = [5, 15, 45]
export async function fail(tx: DB, j: Claim, error: unknown) {
  const { retry, message } = failure(error)
  const delay = retry ? delays[j.attempt] : undefined
  const [next] = await tx<
    Job[]
  >`update studio_jobs set state=${delay ? 'retrying' : 'failed'},error=${message},attempt=attempt+1,retries=retries+${delay ? 1 : 0},
      due_at=clock_timestamp()+make_interval(secs=>${delay ?? 0}),lease=null,expires_at=null,changed_at=clock_timestamp()
      where space=${j.space} and id=${j.id} and lease=${j.lease} and expires_at>clock_timestamp() returning *`
  ensure(next, '后台任务执行权已过期')
  await event(tx, next, delay ? '将在 ' + delay + ' 秒后重试 · ' + message : message, !delay)
}
const jobRequest = z.strictObject({ id: z.uuid() })
export async function readJob(db: Pool, s: string, a: Access, id: string): Promise<JobDetail> {
  ensure(supportsJobs(a), '此身份不可读取后台任务', 403)
  const [job] = await db<
    JobDetail[]
  >`select id,plan,state,revision,phase,question,error,attempt,retries,result,title,due_at,
      (select json_agg(e) from (select seq::text,created_at,state,phase,message,notice,seen_at from studio_job_events
       where space=${s} and job=${id} order by studio_job_events.seq desc limit 20) e) events
      from studio_jobs where id=${id} and ${scope(db, s, a)}`
  ensure(job, '后台任务不存在', 404)
  return job
}
export async function jobCommand(db: Pool, s: string, a: Access, verb: string, input: unknown) {
  ensure(supportsJobs(a), '此身份不可读取后台任务', 403)
  if (verb === 'jobs') {
    const filter = jobRequest.partial().parse(input)
    const records =
      await db`select id,title,plan,revision,phase,state,attempt,retries,error,question,changed_at,due_at,
      (select p.body->'display'->'title' from configuration_plans p
       where p.space=j.space and p.id=j.plan and p.author=j.author and p.body->'value'->>'title'=j.title) title_display,
      (select max(seq)::text from studio_job_events where space=j.space and job=j.id) seq,
      exists(select 1 from studio_job_events where space=j.space and job=j.id and notice and seen_at is null) unread,
      (select message from studio_job_events where space=j.space and job=j.id order by seq desc limit 1) message
      from studio_jobs j where ${scope(db, s, a)} and state<>'superseded'
      order by (id=${filter.id ?? null}::uuid) desc,unread desc,(state in ('running','queued','retrying','waiting')) desc,changed_at desc limit 40`
    return { jobs: records }
  }
  if (verb === 'job') {
    const { id } = jobRequest.parse(input)
    return readJob(db, s, a, id)
  }
  return db.begin(async (tx) => applyJobAction(tx, s, a, input))
}
export async function applyJobAction(tx: DB, s: string, a: Access, input: unknown) {
  ensure(supportsJobs(a), '无权处理后台任务', 403)
  const x = jobRequest
    .extend({
      seq: z.string().regex(/^\d{1,19}$/),
      action: z.enum(['seen', 'retry', 'confirm', 'answer']),
      answers: z.array(z.string().trim().min(1).max(600)).max(20).optional(),
    })
    .parse(input)
  const [initial] = await tx<Job[]>`select * from studio_jobs where id=${x.id} and ${scope(tx, s, a)}`
  ensure(initial, '后台任务不存在', 404)
  if (x.action === 'seen') {
    await tx`update studio_job_events set seen_at=clock_timestamp() where space=${s} and job=${x.id} and seq<=${x.seq} and notice and seen_at is null`
    await tx`select pg_notify('studio_progress',${tag(initial)})`
    return { id: x.id }
  }
  if (initial.plan) {
    const [plan] =
      await tx`select * from configuration_plans where space=${s} and id=${initial.plan} for update`
    ensure(
      plan?.revision === initial.revision && plan.author === a.actor.id && !['published'].includes(plan.stage),
      '方案版本已变化',
    )
  }
  const [job] = await tx<Job[]>`select * from studio_jobs where id=${x.id} and ${scope(tx, s, a)} for update`
  const [last] = await tx`select max(seq)::text seq from studio_job_events where space=${s} and job=${x.id}`
  ensure(last.seq === x.seq && initial.revision === job.revision, '任务已变化，请刷新')
  let payload = job.input
  if (x.action === 'retry') {
    ensure(job.state === 'failed', '只能重试已暂停的任务')
    if (job.plan) {
      const [other] =
        await tx`select 1 from studio_jobs where space=${s} and plan=${job.plan} and id<>${job.id} and state in ('queued','running','retrying','waiting')`
      ensure(!other, '该方案已有新任务')
    }
  } else {
    ensure(
      job.state === 'waiting' && job.question?.kind === (x.action === 'confirm' ? 'confirm' : 'graph'),
      '当前没有这项待确认决定',
    )
    if (x.action === 'answer') {
      ensure(x.answers?.length && x.answers.length === job.question.prompts?.length, '请回答全部图谱问题')
      assertSafe(x.answers)
      payload = { answers: x.answers, round: job.question.round }
    }
  }
  await markSeen(tx, job)
  const grant = await currentGrant(tx, s, a)
  const finished = x.action === 'confirm' && job.phase === 'done'
  const [next] = await tx<
    Job[]
  >`update studio_jobs set grant_id=${grant},state=${finished ? 'done' : 'queued'},attempt=0,error=null,question=null,input=${payload ? tx.json(payload as postgres.JSONValue) : null},due_at=clock_timestamp(),changed_at=clock_timestamp()
      where space=${s} and id=${x.id} returning *`
  await event(
    tx,
    next,
    finished
      ? '已确认影响，可以提交审核'
      : x.action === 'retry'
        ? '已安排手动重试'
        : x.action === 'confirm'
          ? '已确认影响，继续验证'
          : '已收到图谱答复',
    finished,
  )
  await audit(tx, s, a.actor.id, '后台任务 · ' + x.action, x.id, { event: x.seq })
  return { id: x.id }
}

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { pilotSpace } from '../integrations/zhimai/pilot.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { jobAccess, type Access } from './access.ts'
import { audit, type DB, type Pool } from './db.ts'
import { currentGrant, type Owner } from './job-grants.ts'
import { hash, workspaceAccess } from './module-access.ts'
import { seal, unlock } from './local-secrets.ts'
import { autoRequest } from './flow-planner.ts'
import { generate, type Checkpoint } from './autonomous.ts'
import { compositions } from './compositions.ts'
import { checkRequest } from './permissions.ts'
import { lock } from './catalog.ts'
import { ensure, Problem } from './shared.ts'

const ref = { id: z.uuid(), revision: z.number().int().positive() }
const commands = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('enqueue'), input: autoRequest }),
  z.strictObject({ action: z.literal('read'), ...ref }),
  z.strictObject({ action: z.literal('take'), ...ref }),
  z.strictObject({ action: z.literal('cancel'), ...ref }),
  z.strictObject({ action: z.literal('handoff'), ...ref }),
  z.strictObject({
    action: z.literal('resume'),
    ...ref,
    question: z.string().trim().min(1).max(1500).optional(),
  }),
])
type State = 'queued' | 'running' | 'question' | 'manual' | 'failed' | 'ready' | 'cancelled' | 'approval'
export type TaskView = {
  id: string
  kind: 'plan' | 'run'
  state: State
  flow: string
  edition: number
  revision: number
  summary: string
  note: string
  total: number
  completed: number
  attempts: number
  changed_at: string
  can_edit: boolean
  release?: string
}
type Task = TaskView &
  Owner & {
    space: string
    policy: number
    lease: string
    execution: string | null
    input: string | null
    checkpoint: string | null
    request_hash: string
    trial: string | null
  }
const aad = (j: { space: string; issuer: string; id: string }, kind: string) =>
  JSON.stringify([j.space, j.issuer, j.id, kind])
const scope = (tx: DB, s: string, u: Access) =>
  tx`space=${s} and issuer=${u.identity.issuer} and author=${u.actor.id} and member=${u.identity.user.key}`
const key = (tx: DB, j: Task) =>
  tx`space=${j.space} and issuer=${j.issuer} and id=${j.id} and lease=${j.lease} and state='running' and expires_at>clock_timestamp()`
export async function flowTasks(db: Pool, s: string, u: Access, body: unknown) {
  const x = commands.parse(body)
  checkRequest(u.view.current, '/api/flow-tasks', x)
  ensure(u.view.current.key === 'owner' && u.actor.role === 'owner', '请使用工作区所有者身份', 403)
  const { current } = workspaceAccess(s, u)
  return db.begin(async (tx) => {
    if (x.action !== 'status') await lock(tx, s)
    await current(tx)
    const issuer = u.identity.issuer,
      actor = u.actor.id,
      policy = u.view.version
    if (x.action === 'status') {
      const tasks = await tx<
        TaskView[]
      >`select id,kind,state,flow,edition,revision,summary,note,total,completed,attempts,changed_at,
   (checkpoint is not null and policy=${policy}) can_edit,(select v.state from composition_versions v where (v.space,v.issuer,v.id,v.version)=(j.space,j.issuer,j.flow,j.edition)) as release from flow_tasks j where ${scope(tx, s, u)}
   order by (state='question') desc,(state not in ('ready','cancelled')) desc,changed_at desc limit 40`
      return { tasks }
    }
    if (x.action === 'enqueue') {
      const input = x.input,
        id = input.id,
        digest = hash([policy, input])
      ensure(input.question || input.files.length, '请填写需求或上传资料', 400)
      const [old] = await tx`select request_hash from flow_tasks where ${scope(tx, s, u)} and id=${id}`
      if (old) {
        ensure(old.request_hash === digest, '请求编号已使用')
        return { id }
      }
      const [count] =
        await tx`select count(*)::int as n from flow_tasks where ${scope(tx, s, u)} and state not in ('ready','cancelled')`
      ensure(count.n < 20, '请先处理已有的实施任务')
      const grant = await currentGrant(tx, s, u)
      const encrypted = await seal(aad({ space: s, issuer, id }, 'input'), input)
      const flow = randomUUID()
      await tx`insert into flow_tasks(space,issuer,id,kind,state,author,member,policy,grant_id,flow,edition,request_hash,input,summary)
    values(${s},${issuer},${id},'plan','queued',${actor},${u.identity.user.key},${policy},${grant},${flow},1,${digest},${encrypted},${input.files.length ? '资料建模 · ' + input.files.length + ' 份资料' : '需求编排'})`
      await audit(tx, s, actor, '提交后台编排', id, { files: input.files.length })
      return { id }
    }
    const [row] = await tx<Task[]>`select * from flow_tasks where ${scope(tx, s, u)} and id=${x.id} for update`
    ensure(row, '未找到该任务', 404)
    ensure(
      row.revision === x.revision && !['ready', 'cancelled', 'approval'].includes(row.state),
      '任务状态已变化，请刷新',
    )
    let input = row.input,
      checkpoint = row.checkpoint,
      grant = row.grant_id ?? null,
      state: State = 'cancelled',
      note = '任务已取消'
    let graph: Checkpoint['proposal']['graph'] | undefined
    ensure(row.kind !== 'run' || row.state !== 'running', '已开始执行审核版本，请等待结果')
    if (x.action !== 'cancel') ensure(row.policy === policy, '授权已改变，请重新发起')
    if (x.action === 'read') {
      ensure(
        input && row.kind === 'plan' && ['manual', 'question', 'failed'].includes(row.state),
        '仅可核对暂停中的要求',
      )
      return { question: autoRequest.parse(await unlock(aad(row, 'input'), input)).question }
    }
    if (x.action === 'take') {
      ensure(row.kind === 'plan' && row.state !== 'manual', '当前任务不能接管')
      state = 'manual'
      note = '已停止自动处理，可修改要求或从断点继续'
    }
    if (x.action === 'handoff') {
      ensure(row.kind === 'plan' && row.state === 'manual' && checkpoint, '请先接管已生成编排的任务')
      const point = (await unlock(aad(row, 'checkpoint'), checkpoint)) as Checkpoint
      graph = point.proposal.graph
      note = '已交至画布，请手动保存并重新试跑'
    }
    if (x.action === 'resume') {
      ensure(['manual', 'failed', 'question'].includes(row.state), '任务仍在自动运行')
      grant = await currentGrant(tx, s, u)
      if (row.state === 'question') ensure(x.question, '请先补充完整需求', 400)
      if (x.question) {
        ensure(input && row.kind === 'plan', '执行任务不可更改已审参数')
        const old = autoRequest.parse(await unlock(aad(row, 'input'), input))
        input = await seal(aad(row, 'input'), { ...old, question: x.question })
        checkpoint = null
      }
      state = 'queued'
      note = checkpoint ? '将从上次断点继续' : '等待执行'
    }
    await tx`update flow_tasks set state=${state},note=${note},input=${state === 'cancelled' ? null : input},checkpoint=${state === 'cancelled' ? null : checkpoint},
     completed=case when ${!checkpoint && state === 'queued'} then 0 else completed end,total=case when ${!checkpoint && state === 'queued'} then 0 else total end,
     execution=case when kind='run' and state='failed' and ${state === 'queued'} then ${randomUUID()}::uuid else execution end,
     lease=null,expires_at=null,grant_id=${grant},revision=revision+1,changed_at=now() where ${scope(tx, s, u)} and id=${x.id}`
    await audit(tx, s, actor, '实施任务 · ' + x.action, row.id, { state })
    return { state, graph }
  })
}

// Reclaim abandoned work. A stale worker cannot commit another step or finalize a draft.
export async function claimTask(db: Pool, space?: string) {
  return db.begin(async (tx) => {
    await tx`update flow_tasks set state='cancelled',input=null,checkpoint=null,lease=null,expires_at=null,note='暂存资料已过期',revision=revision+1,changed_at=now()
     where (${space ?? null}::text is null or space=${space ?? null}) and kind='plan' and input is not null and created_at<=now()-interval '7 days'`
    const [j] = await tx<
      Task[]
    >`with candidate as (select space,issuer,id from flow_tasks where (${space ?? null}::text is null or space=${space ?? null}) and (state='queued' or (state='running' and expires_at<=clock_timestamp()))
   order by changed_at for update skip locked limit 1)
   update flow_tasks t set state='running',lease=${randomUUID()},expires_at=clock_timestamp()+interval '45 seconds',
    note='正在核对身份和版本',attempts=attempts+1,revision=revision+1,changed_at=now()
    from candidate c where (t.space,t.issuer,t.id)=(c.space,c.issuer,c.id) returning t.*`
    return j
  })
}
export async function performTask(
  db: Pool,
  j: Task,
  u: Access,
  host: Connection | null,
  send: typeof fetch = fetch,
  afterCheckpoint?: (completed: number, total: number) => Promise<void>,
) {
  const s = j.space
  checkRequest(u.view.current, '/api/flow-tasks', { action: 'enqueue' })
  const { current, member } = workspaceAccess(s, u)
  async function guard(tx: DB) {
    await current(tx)
    ensure(
      u.actor.id === j.author &&
        u.identity.issuer === j.issuer &&
        u.identity.user.key === j.member &&
        j.policy === u.view.version &&
        (await currentGrant(tx, s, u)) === j.grant_id,
      '任务委托或权限已变化',
      403,
    )
    const [ok] = await tx`select id from flow_tasks where ${key(tx, j)} for update`
    ensure(ok, '任务已被接管或取消')
  }
  async function finish(tx: DB, trial: string) {
    await guard(tx)
    const [ok] =
      await tx`update flow_tasks set state='ready',completed=total,trial=${trial},input=null,checkpoint=null,note=${j.kind === 'run' ? '已按审核版本执行' : '试跑完成，等待确认'},revision=revision+1,changed_at=now(),lease=null,expires_at=null where ${key(tx, j)} returning id`
    ensure(ok, '任务已转交')
    await audit(tx, s, j.author, '后台实施完成', j.id, { kind: j.kind })
  }
  await db.begin((tx) => guard(tx))
  const link = s === pilotSpace ? host : null
  if (j.kind === 'run') {
    const [r] =
      await db`select seal,trial from composition_versions where space=${s} and issuer=${j.issuer} and id=${j.flow} and version=${j.edition} and state='published'`
    ensure(r && r.trial === j.trial, '审核版本已改变，请重新核对')
    const result = await compositions(
      db,
      s,
      u,
      { action: 'run', id: j.flow, version: j.edition, seal: r.seal, request: j.execution ?? j.id },
      link,
      guard,
    )
    ensure(result && 'state' in result && result.state === 'done', '已发布版本运行未通过，请在画布查看结果')
    await db.begin((tx) => finish(tx, j.trial!))
    return
  }
  const input = autoRequest.parse(await unlock(aad(j, 'input'), j.input))
  input.id = j.flow
  if (
    !input.files.length &&
    /^(?:帮我|请|我要|我想|做个|做一个|创建|生成|做|新建|一个|一份|自动|方案|建模|检查|巡检|任务|流程|编排|分析|优化|需求|。|\s)+$/.test(
      input.question,
    )
  )
    throw new Problem(400, '需要核对已发布本体，还是从资料建模？请说明对象和要执行的检查。')
  const saved = j.checkpoint ? ((await unlock(aad(j, 'checkpoint'), j.checkpoint)) as Checkpoint) : undefined
  await generate(db, s, u, input, link, send, hash([member, j.policy, input]), {
    guard,
    finish,
    saved,
    save: async (point, completed) => {
      const enc = await seal(aad(j, 'checkpoint'), point)
      const g = point.proposal.graph
      await db.begin(async (tx) => {
        await guard(tx)
        await tx`update flow_tasks set checkpoint=${enc},summary=${g.title},completed=${completed},total=${g.nodes.length},changed_at=now(),note=${completed ? '已验证 ' + completed + ' 个节点' : '规划已保存，准备试跑'} where ${key(tx, j)}`
      })
      await afterCheckpoint?.(completed, g.nodes.length)
    },
  })
}
export async function runTask(db: Pool, invoke: (j: Task) => Promise<void>, space?: string) {
  const j = await claimTask(db, space)
  if (!j) return false
  const timer = setInterval(
    () =>
      void db`update flow_tasks set expires_at=clock_timestamp()+interval '45 seconds' where ${key(db, j)}`.catch(
        () => {},
      ),
    10000,
  )
  try {
    await invoke(j)
  } catch (err) {
    const known = err instanceof Problem
    const question = j.kind === 'plan' && known && err.status === 400
    const note =
      known && [400, 409, 422].includes(err.status)
        ? err.message
        : known && err.status === 403
          ? '请核实当前用户权限与后台委托'
          : '执行中断，请检查服务后从断点继续'
    await db`update flow_tasks set state=${question ? 'question' : 'failed'},note=${note},revision=revision+1,lease=null,expires_at=null,changed_at=now() where ${key(db, j)}`
  } finally {
    clearInterval(timer)
  }
  return true
}
export function startFlowTasks(db: Pool, c: Connection | null) {
  let done = false,
    timer: NodeJS.Timeout | undefined
  async function pump() {
    const more = await runTask(db, (j) =>
      hostRequest.run({}, async () => performTask(db, j, await jobAccess(db, c, j.space, j), c)),
    ).catch(() => false)
    if (!done) timer = setTimeout(() => void pump(), more ? 50 : 1100)
  }
  void pump()
  return () => {
    done = true
    clearTimeout(timer)
  }
}

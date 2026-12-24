import { lstat, readFile } from 'node:fs/promises'
import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { hostRequest } from '../integrations/zhimai/session.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { jobAccess, type Access } from './access.ts'
import { audit, type Pool, type DB } from './db.ts'
import { seal } from './local-secrets.ts'
import { ensure } from './shared.ts'
import { fingerprint, assertSafe } from './implementation.ts'
import { checkRequest } from './permissions.ts'
import { mine, currentGrant } from './job-grants.ts'
import { applyJobAction, enqueue, type Job } from './studio-jobs.ts'
import { recipientKey, threadKey } from './job-outbox.ts'
import { receiveDemo } from './notice-lab.ts'
import { feishuBody } from './notify.ts'

export type DirectBot = {
  app: string
  tenant: string
  space: string
  demo: boolean
  send: (open: string, text: string, uuid: string) => Promise<{ id: string; chat: string }>
  status: () => string
  close: () => void
}
const key = z.string().min(1).max(256)
const incoming = z.object({
  app_id: key,
  tenant_key: key,
  sender: z.object({
    sender_id: z.object({ open_id: key }),
    sender_type: z.literal('user'),
    tenant_key: key.optional(),
  }),
  message: z.object({
    message_type: z.literal('text'),
    chat_type: z.literal('p2p'),
    message_id: key,
    parent_id: z.string().max(256).nullish(),
    chat_id: key,
    create_time: z.string().regex(/^\d{13}$/),
    content: z.string().max(14000),
  }),
})
const binding = (bot: DirectBot, code: string) => fingerprint([bot.app, bot.tenant, bot.space, code])
export async function issueChallenge(tx: DB, s: string, a: Access, bot: DirectBot) {
  ensure(bot.space === s, '未配置当前工作区的私聊应用', 403)
  const code = randomBytes(12).toString('hex')
  await tx`update studio_subscriptions set challenge=${binding(bot, code)},deadline=clock_timestamp()+interval '10 minutes' where ${mine(tx, s, a)}`
  return '绑定 ' + code
}
export async function receiveFeishu(db: Pool, c: Connection | null, bot: DirectBot, data: unknown) {
  const parsed = incoming.safeParse(data)
  if (!parsed.success) return false
  const { app_id, tenant_key, sender, message: m } = parsed.data
  if (
    app_id !== bot.app ||
    tenant_key !== bot.tenant ||
    (sender.tenant_key && sender.tenant_key !== bot.tenant) ||
    Math.abs(Date.now() - Number(m.create_time)) > 300000
  )
    return false
  const value = z.object({ text: z.string().trim().min(1).max(12000) }).safeParse(
    await Promise.resolve()
      .then(() => JSON.parse(m.content))
      .catch(() => null),
  )
  if (!value.success) return false
  const text = value.data.text
  const open = sender.sender_id.open_id,
    user = recipientKey(bot, open)
  const code = /^绑定 ([0-9a-f]{24})$/.exec(text)
  if (code && !m.parent_id) {
    const value = await seal('job-dm/' + user, { open, chat: m.chat_id })
    return db.begin(async (tx) => {
      const [row] =
        await tx`update studio_subscriptions set recipient=${value},recipient_hash=${user},challenge=null,deadline=null,
     direct=false,version=version+1,changed_at=clock_timestamp()
     where space=${bot.space} and challenge=${binding(bot, code[1])} and deadline>clock_timestamp() returning author`
      if (!row) return false
      await audit(tx, bot.space, row.author, '绑定任务私聊', 'feishu')
      return true
    })
  }
  if (!m.parent_id || ['发布', '提交审核', '审核通过', '发布整套配置'].includes(text)) return false
  const thread = threadKey(bot, m.chat_id, m.parent_id)
  const [d] =
    await db`select d.* from studio_deliveries d where d.space=${bot.space} and thread=${thread} and channel is null and event='question' and status='sent' and reply is null`
  if (!d) return false
  const [j] = await db<Job[]>`select * from studio_jobs where id=${d.job} and space=${bot.space}`
  if (!j?.question || j.state !== 'waiting') return false
  // Check the private recipient before any upstream identity lookup.
  const bound = async (
    tx: DB,
    lock = false,
  ) => tx`select 1 from studio_subscriptions where space=${bot.space} and issuer=${j.issuer} and member=${j.member}
   and author=${j.author} and direct and recipient_hash=${user} and version=${d.version} ${lock ? tx`for share` : tx``}`
  if (!(await bound(db)).length) return false
  const q = j.question
  if (q.kind === 'confirm' && !['确认', '确认继续'].includes(text)) return false
  assertSafe(text)
  return hostRequest.run({}, async () => {
    const a = await jobAccess(db, c, j.space, j)
    checkRequest(a.view.current, '/api/center/job-action')
    return db.begin(async (tx) => {
      const [record] =
        await tx`select * from studio_deliveries where space=${bot.space} and id=${d.id} and reply is null for update`
      if (!record || !(await bound(tx, true)).length) return false
      ensure((await currentGrant(tx, j.space, a)) === (j.grant_id ?? null), '委托已变化', 403)
      if (q.kind === 'clarify') {
        ensure(j.plan && j.revision && text.length <= 2500, '请核对答复长度')
        const [p] =
          await tx`select revision,stage from configuration_plans where space=${j.space} and id=${j.plan} for update`
        const [last] =
          await tx`select max(seq)::text seq from studio_job_events where space=${j.space} and job=${j.id}`
        ensure(p.stage === 'clarifying' && p.revision === j.revision && last.seq === d.seq, '问题已过期')
        const kind = j.kind === 'converse' ? 'converse' : 'describe'
        const next = await enqueue(
          tx,
          j.space,
          a,
          kind,
          j.engines,
          { text, id: j.plan, revision: j.revision },
          { id: j.plan, revision: j.revision },
        )
        ensure(next.job === j.id, '任务已被替代')
      } else
        await applyJobAction(tx, j.space, a, {
          id: j.id,
          seq: d.seq,
          ...(q.kind === 'confirm'
            ? { action: 'confirm' }
            : { action: 'answer', answers: text.split(/\r?\n/) }),
        })
      await tx`update studio_deliveries set reply=${threadKey(bot, m.chat_id, m.message_id)},replied_at=clock_timestamp() where space=${j.space} and id=${d.id}`
      await audit(tx, j.space, j.author, '飞书答复后台任务', j.id, { decision: q.kind, event: String(d.seq) })
      return true
    })
  })
}
// The lab has no network ingress. Only the isolated acceptance harness injects its signed-in test actor.
export function labBot(space: string): DirectBot {
  return {
    space,
    app: 'fixture',
    tenant: 'fixture',
    demo: true,
    status: () => 'lab',
    close: () => {},
    async send(open, text, uuid) {
      await receiveDemo('feishu', uuid, async (port) => {
        const res = await fetch('http://127.0.0.1:' + port + '/receive', {
          method: 'POST',
          headers: { 'idempotency-key': uuid },
          body: JSON.stringify(feishuBody(text, 'loopback')),
        })
        ensure((await res.json()).code === 0, '私聊演练失败')
      })
      return { id: 'om_' + uuid, chat: 'oc_' + open }
    },
  }
}
const config = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('lab'), space: key }),
  z.strictObject({ mode: z.literal('application'), space: key, appId: key, appSecret: key, tenantKey: key }),
])
export async function startBot(db: Pool, c: Connection | null) {
  const file = '.local/task-feishu.json'
  const info = await lstat(file).catch(() => null)
  if (!info) return
  ensure(info.isFile() && !(info.mode & 0o077) && info.size < 4096, '请将飞书应用配置文件权限设为 600')
  const cfg = config.parse(JSON.parse(await readFile(file, 'utf8')))
  if (cfg.mode === 'lab') return labBot(cfg.space)
  // A test server must never subscribe to a live application.
  if (new URL(process.env.DATABASE_URL!).pathname === '/studio_test') return
  const sdk = await import('@larksuiteoapi/node-sdk')
  const options = {
    appId: cfg.appId,
    appSecret: cfg.appSecret,
    loggerLevel: sdk.LoggerLevel.error,
    logger: { error: () => {}, warn: () => {}, info: () => {}, debug: () => {}, trace: () => {} },
  }
  const client = new sdk.Client(options)
  const ws = new sdk.WSClient(options)
  const bot: DirectBot = {
    demo: false,
    app: cfg.appId,
    tenant: cfg.tenantKey,
    space: cfg.space,
    status: () => ws.getConnectionStatus().state,
    close: () => ws.close(),
    async send(open, text, uuid) {
      const ack = await client.im.message.create({
        params: { receive_id_type: 'open_id' },
        data: { receive_id: open, msg_type: 'text', content: JSON.stringify({ text }), uuid },
      })
      const id = ack.data?.message_id,
        chat = ack.data?.chat_id
      ensure(ack.code === 0 && id && chat, '飞书应用未确认发送', 502)
      return { id, chat }
    },
  }
  const eventDispatcher = new sdk.EventDispatcher(options).register({
    'im.message.receive_v1': async (data) => {
      await receiveFeishu(db, c, bot, data).catch(() => false)
    },
  })
  void ws.start({ eventDispatcher }).catch(() => console.warn('飞书长连接暂不可用'))
  return bot
}

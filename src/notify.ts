import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { request as local } from 'node:http'
import { request as secure } from 'node:https'
import { isIPv4 } from 'node:net'
import { displayMessage, type Message, type ChannelKind } from '../examples/dispatch.ts'
import type { Pool } from './db.ts'
import { ensure } from './shared.ts'
import { address } from './feed-adapters.ts'
import { unlock } from './local-secrets.ts'
import { receiveDemo } from './notice-lab.ts'
import { destination, type Destination } from './notice-schema.ts'

function post(url: URL, ip: string, id: string, body: object, token?: string, demo = false) {
  return new Promise<string>((resolve, reject) => {
    const req = (demo ? local : secure)(
      {
        hostname: ip,
        port: demo ? Number(url.port) : 443,
        servername: isIPv4(url.hostname) ? undefined : url.hostname,
        agent: false,
        signal: AbortSignal.timeout(12000),
        method: 'POST',
        path: url.pathname + url.search,
        headers: {
          host: url.host,
          'content-type': 'application/json',
          'idempotency-key': id,
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        },
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.destroy()
          reject(Error())
          return
        }
        let data = ''
        res.setEncoding('utf8')
        res.on('error', reject)
        res.on('data', (chunk) => {
          data += chunk
          if (data.length > 32768) res.destroy(Error())
        })
        res.on('end', () => resolve(data))
      },
    )
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}
function mail(job: object) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      'python3',
      ['-I', '-B', fileURLToPath(new URL('../scripts/notice_mail.py', import.meta.url))],
      {
        stdio: ['pipe', 'pipe', 'ignore'],
        timeout: 18000,
      },
    )
    let answer = ''
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.stdout.on('data', (d) => (answer += d))
    child.on('close', (code) => (code === 0 && answer.trim() === 'accepted' ? resolve() : reject(Error())))
    child.stdin.end(JSON.stringify(job))
  })
}
export function feishuBody(message: string, secret?: string) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  return {
    msg_type: 'text',
    content: { text: message },
    ...(secret ? { timestamp, sign: createHmac('sha256', timestamp + '\n' + secret).digest('base64') } : {}),
  }
}
type Delivery = {
  id: string
  channel: string
  demo: boolean
  kind: ChannelKind
  sealed: string | null
  payload: Message
}
export async function deliver(job: Delivery) {
  const { payload } = job
  return sendNotice(job, payload.subject + ' · ' + payload.ticket, displayMessage(payload), payload)
}
export async function sendNotice(
  job: Omit<Delivery, 'payload'>,
  subject: string,
  body: string,
  payload: object,
) {
  const { id, kind, demo } = job
  const route: Destination | undefined = demo
    ? undefined
    : destination.parse(await unlock('notice/' + job.channel, job.sealed))
  ensure(demo || route?.kind === kind, '渠道不匹配')
  const send = async (port?: number) => {
    if (kind === 'email') {
      const config =
        route?.kind === 'email'
          ? route
          : { host: '127.0.0.1', port, from: 'studio@example.invalid', to: ['receiver@example.invalid'] }
      await mail({
        config,
        ip: demo ? '127.0.0.1' : await address(config.host),
        demo,
        id,
        subject,
        body,
      })
      return
    }
    const url = new URL(route && route.kind !== 'email' ? route.url : 'http://127.0.0.1:' + port + '/receive')
    const ip = demo ? '127.0.0.1' : await address(url.hostname)
    if (kind === 'feishu') {
      const json = await post(
        url,
        ip,
        id,
        feishuBody(body, route?.kind === 'feishu' ? route.secret : 'loopback'),
        undefined,
        demo,
      )
      const ack = JSON.parse(json)
      ensure((ack.code ?? ack.StatusCode) === 0, '飞书未接受')
    } else
      await post(
        url,
        ip,
        id,
        { id, ...payload, message: body },
        route?.kind === 'webhook' ? route.token : undefined,
        demo,
      )
  }
  if (demo) await receiveDemo(kind, id, send)
  else await send()
  return (
    (demo ? '本机演练 · ' : '') +
    { email: 'SMTP 已接受', feishu: '飞书接口返回成功', webhook: 'HTTP 2xx' }[kind]
  )
}

// A lease never holds a transaction open across network I/O. A replay keeps the original delivery ID.
async function sendOne(db: Pool, transport: typeof deliver) {
  const claim = randomUUID()
  const job = await db.begin(async (tx) => {
    const [r] = await tx`select q.*,c.sealed,c.demo,c.kind,c.enabled from notice_queue q
 join notice_channels c on (c.space,c.id)=(q.space,q.channel)
 where q.due_at<=now() and q.status in ('queued','sending')
 order by q.due_at,q.created_at limit 1 for update of q skip locked`
    if (!r) return
    if (r.status === 'sending')
      await tx`update notice_attempts set state='expired',message='发送超时，结果未知'
 where space=${r.space} and notice=${r.id} and attempt=${r.attempts}`
    if (!r.enabled || r.cycle >= 3) {
      await tx`update notice_queue set status='failed',due_at=null,claim=null,last_error=${r.enabled ? '发送超时，结果未知' : '渠道已暂停，启用后可重新投递'} where space=${r.space} and id=${r.id}`
      return
    }
    await tx`update notice_queue set status='sending',attempts=attempts+1,cycle=cycle+1,claim=${claim},due_at=now()+interval '45 seconds'
 where space=${r.space} and id=${r.id}`
    await tx`insert into notice_attempts(space,notice,attempt,state,message) values(${r.space},${r.id},${r.attempts + 1},'sending','发送中')`
    return r
  })
  if (!job) return
  const receipt = await transport(job as Delivery).catch(() => null)
  const error = receipt ? null : '未获接收确认，请核对网络、地址和授权'
  const retry = !receipt && job.cycle < 2
  await db.begin(async (tx) => {
    const updated =
      await tx`update notice_queue set status=case when status='canceled' and ${!receipt} then 'canceled' else ${receipt ? 'sent' : retry ? 'queued' : 'failed'} end,
 due_at=case when ${retry} and status<>'canceled' then now()+make_interval(mins=>${job.cycle === 0 ? 1 : 5}) end,
 claim=null,receipt=${receipt},last_error=case when status='canceled' and ${!receipt} then last_error else ${error} end,sent_at=case when ${!!receipt} then now() end
 where space=${job.space} and id=${job.id} and claim=${claim} returning id`
    if (updated.length)
      await tx`update notice_attempts set state=${receipt ? 'sent' : 'failed'},message=${receipt ?? error}
 where space=${job.space} and notice=${job.id} and attempt=${job.attempts + 1}`
  })
}
export async function sendDue(db: Pool, transport = deliver) {
  await Promise.all(Array.from({ length: 6 }, () => sendOne(db, transport)))
}

import { BlockList, isIPv4 } from 'node:net'
import { Resolver } from 'node:dns/promises'
import { request as secure } from 'node:https'
import { request as loopback } from 'node:http'
import { readFile } from 'node:fs/promises'
import postgres from 'postgres'
import type { Access, FeedConfig } from '../examples/feeds.ts'
import { ensure, Problem } from './shared.ts'
import type { Pool } from './db.ts'
import { columns, equality, materialize, validateFeed, valueAt, type Raw } from './feed-schema.ts'
import { withLab } from './feed-lab.ts'

const reserved = new BlockList()
for (const range of [
  '0.0.0.0/8',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '100.64.0.0/10',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
]) {
  const [ip, bits] = range.split('/')
  reserved.addSubnet(ip, Number(bits))
}
const privateNet = new BlockList()
privateNet.addSubnet('10.0.0.0', 8)
privateNet.addSubnet('172.16.0.0', 12)
privateNet.addSubnet('192.168.0.0', 16)
export function allowedAddress(ip: string, privateHosts: string[] = []) {
  return isIPv4(ip) && !reserved.check(ip) && (!privateNet.check(ip) || privateHosts.includes(ip))
}
export async function address(host: string) {
  const resolver = new Resolver({ timeout: 2400, tries: 2 })
  const ips = isIPv4(host) ? [host] : await resolver.resolve4(host)
  // Private networks require an explicit host/IP pair provided by the machine operator.
  let allowed: string[] = []
  if (ips.some((ip) => privateNet.check(ip))) {
    const file = await readFile('.local/verification-network.txt', 'utf8').catch(() => '')
    allowed = ips.filter((ip) => file.split(/\r?\n/).some((s) => s.trim() === host + ' ' + ip))
  }
  ensure(
    ips.length > 0 && ips.every((ip) => allowedAddress(ip, allowed)),
    '目标地址未获许可，请确认服务地址和内网白名单',
    400,
  )
  return ips[0]
}
export type RequestJSON = (url: URL, token?: string, body?: unknown) => Promise<Raw>
function client(lab?: string): RequestJSON {
  const signal = AbortSignal.timeout(20000)
  let total = 0
  return async (url, token, body) => {
    ensure(lab ? url.origin === lab : url.protocol === 'https:' && !url.port, '不允许访问此地址', 400)
    const ip = lab ? '127.0.0.1' : await address(url.hostname)
    return new Promise((resolve, reject) => {
      const request = lab ? loopback : secure
      const req = request(
        {
          hostname: ip,
          port: lab ? Number(url.port) : 443,
          servername: isIPv4(url.hostname) ? undefined : url.hostname,
          agent: false,
          signal,
          method: body ? 'POST' : 'GET',
          path: url.pathname + url.search,
          headers: {
            host: url.host,
            accept: 'application/json',
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...(token ? { authorization: 'Bearer ' + token } : {}),
          },
        },
        (res) => {
          const code = res.statusCode ?? 0
          if (code < 200 || code >= 300) {
            res.destroy()
            reject(new Problem(400, '查询服务返回 HTTP ' + code + '，请检查地址和访问权限'))
            return
          }
          const parts: Buffer[] = []
          res.on('error', reject)
          res.on('data', (b: Buffer) => {
            total += b.length
            if (total > 2_000_000) {
              res.destroy()
              reject(new Problem(400, '响应超过 2 MB，请增加查询条件'))
            } else parts.push(b)
          })
          res.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(parts).toString('utf8')))
            } catch {
              reject(new Problem(400, '响应不是有效 JSON'))
            }
          })
        },
      )
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    })
  }
}
export async function fetchRows(f: FeedConfig, access: Access, get: RequestJSON, lab?: string) {
  const base = lab ?? 'https://open.feishu.cn'
  const fs = f.kind === 'feishu'
  let token = access.secret
  if (fs) {
    const data = await get(new URL(base + '/open-apis/auth/v3/tenant_access_token/internal'), undefined, {
      app_id: lab ? 'cli_lab' : access.user,
      app_secret: lab ? 'demo' : access.secret,
    })
    ensure(
      data?.code === 0 && typeof data.tenant_access_token === 'string' && data.tenant_access_token,
      '飞书授权失败，请检查应用 ID 和密钥',
      400,
    )
    token = data.tenant_access_token
  }
  const all: Raw[] = []
  const seen = new Set<string>()
  const conditions = equality(f)
  let cursor = ''
  for (let i = 0; i < 25; i++) {
    const url = fs
      ? new URL(
          base +
            '/open-apis/bitable/v1/apps/' +
            (lab ? 'demo' : access.app) +
            '/tables/' +
            (lab ? 'tblHaohu' : f.table) +
            '/records/search',
        )
      : new URL(lab ? lab + '/v1/dispatch' : f.endpoint)
    let body
    if (fs) {
      url.searchParams.set('page_size', '100')
      body = {
        field_names: columns(f),
        ...(conditions.length
          ? {
              filter: {
                conjunction: 'and',
                conditions: conditions.map((c) => ({ field_name: c.field, operator: 'is', value: [c.value] })),
              },
            }
          : {}),
      }
    } else for (const c of conditions) url.searchParams.set(c.field, c.value)
    if (cursor) url.searchParams.set(fs ? 'page_token' : f.cursorParam, cursor)
    const result = await get(url, token, body)
    if (fs) ensure(result?.code === 0, '飞书查询失败，请检查数据表、字段和应用只读权限', 400)
    const items = valueAt(result, fs ? 'data.items' : f.path)
    ensure(
      Array.isArray(items) && items.every((r) => r && typeof r === 'object' && !Array.isArray(r)),
      '未找到记录数组，请检查数据路径',
      400,
    )
    all.push(...items.map((r) => (fs ? r.fields : r)))
    ensure(all.length <= 500, '超过 500 行，请增加查询条件', 400)
    const more = valueAt(result, 'data.has_more') ?? valueAt(result, 'has_more')
    const next = fs
      ? more
        ? valueAt(result, 'data.page_token')
        : undefined
      : f.cursor
        ? valueAt(result, f.cursor)
        : undefined
    if (next == null || next === '') {
      ensure(!more, '响应仍有下一页，请检查翻页字段', 400)
      return all
    }
    ensure(
      (typeof next === 'string' || typeof next === 'number') &&
        !seen.has(String(next)) &&
        String(next).length < 4096,
      '翻页游标异常，未使用部分数据',
      400,
    )
    cursor = String(next)
    seen.add(cursor)
  }
  throw new Problem(400, '查询超过 25 页，请缩小范围')
}
async function pgRows(db: Pool, node: string, f: FeedConfig, a: Access) {
  const external = f.demo
    ? null
    : postgres({
        host: await address(f.host),
        port: f.port,
        database: f.database,
        username: a.user,
        password: a.secret,
        max: 1,
        prepare: false,
        fetch_types: false,
        connect_timeout: 5,
        ssl: { servername: f.host, rejectUnauthorized: true },
      })
  const pool = external ?? db
  try {
    return await pool.begin('read only', async (tx) => {
      await tx`set local statement_timeout='6500ms'`
      const keys = columns(f)
      // The lab exposes only its synthetic columns. Real connections use the same read-only projection.
      const from = external
        ? tx`${tx(f.schema)}.${tx(f.table)}`
        : tx`(
        select company, payload->>'order_line' as order_line, payload->>'channel' as channel,
        payload->>'issuer' as issuer,payload->>'state' as state,payload->>'sha256' as sha256,
        payload->>'parcel_id' as parcel_id,payload->>'tracking_no' as tracking_no,
        payload->>'揽收扫描单' as "揽收扫描单",payload->>'运单匹配' as "运单匹配",
        payload->>'订单行号' as "订单行号",payload->>'支付单号' as "支付单号",payload->>'退款单号' as "退款单号",
        payload->>'支付回执号' as "支付回执号",payload->>'对账批次' as "对账批次",payload->>'refunded' as refunded,payload->>'到账状态' as "到账状态",
        payload->>'分摊单号' as "分摊单号",payload->>'分摊底稿编号' as "分摊底稿编号",payload->>'allocation_doc' as allocation_doc,
        payload->>'变动费用' as "变动费用",payload->>'未分摊金额' as "未分摊金额",payload->>'revision' as revision,payload->>'是否暂估' as "是否暂估"
        from proof_demo_receipts where coalesce(payload->>'_node','O09')=${node}) as demo`
      const where = equality(f).reduce((prev, c) => tx`${prev} and ${tx(c.field)}::text=${c.value}`, tx`true`)
      return (await tx`select ${tx(keys)} from ${from} where ${where} limit 501`) as Raw[]
    })
  } finally {
    if (external) await external.end({ timeout: 1 })
  }
}
export async function pull(db: Pool, node: string, config: unknown, credentials: unknown) {
  const { feedSchema, accessSchema } = await import('./feed-schema.ts')
  const f = feedSchema.parse(config)
  const a = accessSchema.parse(credentials)
  validateFeed(f, a)
  try {
    const rows =
      f.kind === 'postgres'
        ? await pgRows(db, node, f, a)
        : f.demo
          ? await withLab(node, (base) => fetchRows(f, a, client(base), base))
          : await fetchRows(f, a, client())
    return materialize(node, f, rows)
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem(
      400,
      f.kind === 'postgres'
        ? '数据库读取失败，请核对 TLS、账号、表名及列权限'
        : '连接或查询失败，请核对地址、凭据和网络',
    )
  }
}

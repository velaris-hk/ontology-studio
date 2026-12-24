// Deterministic issuer fixtures. Only public synthetic files are served. Never proxy user URLs.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { parse } from 'csv-parse/sync'
import { labels } from '../examples/feeds.ts'
import type { Pool } from './db.ts'
import { ledger } from './recognition.ts'
import type { Raw } from './feed-schema.ts'

export async function sampleRows(node: string) {
  let data: Raw[]
  if (node === 'R12' || node === 'O04') {
    const content = await readFile(new URL('../examples/verification/' + node + '.csv', import.meta.url))
    data = parse(content, { bom: true, columns: true })
  } else {
    data = (await ledger())
      .filter((t) => t.node === node)
      .map((t) => ({
        所属订单: t.scenario,
        入口: t.entry,
        签发方: t.issuer,
        状态: t.status,
        SHA256: t.sha256,
        ...t.fields,
      }))
  }
  return data.map((r) =>
    Object.fromEntries([['company', '皓湖电商'], ...Object.entries(r).map(([k, v]) => [labels[k] ?? k, v])]),
  ) as Raw[]
}
export async function seedReceipts(db: Pool) {
  const rows = (
    await Promise.all(
      ['O04', 'O09', 'R12'].map(async (node) =>
        (await sampleRows(node)).map((r) => ({ ...r, _node: node }) as Raw),
      ),
    )
  ).flat()
  await db.begin(async (tx) => {
    for (const r of rows)
      await tx`insert into proof_demo_receipts(receipt_key,company,payload) values(${String(r.sha256)},'皓湖电商',${tx.json(r as Record<string, string>)}) on conflict do nothing`
  })
}

export async function withLab<T>(node: string, fn: (base: string) => Promise<T>) {
  const rows = await sampleRows(node)
  const app = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, 'http://127.0.0.1')
      let body = ''
      for await (const buf of req) {
        body += buf
        if (body.length > 16000) throw Error()
      }
      const payload = body ? JSON.parse(body) : {}
      const send = (v: unknown) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(v))
      }
      if (
        url.pathname === '/open-apis/auth/v3/tenant_access_token/internal' &&
        payload.app_id === 'cli_lab' &&
        payload.app_secret === 'demo'
      )
        return send({ code: 0, tenant_access_token: 'lab-only' })
      const feishu = url.pathname === '/open-apis/bitable/v1/apps/demo/tables/tblHaohu/records/search'
      if (
        feishu
          ? req.headers.authorization !== 'Bearer lab-only' || req.method !== 'POST'
          : url.pathname !== '/v1/dispatch' || req.method !== 'GET'
      ) {
        res.writeHead(403)
        res.end()
        return
      }
      const filters: [string, string][] = feishu
        ? (payload.filter?.conditions ?? []).map((r: { field_name: string; value: string[] }) => [
            r.field_name,
            r.value[0],
          ])
        : [...url.searchParams].filter(([k]) => k !== 'cursor')
      const filtered = rows.filter((row) => filters.every(([k, v]) => String(row[k]) === v))
      const offset = Number(url.searchParams.get(feishu ? 'page_token' : 'cursor') ?? 0)
      const items = filtered.slice(offset, offset + 2)
      const next = offset + 2 < filtered.length ? String(offset + 2) : undefined
      if (feishu)
        return send({
          code: 0,
          data: {
            has_more: !!next,
            page_token: next,
            items: items.map((row) => ({
              fields: Object.fromEntries(
                payload.field_names.map((k: string) => [k, [{ type: 'text', text: row[k] }]]),
              ),
            })),
          },
        })
      send({ data: { items, next } })
    } catch {
      res.writeHead(400)
      res.end()
    }
  })
  const port = await new Promise<number>((ok, fail) => {
    app.once('error', fail)
    app.listen(0, '127.0.0.1', () => {
      const addr = app.address()
      if (addr && typeof addr === 'object') ok(addr.port)
    })
  })
  try {
    return await fn('http://127.0.0.1:' + port)
  } finally {
    app.close()
    app.closeAllConnections()
  }
}

import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { builtins } from './builtins.ts'
import { ensure, Problem } from '../src/shared.ts'

const plugin = builtins.get(process.argv[2])
const secret = process.env.MODULE_TOKEN
ensure(plugin && secret && secret.length >= 24, '需要模块标识与至少 24 字符的 MODULE_TOKEN')
const { manifest, run } = plugin
const expected = Buffer.from('Bearer ' + secret)
const server = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  try {
    if (req.url === '/health' && req.method === 'GET') return res.end('{"ok":true}')
    const bearer = Buffer.from(req.headers.authorization || '')
    ensure(bearer.length === expected.length && timingSafeEqual(expected, bearer), '未授权', 401)
    if (req.method === 'GET' && req.url === '/manifest') return res.end(JSON.stringify(manifest))
    ensure(req.method === 'POST' && req.url === '/invoke', '未知入口', 404)
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of req) {
      bytes += chunk.length
      ensure(bytes <= 3000000, '请求过大', 413)
      chunks.push(chunk)
    }
    const value = run(JSON.parse(Buffer.concat(chunks).toString()))
    res.end(JSON.stringify({ manifest, value }))
  } catch (e) {
    res.statusCode = e instanceof Problem ? e.status : 400
    res.end(JSON.stringify({ error: '模块未接受输入' }))
  }
})
server.requestTimeout = 15000
server.listen(Number(process.env.MODULE_PORT ?? 4010), process.env.MODULE_HOST ?? '127.0.0.1', () => {
  const addr = server.address()
  if (typeof addr === 'object' && addr) console.log(JSON.stringify({ id: manifest.id, port: addr.port }))
})

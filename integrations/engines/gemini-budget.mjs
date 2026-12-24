// Optional container-only transport for 97api. No host port, no stored credential.
// Gemini counts internal reasoning against short completion limits, including the title probe.
import { createServer } from 'node:http'
import { once } from 'node:events'

const server = createServer(async (req, res) => {
  try {
    const auth = req.headers.authorization
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || !auth?.startsWith('Bearer '))
      return res.writeHead(404).end()
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 8 * 1024 * 1024) return res.writeHead(413).end()
      chunks.push(chunk)
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!['gemini-4-neon', 'gemini-4-hydrogen'].includes(body.model)) return res.writeHead(403).end()
    for (const key of ['max_completion_tokens', 'max_tokens']) {
      if (Number.isInteger(body[key])) body[key] = Math.max(4096, body[key])
    }
    body.reasoning_effort = 'none'
    const start = Date.now()
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    res.on('error', () => controller.abort())
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(270000)])
    const result = await fetch('https://www.97api.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: auth },
      redirect: 'error',
      signal,
      body: JSON.stringify(body),
    })
    res.writeHead(result.status, { 'content-type': result.headers.get('content-type') || 'application/json' })
    if (result.body) {
      for await (const chunk of result.body) {
        if (!res.write(chunk)) await once(res, 'drain', { signal })
      }
    }
    res.end()
    console.info('chat', result.status, Date.now() - start)
  } catch {
    if (!res.headersSent) res.writeHead(502)
    res.end()
  }
})
server.listen(8080, '0.0.0.0')

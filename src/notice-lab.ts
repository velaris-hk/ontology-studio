import { createServer } from 'node:http'
import { createServer as smtp, type Server } from 'node:net'
import { ensure } from './shared.ts'
import type { ChannelKind } from '../examples/dispatch.ts'

// Disposable loopback sinks exercise the same protocol clients as configured channels.
export async function receiveDemo(kind: ChannelKind, id: string, send: (port: number) => Promise<void>) {
  let accepted = false
  const server: Server =
    kind === 'email'
      ? smtp((socket) => {
          socket.setTimeout(12000, () => socket.destroy())
          socket.on('error', () => socket.destroy())
          socket.write('220 local sink ready\r\n')
          let data = '',
            message = false,
            lines = ''
          socket.on('data', (chunk) => {
            data += chunk.toString()
            while (data.includes('\r\n')) {
              const split = data.indexOf('\r\n'),
                line = data.slice(0, split)
              data = data.slice(split + 2)
              if (message) {
                if (line !== '.') {
                  lines += line + '\n'
                  continue
                }
                message = false
                accepted =
                  lines.includes(id + '@ontology-studio.local') &&
                  lines.includes('Subject:') &&
                  lines.includes('receiver@example.invalid')
                socket.write(accepted ? '250 accepted\r\n' : '554 rejected\r\n')
              } else if (line.toUpperCase() === 'DATA') {
                message = true
                socket.write('354 continue\r\n')
              } else if (line.toUpperCase() === 'QUIT') socket.end('221 bye\r\n')
              else socket.write('250 OK\r\n')
            }
          })
        })
      : createServer(async (req, res) => {
          try {
            let text = ''
            for await (const chunk of req) text += chunk
            const payload = JSON.parse(text)
            accepted =
              req.method === 'POST' &&
              req.headers['idempotency-key'] === id &&
              (kind === 'feishu'
                ? payload.msg_type === 'text' &&
                  !!payload.content?.text &&
                  !!payload.timestamp &&
                  !!payload.sign
                : payload.id === id && !!payload.message && !!payload.event)
            res.writeHead(accepted ? 200 : 400, { 'content-type': 'application/json' })
            res.end(JSON.stringify(kind === 'feishu' ? { code: accepted ? 0 : 1 } : { ok: accepted }))
          } catch {
            res.writeHead(400).end()
          }
        })
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const a = server.address()
      if (a && typeof a === 'object') resolve(a.port)
    })
  })
  try {
    await send(port)
    ensure(accepted, '演练接收端未确认')
  } finally {
    server.close()
  }
}

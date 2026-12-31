import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { ensure } from '../src/shared.ts'

export function sandboxMode() {
  const image = process.env.STUDIO_SANDBOX_IMAGE
  if (image === undefined && process.env.STUDIO_REQUIRE_CONTAINER !== '1') return 'thread'
  return /^(?:[a-z0-9][a-z0-9./:_-]{0,190}@)?sha256:[a-f0-9]{64}$/.test(image ?? '') ? 'container' : 'blocked'
}

// A pinned identifier alone does not establish a usable engine. Inspect the
// preloaded image without pulling it or starting a container. No fallback.
export async function sandboxReadiness(timeout = 1500) {
  const mode = sandboxMode()
  if (mode === 'thread') return { mode, ready: true } as const
  if (mode === 'blocked') return { mode, ready: false, reason: 'fixed-image-required' } as const
  try {
    const result = await promisify(execFile)('docker', [
      'image', 'inspect', '--format', '{{.Id}}', process.env.STUDIO_SANDBOX_IMAGE!,
    ], { timeout, maxBuffer: 4096 })
    const ready = /^sha256:[a-f0-9]{64}$/.test(result.stdout.trim())
    return { mode, ready, ...(ready ? {} : { reason: 'runtime-or-image-unavailable' }) } as const
  } catch {
    return { mode, ready: false, reason: 'runtime-or-image-unavailable' } as const
  }
}

// The service operator selects a preloaded image. Nothing from the partner manifest becomes a CLI option.
export function sandboxFlags(name: string) {
  return [
    '--name',
    name,
    '--rm',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--user=65532:65532',
    '--pids-limit=32',
    '--memory=192m',
    '--memory-swap=192m',
    '--cpus=0.5',
    '--ulimit=nofile=64:64',
    '--log-driver=none',
    '-i',
  ]
}

export async function inContainer(input: object, timeout: number) {
  ensure(sandboxMode() === 'container', '容器沙箱未配置固定镜像', 503)
  const started = Date.now()
  const ready = await sandboxReadiness(Math.max(1, Math.min(1500, timeout)))
  ensure(ready.ready, '容器运行环境或固定镜像不可用；本次执行已阻止', 503)
  const remaining = timeout - (Date.now() - started)
  ensure(remaining > 0, '容器执行超时', 503)
  const data = JSON.stringify(input)
  ensure(Buffer.byteLength(data) <= 3200000, '沙箱输入超过上限', 413)
  const name = 'studio-counter-' + randomUUID()
  const child = spawn('docker', ['run', ...sandboxFlags(name), process.env.STUDIO_SANDBOX_IMAGE!], {
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const fail = () => reject(new Error('isolated container failed'))
      let bytes = 0
      const output: Buffer[] = []
      timer = setTimeout(fail, remaining)
      child.once('error', fail)
      child.stdin.on('error', fail)
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > 65536) fail()
        else output.push(chunk)
      })
      child.once('close', (code) => {
        if (code !== 0) return fail()
        try {
          resolve(JSON.parse(Buffer.concat(output).toString('utf8')))
        } catch {
          fail()
        }
      })
      child.stdin.end(data)
    })
  } catch (error) {
    child.kill('SIGKILL')
    await promisify(execFile)('docker', ['rm', '-f', name], { timeout: 5000 }).catch(() => {})
    throw error
  } finally {
    clearTimeout(timer)
  }
}

import { test } from 'node:test'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { sandboxFlags, sandboxMode, inContainer } from '../modules/sandbox.ts'
import { isolated } from '../modules/metric-runner.ts'
import { evaluate } from '../modules/market.ts'
const image = process.env.STUDIO_SANDBOX_IMAGE!
const docker = async (...args: string[]) =>
  (await promisify(execFile)('docker', args, { timeout: 15000 })).stdout.trim()
const graph = {
  definition: {
    types: [
      {
        key: 'asset',
        label: '设备',
        fields: [{ key: 'part', label: '部件', type: 'string' as const, required: true }],
      },
    ],
    links: [],
  },
  nodes: [],
  edges: [],
  cases: [],
}
test('a pinned counter handles stdin only and matches the verified report', async () => {
  assert.equal(sandboxMode(), 'container')
  assert.deepEqual(await isolated(['fields', 'missing'], graph, 12000), evaluate(['fields', 'missing'], graph))
  await assert.rejects(inContainer({ metrics: ['other'], graph }, 12000))
})
test('inspect the live sandbox while stdin is open', async (t) => {
  const name = 'studio-counter-' + randomUUID()
  const child = spawn('docker', ['run', ...sandboxFlags(name), image])
  t.after(async () => {
    child.stdin.end()
    await docker('rm', '-f', name).catch(() => {})
    child.kill()
  })
  let config
  for (let i = 0; i < 24; i++) {
    await wait(200)
    const info = await docker('inspect', name).catch(() => '[]')
    config = JSON.parse(info)[0]
    if (config?.State.Running) break
  }
  assert.ok(config?.State.Running)
  const h = config.HostConfig
  assert.equal(h.NetworkMode, 'none')
  assert.equal(h.ReadonlyRootfs, true)
  assert.equal(config.Config.User, '65532:65532')
  assert.deepEqual(config.Mounts, [])
  assert.deepEqual(h.CapDrop, ['ALL'])
  assert.ok(h.SecurityOpt.some((v: string) => v.includes('no-new-privileges')))
  assert.equal(h.Memory, 192 * 1024 * 1024)
  assert.equal(h.MemorySwap, h.Memory)
  assert.equal(h.PidsLimit, 32)
  assert.equal(h.NanoCpus, 500000000)
  assert.equal(h.AutoRemove, true)
})
test('deadline cannot silently downgrade to in-process evaluation or leave a running counter', async () => {
  const list = () => docker('ps', '-aq', '--filter', 'name=studio-counter-')
  const old = await list()
  await assert.rejects(isolated(['fields'], graph, 10))
  await wait(1200)
  assert.equal(await list(), old)
  process.env.STUDIO_SANDBOX_IMAGE = 'untrusted:latest'
  try {
    await assert.rejects(isolated(['fields'], graph, 12000), /固定镜像/)
  } finally {
    process.env.STUDIO_SANDBOX_IMAGE = image
  }
})

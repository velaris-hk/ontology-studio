// Run the downloadable tool outside the checkout, against a disposable local Studio.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdtemp, copyFile, readFile, writeFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { pool } from '../src/db.ts'

const url = new URL(process.env.DATABASE_URL)
assert.equal(url.hostname, '127.0.0.1')
assert.equal(url.pathname, '/studio_test')
const db = pool()
const schema = 'market_cli_' + randomUUID().replaceAll('-', '')
const dir = await mkdtemp(join(tmpdir(), 'market-cli-'))
const env = { PATH: process.env.PATH, HOME: dir }
const cli = async (...args) =>
  (
    await promisify(execFile)(process.execPath, ['tool.mjs', ...args], { cwd: dir, env, timeout: 35000 })
  ).stdout.trim()
let child
try {
  await db`create schema ${db(schema)}`
  url.searchParams.set('options', '-c search_path=' + schema)
  await copyFile('dist/market-publish.mjs', join(dir, 'tool.mjs'))
  await cli('init', 'vendor')
  const key = 'vendor/signing.pem'
  assert.equal((await stat(join(dir, key))).mode & 0o077, 0)
  const trust = join(dir, 'publishers.json')
  await writeFile(
    trust,
    JSON.stringify([JSON.parse(await readFile(join(dir, 'vendor/publisher.json'), 'utf8'))]),
  )
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  child = spawn(process.execPath, ['src/server.ts'], {
    env: {
      ...env,
      PORT: String(port),
      LOCAL_STUDIO: '1',
      STUDIO_MARKET: trust,
      STUDIO_APP_DIR: dir,
      STUDIO_STARTER: 'empty',
      DATABASE_URL: url.href,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Test Studio unavailable')), 15000)
    child.once('exit', () => {
      clearTimeout(timer)
      reject(Error('Test Studio exited'))
    })
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(origin)) {
        clearTimeout(timer)
        resolve()
      }
    })
  })
  for (const v of ['1.0.0', '1.1.0'])
    for (const kind of ['module', 'solution']) {
      const file = 'vendor/' + kind + '-' + v + '.json',
        signed = file + '.signed'
      const digest = await cli('validate', file)
      assert.equal(await cli('sign', file, key, signed), digest)
      const receipt = JSON.parse(await cli('sandbox', signed, origin))
      assert.equal(receipt.digest, digest)
      assert.ok(receipt.tests.length > 1)
      assert.equal(await cli('publish', signed, origin), v + ' ' + digest)
    }
  const [row] = await db`select count(*)::int as n from ${db(schema)}.market_releases`
  assert.equal(row.n, 4)
  console.log(
    'PASS standalone partner CLI signed and published two modules and two solutions to isolated Studio',
  )
} finally {
  if (child && child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  await db`drop schema if exists ${db(schema)} cascade`
  await db.end()
  await rm(dir, { recursive: true, force: true })
}

import { build } from 'esbuild'
import { mkdir, copyFile, mkdtemp, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Use an empty build context even if dist contains local artifacts.
const dir = await mkdtemp(join(tmpdir(), 'studio-sandbox-'))
await build({
  entryPoints: ['modules/container-entry.ts'],
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  bundle: true,
  minify: true,
  outfile: join(dir, 'counter.cjs'),
})
await copyFile('node_modules/zod/LICENSE', join(dir, 'ZOD-LICENSE'))
await copyFile('modules/sandbox.Dockerfile', join(dir, 'Dockerfile'))
if (process.argv.includes('--bundle')) {
  await mkdir('dist/sandbox', { recursive: true })
  for (const f of ['Dockerfile', 'counter.cjs', 'ZOD-LICENSE'])
    await copyFile(join(dir, f), join('dist/sandbox', f))
} else {
  const id = join(tmpdir(), 'studio-' + crypto.randomUUID() + '.iid')
  execFileSync('docker', ['build', '--network=none', '--iidfile', id, dir], { stdio: ['ignore', 2, 2] })
  const digest = (await readFile(id, 'utf8')).trim()
  if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw Error('Docker image ID unavailable')
  console.log(digest)
}

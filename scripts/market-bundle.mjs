import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'

const notice = await readFile('node_modules/zod/LICENSE', 'utf8')
await build({
  entryPoints: ['scripts/market-publish.mjs'],
  outfile: 'dist/market-publish.mjs',
  bundle: true,
  minify: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: { js: '/* Zod\n' + notice + '*/' },
})

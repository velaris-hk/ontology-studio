import { build } from 'esbuild'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { builtins } from '../modules/builtins.ts'

const dir = 'dist/modules'
const zodNotice = await readFile('node_modules/zod/LICENSE', 'utf8')
await mkdir(dir, { recursive: true })
for (const [id, { manifest }] of builtins) {
  const name = dir + '/' + id + '-' + manifest.version
  // Bind one implementation per artifact. No database, Studio server or workspace files.
  await build({
    entryPoints: ['modules/serve.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    banner: { js: '/* Zod\n' + zodNotice + '*/\nprocess.argv[2] = ' + JSON.stringify(id) + ';' },
    outfile: name + '.mjs',
    minify: true,
  })
  await writeFile(name + '.json', JSON.stringify(manifest, null, 2) + '\n')
  console.log(name + '.mjs')
}

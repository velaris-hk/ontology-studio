import { build } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'
await mkdir('dist', { recursive: true })
await build({
  entryPoints: ['web/main.tsx'],
  bundle: true,
  minify: true,
  outdir: 'dist',
  target: 'es2022',
  platform: 'browser',
  jsx: 'automatic',
  jsxImportSource: 'studio-ui',
  alias: { 'studio-ui/jsx-runtime': './web/i18n/jsx-runtime.ts' },
  define: { 'process.env.NODE_ENV': '"production"' },
})
for (const file of ['index.html', 'icon.svg']) await copyFile('web/' + file, 'dist/' + file)

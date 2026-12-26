// Use only shipped declarations. Never export workspace graphs or operator registrations here.
import { mkdir, writeFile } from 'node:fs/promises'
import { recipe } from '../modules/flow.ts'
import { diagram } from '../src/capabilities.ts'
const dir = 'dist/flows'
await mkdir(dir, { recursive: true })
for (const [name, source, pack] of [
  ['shop', 'pack', 'haohu'],
  ['plant', 'pack', 'changqing'],
  ['materials', 'upload'],
  ['inspection', 'workspace'],
  ['receipts', 'pair'],
]) {
  const path = dir + '/' + name + '.flow.json'
  await writeFile(path, JSON.stringify(diagram.parse(recipe(source, pack)), null, 2) + '\n')
  console.log(path)
}

import { mkdir, writeFile } from 'node:fs/promises'
import { catalog } from '../solutions/catalog.ts'
const dir = 'dist/solutions'
const packs = await catalog(null, true)
await mkdir(dir, { recursive: true })
for (const pack of packs) {
  const path = dir + '/' + pack.id + '-' + pack.version + '.json'
  await writeFile(path, JSON.stringify([pack], null, 2) + '\n')
  console.log(path)
}

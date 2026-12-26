import { readFile } from 'node:fs/promises'
import { solution, verify, type Solution } from '../modules/contract.ts'
import { ensure } from '../src/shared.ts'
import { haohu } from './haohu/index.ts'
import { changqing } from './changqing/index.ts'

// Operator-supplied packages are data only. No paths or JavaScript from workspace users.
export async function catalog(
  file: string | null | undefined = process.env.STUDIO_SOLUTIONS,
  embedded = process.env.STUDIO_BUILTIN_SOLUTIONS !== 'off',
) {
  const list: Solution[] = embedded ? [haohu, changqing] : []
  if (file)
    list.push(
      ...solution
        .array()
        .max(30)
        .parse(JSON.parse(await readFile(file, 'utf8'))),
    )
  const unique = new Set()
  return list.map((item) => {
    const pack = solution.parse(item)
    ensure(!unique.has(pack.id), '行业包标识重复')
    unique.add(pack.id)
    verify(pack.blueprint)
    return pack
  })
}

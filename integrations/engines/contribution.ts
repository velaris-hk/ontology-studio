import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import type { Foundry } from './foundry.ts'
import { columns, query, read } from './lifecycle.ts'

// This mapping applies only to the signed Haohu exercise projection.
const labels = {
  'D1011-L1': '退货物流',
  'D1010-L1': '退款到账',
  'D1012-L1': '成本分摊',
  'D1013-L1': '连续补证',
}
export const caseGuide =
  Object.entries(labels)
    .map(([id, title]) => title + '对应' + id)
    .join('，') + '。三个场景不含连续补证。\n'
const rows = z.object({
  kind: z.literal('query'),
  result: z.object({
    kind: z.literal('rows'),
    total: z.number(),
    rows: z.array(
      z.object({
        cells: z.array(z.union([z.string(), z.number()])).length(columns.length + 1),
        edges: z.tuple([
          z.object({
            fact: z.object({
              link: z.literal('of_scenario'),
              subject: z.object({ type: z.literal('Review') }),
              object: z.object({ type: z.literal('Scenario') }),
            }),
          }),
        ]),
      }),
    ),
  }),
})
function values(data: unknown, entry: string) {
  const { result } = rows.parse(data)
  ensure(result.total === result.rows.length, '对照结果不完整')
  const byCase = new Map<string, number>()
  for (const { cells } of result.rows) {
    const row = Object.fromEntries(columns.map((name, i) => [name, cells[i]]))
    const amount = row.contribution_fen
    ensure(
      row.entry === entry &&
        typeof row.scenario === 'string' &&
        !byCase.has(row.scenario) &&
        Object.hasOwn(labels, row.scenario),
      '入口或场景不一致',
    )
    ensure(
      typeof amount === 'number' &&
        Number.isSafeInteger(amount) &&
        Number.isSafeInteger(row.gross_fen) &&
        Number.isSafeInteger(row.variable_fen) &&
        amount === Number(row.gross_fen) - Number(row.variable_fen) &&
        amount === cells.at(-1),
      '经营贡献与图谱重算不一致',
    )
    byCase.set(row.scenario, amount)
  }
  return byCase
}
export function compareEntries(left: unknown, right: unknown, chain: boolean) {
  const native = values(left, 'native'),
    agent = values(right, 'agent')
  return Object.entries(labels)
    .filter(([key]) => chain || key !== 'D1013-L1')
    .map(([key, title]) => {
      const a = native.get(key),
        b = agent.get(key)
      ensure(a !== undefined && b !== undefined, '缺少可比较的双入口记录')
      return { title, native: a, agent: b }
    })
}
export async function contributions(h: Foundry, load: string, question: string) {
  const [[a], [b]] = await Promise.all([
    read(h, load, [{ query: query('native') }]),
    read(h, load, [{ query: query('agent') }], undefined, true),
  ])
  return compareEntries(a, b, /连续|四个|全部/.test(question))
}

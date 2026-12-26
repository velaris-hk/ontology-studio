import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { blueprint, verify } from './contract.ts'
import { metric, evaluate } from './market.ts'

const { metrics, graph } = z
  .strictObject({ metrics: z.array(metric).min(1).max(8), graph: blueprint })
  .parse(JSON.parse(readFileSync(0, 'utf8')))
verify(graph)
process.stdout.write(JSON.stringify(evaluate(metrics, graph)))

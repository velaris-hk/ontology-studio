import { inContainer, sandboxMode } from './sandbox.ts'
import { Worker } from 'node:worker_threads'
import type { Metric } from './market.ts'
import type { Blueprint } from './contract.ts'

// Only the bundled counter implementation runs here. Partner declarations are data.
export async function isolated(metrics: Metric[], graph: Blueprint, timeout: number) {
  if (sandboxMode() !== 'thread') return inContainer({ metrics, graph }, timeout)
  const worker = new Worker(new URL('./metric-worker.ts', import.meta.url), {
    workerData: { metrics, graph },
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 12, stackSizeMb: 3 },
  })
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('metric timeout')), timeout)
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', () => reject(new Error('metric stopped')))
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

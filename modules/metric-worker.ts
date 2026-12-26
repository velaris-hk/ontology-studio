import { parentPort, workerData } from 'node:worker_threads'
import { evaluate } from './market.ts'
parentPort!.postMessage(evaluate(workerData.metrics, workerData.graph))

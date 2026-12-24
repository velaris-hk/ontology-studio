import { capabilities } from '../examples/recovery.ts'
import { templates } from '../examples/proofs.ts'
import type { Issued, Original } from '../src/recognition.ts'
export function original(item: Issued): Original {
  const { node, entry, scenario } = item
  const n = scenario.slice(1, 5)
  const code = ({ O04: 'RP-', O09: 'DEMO-R', R12: 'AL-' } as Record<string, string>)[node] + n
  const vals = {
    payment: 'DEMO-P' + n,
    refund: 'DEMO-R' + n,
    approved: 18000,
    paidBack: 17999,
    status: '已到账',
    matched: false,
    variable: 7500,
    unallocated: 2700,
    version: 'alloc-demo-v1',
    estimate: '是',
  }
  return {
    node,
    entry,
    scenario,
    code,
    vals,
    plan: { ...capabilities[node].preset, documents: templates[node].documents, verification: 'required' },
  }
}

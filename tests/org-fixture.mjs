// The roles deliberately differ from the R6 supplement defaults.
export const routes = [
  { node: 'O04', entry: 'all', reviewer: 'care', handler: 'logistics', escalation: 'finance' },
  { node: 'O04', entry: 'agent', reviewer: 'care', handler: 'finance', escalation: 'ops' },
  { node: 'O09', entry: 'all', reviewer: 'finance', handler: 'care', escalation: 'ops' },
  { node: 'R12', entry: 'all', reviewer: 'ops', handler: 'logistics', escalation: 'finance' },
]
export const assignment = (node, entry) =>
  routes.find((r) => r.node === node && r.entry === entry) ??
  routes.find((r) => r.node === node && r.entry === 'all')

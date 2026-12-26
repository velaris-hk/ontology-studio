// Public authoring format. No host bindings, credentials, records or approval fields.
export const ports = {
  material: '资料',
  shape: '结构',
  graph: '图谱',
  live: '在用本体',
  native: '工作流回执',
  agent: 'Agent 回执',
  metric: '指标',
  result: '报告',
} as const
export type Port = keyof typeof ports
export type Capability = {
  key: string
  title: string
  version: string
  category: string
  inputs: Port[]
  output: Port
  detail: string
  remote?: boolean
  disabled?: string
}
export type Block = {
  id: string
  use: string
  x: number
  y: number
  pack?: string
  samples?: boolean
  limit?: number
}
export type Edge = { from: string; to: string }
export type Diagram = { format: 'studio.flow/1'; title: string; nodes: Block[]; edges: Edge[] }
export type Step = {
  id: string
  ms: number
  evidence?: string
  items: { label: string; value: number }[]
  warnings: string[]
  error?: string
}
export type Trace = {
  rollout?: string
  edition?: number
  id: string
  mode: 'simulate' | 'run' | 'stage'
  state: 'running' | 'done' | 'failed'
  steps: Step[]
  at: string
  error?: string
}
export type Planning = {
  engine: string
  reasons: string[]
  corrections: string[]
  searched: number
  files: number
  attempts: number
  impact: {
    baseline: number
    types: number
    links: number
    records: number
    fields: number
    warnings: number
    scenarios: number
    services: number
    mode: 'workspace' | 'upload' | 'pack'
  }
}
export type Edition = {
  head?: number
  prepared?: boolean
  planning?: Planning
  health?: import('../src/flow-health.ts').Health
  optimization?: import('../src/tuning.ts').Change
  id: string
  version: number
  graph: Diagram
  state: 'draft' | 'pending' | 'published' | 'rejected' | 'archived'
  mine: boolean
  reason?: string
  seal: string
  stale: boolean
  trial?: Trace
  latest?: Trace
  active: boolean
}
export type Directory = {
  blank: boolean
  capabilities: Capability[]
  offers: { digest: string; title: string; tags: string[] }[]
  packs: { id: string; title: string; version: string }[]
  editions: Edition[]
  ai: boolean
}

// Match types before drawing. The service additionally checks authorization, bindings and topology.
export function wireError(g: Diagram, caps: Capability[], { from, to }: Edge) {
  const node = (id: string) => caps.find((c) => c.key === g.nodes.find((n) => n.id === id)?.use)
  const a = node(from),
    b = node(to)
  if (!a || !b || from === to) return '请选择两个不同的已注册节点'
  if (!b.inputs.includes(a.output)) return '端口类型不匹配，输出为' + ports[a.output]
  if (g.edges.some((e) => e.from === from && e.to === to)) return '这条连接已存在'
  if (
    b.output !== 'result' &&
    g.edges.some((e) => e.to === to && (b.key !== 'compare' || node(e.from)?.output === a.output))
  )
    return '请先移除已有输入'
  const seen = new Set([to])
  for (let i = 0; i < g.nodes.length; i++) for (const e of g.edges) if (seen.has(e.from)) seen.add(e.to)
  if (seen.has(from)) return '不能形成循环连接'
  return ''
}

export function organize(g: Diagram): Diagram {
  const depth = new Map(g.nodes.map((n) => [n.id, 0]))
  for (let i = 0; i < g.nodes.length; i++)
    for (const e of g.edges) depth.set(e.to, Math.max(depth.get(e.to) ?? 0, (depth.get(e.from) ?? 0) + 1))
  const columns = new Map<number, string[]>()
  for (const n of g.nodes) {
    const level = depth.get(n.id)!
    columns.set(level, [...(columns.get(level) ?? []), n.id])
  }
  const rows = Math.max(3, ...Array.from(columns.values(), (c) => c.length))
  const nodes = g.nodes.map((n) => {
    const x = depth.get(n.id)!,
      col = columns.get(x)!
    return { ...n, x: 38 + 230 * x, y: 36 + 118 * col.indexOf(n.id) + 59 * (rows - col.length) }
  })
  // A join on two early branches should sit between its parents instead of covering later branches.
  for (const n of nodes)
    if (n.use === 'compare' && columns.get(depth.get(n.id)!)?.length === 1) {
      const parents = nodes.filter((p) => g.edges.some((e) => e.to === n.id && e.from === p.id))
      if (parents.length === 2) n.y = Math.round((parents[0].y + parents[1].y) / 2)
    }
  return { ...g, nodes }
}
export function recipe(source: 'pack' | 'upload' | 'workspace' | 'pair', pack?: string): Diagram {
  const nodes: Block[] = [],
    edges: Edge[] = []
  function add(use: string, ...parents: string[]) {
    const id = 'n' + (nodes.length + 1)
    nodes.push({ id, use, x: 0, y: 0, ...(use === 'pack' ? { pack, samples: true } : {}) })
    edges.push(...parents.map((from) => ({ from, to: id })))
    return id
  }
  const input = add(source === 'pair' ? 'workspace' : source)
  const origin = source === 'upload' ? add('studio-graph', add('studio-semantic', input)) : input
  const checks =
    source === 'pair'
      ? [
          add('compare', add('native', origin), add('agent', origin)),
          add('rules', origin),
          add('feeds', origin),
        ]
      : (source === 'workspace'
          ? ['studio-quality', 'knowledge', 'studio-impact']
          : ['studio-quality', 'studio-simulation', 'studio-impact']
        ).map((n) => add(n, origin))
  add('summary', ...checks)
  return organize({
    format: 'studio.flow/1',
    title: { pack: '行业包体检', upload: '资料建模与校验', workspace: '在用本体巡检', pair: '智脉双入口核验' }[
      source
    ],
    nodes,
    edges,
  })
}

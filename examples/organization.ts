import { capabilities } from './recovery.ts'
import { defaultNames } from './verification.ts'
export const duties = { review: '补证审核', handle: '工单处理', escalate: '承接升级', transfer: '转派工单' }
export type Duty = keyof typeof duties
export const orgEntries = { all: '两个入口', native: '原生工作流', agent: 'Agent' }
export type OrgEntry = keyof typeof orgEntries
export type Member = {
  key: string
  name: string
  status: string
  level: string
  local: boolean
  roles: string[]
  permissions: string[]
  departments?: string[]
}
export type Position = {
  key: string
  title: string
  active: boolean
  agent: boolean
  board: boolean
  parent: string | null
  agentKey: string | null
}
export type Directory = {
  source: 'demo' | 'zhimai'
  name: string
  members: Member[]
  positions: Position[]
  tree: { key: string; name: string; parent: string | null; status: string }[]
}
export type Unit = { id: string; name: string; parent: string }
export type Post = { key: string; title: string; unit: string; enabled: boolean; duties: Duty[] }
export type Access = { key: string; unit: string; denied: string[] }
export type Assignment = {
  node: string
  entry: OrgEntry
  reviewer: string
  handler: string
  escalation: string
}
export type Organization = { units: Unit[]; posts: Post[]; people: Access[]; routes: Assignment[] }
export const scenes = Object.entries(capabilities).map(([node, cap]) => ({
  node,
  title: defaultNames[node],
  reviewers: cap.reviewers,
  reviewer: cap.preset.reviewer,
}))
export const positionName = (cfg: Organization, key: string) =>
  cfg.posts.find((x) => x.key === key)?.title ?? key
export const routeFor = (cfg: Organization | undefined, node: string, entry: string) => {
  if (!cfg || !['agent', 'native'].includes(entry)) return
  return (
    cfg.routes.find((r) => r.node === node && r.entry === entry) ??
    cfg.routes.find((r) => r.node === node && r.entry === 'all')
  )
}
export function initialOrganization(d: Directory, old?: Organization): Organization {
  return {
    units: old?.units ?? [],
    routes: old?.routes ?? [],
    posts: d.positions.map(
      (p) =>
        old?.posts.find((x) => x.key === p.key) ?? {
          key: p.key,
          title: p.title,
          unit: '',
          enabled: p.active && !old,
          duties: Object.keys(duties) as Duty[],
        },
    ),
    people: d.members.map((m) => {
      const current = old?.people.find((x) => x.key === m.key)
      return current
        ? { ...current, denied: current.denied.filter((key) => m.roles.includes(key)) }
        : { key: m.key, unit: '', denied: old ? m.roles : [] }
    }),
  }
}
// The host is the upper bound. A local switch may only narrow an existing grant.
export function eligible(
  d: Directory,
  cfg: Organization,
  role: string,
  duty: Duty,
  entry: OrgEntry,
  person?: Member,
) {
  const post = cfg.posts.find((p) => p.key === role),
    source = d.positions.find((p) => p.key === role)
  if (!post?.enabled || !post.duties.includes(duty) || !source?.active) return false
  if ((duty === 'escalate' || duty === 'transfer') && !post.duties.includes('handle')) return false
  const user = person ?? d.members.find((t) => t.local)
  const access = cfg.people.find((t) => t.key === user?.key)
  const granted = !!(
    user &&
    user.status === 'active' &&
    access &&
    user.roles.includes(role) &&
    !access.denied.includes(role)
  )
  // Supplement approvals remain human, including cases launched by an Agent.
  if (duty === 'review') return granted
  return (entry === 'native' || source.agent) && (entry === 'agent' || granted)
}
export function routeProblems(d: Directory, cfg: Organization, r: Assignment) {
  const errors: string[] = []
  const scene = scenes.find((x) => x.node === r.node)
  if (!scene || !scene.reviewers.includes(r.reviewer) || !eligible(d, cfg, r.reviewer, 'review', r.entry))
    errors.push('审核岗未授权或超出节点范围')
  if (!eligible(d, cfg, r.handler, 'handle', r.entry)) errors.push('处理岗未授权')
  if (!eligible(d, cfg, r.escalation, 'escalate', r.entry)) errors.push('升级岗未授权')
  if (r.handler === r.escalation) errors.push('升级岗应与处理岗不同')
  return errors
}
export function demoDirectory(): Directory {
  const names = { logistics: '物流岗', care: '售后岗', finance: '财务岗', ops: '运营岗' }
  const keys = Object.keys(names)
  return {
    source: 'demo',
    name: '独立工作台 · 示例组织',
    members: [
      {
        key: 'operator',
        name: '演练管理员',
        status: 'active',
        level: 'owner',
        local: true,
        roles: keys,
        permissions: ['demo.read', 'demo.review'],
      },
      {
        key: 'observer',
        name: '演练观察员',
        status: 'active',
        level: 'member',
        local: false,
        roles: ['care'],
        permissions: ['demo.read'],
      },
    ],
    positions: Object.entries(names).map(([key, title]) => ({
      key,
      title,
      active: true,
      board: true,
      agent: true,
      parent: key === 'ops' ? null : 'ops',
      agentKey: key,
    })),
    tree: Object.entries(names).map(([key, name]) => ({
      key,
      name,
      status: 'idle',
      parent: key === 'ops' ? null : 'ops',
    })),
  }
}

import type { Directory, Member } from './organization.ts'

export const menus = {
  graph: '对象图谱',
  model: '本体模型',
  canvas: '图谱编辑',
  modeling: '自动建模',
  rules: '规则中心',
  bindings: '规则绑定',
  review: '资料审核',
  sources: '数据接入',
  feeds: '验真数据源',
  ops: '同步运维',
  dispatch: '通知与工单',
  organization: '组织与权限',
  center: '本体工作室',
  access: '身份与数据权限',
  audit: '变更记录',
  platform: '平台能力',
  runs: '智脉联调',
}
// Keep the original names for imported policy descriptions and existing AI instructions.
export const businessMenus = {
  ...menus,
  center: '业务工作台',
  graph: '记录与关联',
  model: '对象与字段',
  canvas: '关系设计',
  modeling: '从资料建模',
  bindings: '流程与规则',
  feeds: '核验数据源',
  ops: '同步与异常',
  platform: '应用接入',
  runs: '业务办理',
}
export const actions = {
  native: '发起原生工作流',
  agent: '发起 Agent',
  confirm: '确认流程节点',
  upload: '提交补证',
  approve: '审核补证',
  download: '查看凭证原件',
  claim: '接单',
  transfer: '转派工单',
  close: '结单',
  configure: '配置工单与通知',
  notify: '测试与重投通知',
  source: '编辑对象与资料',
  review: '资料审批',
  model: '编辑本体与建模',
  publish: '发布模型与规则',
  rule: '编辑与模拟规则',
  check: '复核模型与规则',
  feed: '维护验真来源',
  compensate: '告警处理与补偿',
  replay: '批量重验重算',
  organization: '维护组织岗位',
  apps: '应用与取证',
  access: '管理身份权限',
  create: '新建组织空间',
}
export type Menu = keyof typeof menus
export type Action = keyof typeof actions
export type Profile = {
  key: string
  label: string
  role: 'owner' | 'viewer' | 'reviewer'
  post?: string
  menus: Menu[]
  actions: Action[]
  tools?: import('./workspace.ts').Tool[]
  scope: 'all' | 'orders'
  orders: string[]
  entries: string[]
}
export type Mapping = { member: string; profiles: string[] }
export type AccessPolicy = {
  login?: 'automatic' | 'confirm'
  minutes: number
  profiles: Profile[]
  mappings: Mapping[]
}
export type AccessView = {
  version: number
  subject: string
  label: string
  mode: 'demo' | 'local_implicit' | 'session' | 'cloud_tenant'
  current: Profile
  choices: { key: string; label: string; role: Profile['role']; post?: string }[]
}
export type AccessBoard = {
  ai: boolean
  policy: AccessPolicy
  version: number
  directory: Directory
  self: string
  mode: AccessView['mode']
  history: { version: number; reason: string; author: string; created_at: string }[]
  events: { principal: string; event: string; at: string; profile: string }[]
}
const allMenus = Object.keys(menus) as Menu[],
  allActions = Object.keys(actions) as Action[]
export const actionMenus: Record<Action, Menu[]> = {
  native: ['runs'],
  agent: ['runs'],
  confirm: ['runs'],
  upload: ['runs'],
  approve: ['runs'],
  download: ['runs'],
  claim: ['dispatch'],
  transfer: ['dispatch'],
  close: ['dispatch'],
  configure: ['dispatch'],
  notify: ['dispatch'],
  source: ['sources', 'graph'],
  review: ['review'],
  model: ['model', 'canvas', 'modeling'],
  publish: ['model', 'canvas', 'modeling', 'rules'],
  rule: ['rules', 'bindings'],
  check: ['modeling', 'rules'],
  feed: ['feeds', 'rules'],
  compensate: ['ops'],
  replay: ['ops'],
  organization: ['organization'],
  apps: ['platform'],
  access: ['access'],
  create: ['access'],
}
export function templates(d: Directory): Profile[] {
  const make = (
    key: string,
    label: string,
    role: Profile['role'],
    menus: Menu[],
    actions: Action[],
    post?: string,
  ): Profile => ({
    key,
    label,
    role,
    ...(post ? { post } : {}),
    menus,
    actions,
    ...(key === 'operator' ? { tools: ['records', 'knowledge', 'suggest', 'recall', 'share'] as Profile['tools'] } : {}),
    scope: 'all',
    orders: [],
    entries: ['native', 'agent'],
  })
  return [
    make('owner', '建模管理员', 'owner', allMenus, allActions),
    make(
      'operator',
      '业务经办',
      'owner',
      ['graph', 'runs'],
      ['native', 'agent', 'confirm', 'upload', 'download'],
    ),
    make(
      'reviewer',
      '资料审核员',
      'reviewer',
      [
        'center',
        'graph',
        'model',
        'review',
        'modeling',
        'rules',
        'bindings',
        'sources',
        'audit',
        'runs',
        'dispatch',
        'ops',
        'feeds',
      ],
      ['review', 'check'],
    ),
    make('viewer', '业务访客', 'viewer', ['graph', 'model'], []),
    make('manager', '业务管理者', 'viewer', ['graph', 'model'], []),
    ...d.positions
      .filter((p) => p.key !== 'operator')
      .map((p) =>
        make(
          p.key,
          p.title + '复核员',
          'reviewer',
          ['runs', 'dispatch'],
          ['approve', 'download', 'claim', 'transfer', 'close'],
          p.key,
        ),
      ),
  ]
}
// A new installation is bootstrapped only for the verified host administrator.
// Additional tenants initially grant that creator alone administrative access.
export function firstPolicy(d: Directory, user: Member, primary: boolean): AccessPolicy {
  const profiles = templates(d)
  return {
    login: 'automatic',
    minutes: 60,
    profiles,
    mappings: [
      {
        member: user.key,
        profiles:
          primary && user.local
            ? profiles
                .filter((p) => p.key !== 'operator' && (!p.post || user.roles.includes(p.post)))
                .map((p) => p.key)
            : ['owner'],
      },
    ],
  }
}
export function includesOrder(p: Profile, code: string) {
  return p.scope === 'all' || p.orders.includes(code)
}
export function inRange(p: Profile, code: string, entry: string) {
  return includesOrder(p, code) && p.entries.includes(entry)
}
export function restricted(p: Profile) {
  return p.scope !== 'all' || p.entries.length !== 2
}
export function availableAction(p: Profile, action: Action) {
  if ((action === 'native' || action === 'agent') && !p.entries.includes(action)) return false
  return actionMenus[action].some((m) => p.menus.includes(m))
}
export function can(p: Profile, action: Action) {
  return p.actions.includes(action) && availableAction(p, action)
}
export function eligibleProfiles(cfg: AccessPolicy, d: Directory, user: Member) {
  if (user.status !== 'active') return []
  const keys = cfg.mappings.find((m) => m.member === user.key)?.profiles ?? []
  return keys.flatMap((key) => {
    const p = cfg.profiles.find((p) => p.key === key)
    if (
      !p ||
      (p.post && (!user.roles.includes(p.post) || !d.positions.some((t) => t.key === p.post && t.active)))
    )
      return []
    return [p]
  })
}

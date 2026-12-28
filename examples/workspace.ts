import { knowledgeQuestion } from './knowledge.ts'
import { can, restricted, type Profile } from './access.ts'

// A profile can narrow this set. It can never override its base role, menu or row scope.
export const toolNames = {
  records: '查记录和关联',
  knowledge: '查已发布资料',
  attach: '为记录补充资料',
  checkSources: '审核资料',
  quality: '分析关联完整性',
  suggest: '提出关联建议',
  prepare: '核对影响并送审',
  review: '审核关联变更',
  publish: '发布已审核的关联',
  recall: '查企业知识',
  share: '提交知识建议',
  curate: '审核企业知识',
  govern: '分析经营收益与知识效果',
}
export type Tool = keyof typeof toolNames
const caps: Record<string, Tool[]> = {
  owner: [
    'govern',
    'recall',
    'share',
    'records',
    'knowledge',
    'attach',
    'quality',
    'suggest',
    'prepare',
    'publish',
  ],
  manager: ['govern', 'recall', 'share', 'records', 'knowledge', 'quality', 'suggest', 'prepare'],
  operator: ['recall', 'share', 'records', 'knowledge', 'suggest'],
  reviewer: ['govern', 'recall', 'curate', 'records', 'knowledge', 'checkSources', 'quality', 'review'],
  viewer: ['recall', 'records', 'knowledge'],
}
export function capabilities(key: string): Tool[] {
  return Object.hasOwn(caps, key) ? caps[key] : []
}
export function toolsFor(p: Profile) {
  if (
    p.post ||
    !p.menus.includes('graph') ||
    (p.key === 'reviewer' && (!p.menus.includes('center') || !can(p, 'check')))
  )
    return []
  const enabled =
    p.tools ??
    (p.key === 'viewer' ? [] : p.key === 'operator' ? ['records', 'knowledge', 'recall'] : capabilities(p.key))
  return capabilities(p.key).filter((t) => {
    if (!enabled.includes(t)) return false
    if (t === 'govern')
      return (
        !restricted(p) &&
        enabled.includes('records') &&
        enabled.includes('knowledge') &&
        enabled.includes('recall') &&
        (p.key === 'reviewer'
          ? enabled.includes('curate') && can(p, 'review') && p.menus.includes('review')
          : enabled.includes('share'))
      )
    if (t === 'recall' || t === 'share' || t === 'curate') {
      if (!enabled.includes('records') || !enabled.includes('knowledge') || !enabled.includes('recall'))
        return false
      if (t === 'curate')
        return !restricted(p) && can(p, 'review') && can(p, 'check') && p.menus.includes('review')
      return t === 'recall' || !restricted(p)
    }
    if (t === 'attach') return !restricted(p) && can(p, 'source')
    if (t === 'checkSources') return !restricted(p) && p.menus.includes('review') && can(p, 'review')
    if (t === 'publish') return !restricted(p) && can(p, 'publish') && can(p, 'source')
    if (t === 'review')
      return !restricted(p) && p.menus.includes('center') && can(p, 'check') && can(p, 'review')
    if (t === 'prepare') return !restricted(p) && (p.key === 'manager' || can(p, 'source'))
    return true
  })
}
export const hasWorkspace = (p: Profile) => toolsFor(p).length > 0
export const workspaceOnly = (p: Profile) =>
  ['manager', 'operator', 'viewer'].includes(p.key) && hasWorkspace(p)
export const roleName = (p: Profile) =>
  ({
    owner: '建模管理员',
    manager: '业务管理者',
    operator: '业务经办',
    reviewer: '审核人',
    viewer: '业务查看人',
  })[p.key] || p.label
export const stepNames = {
  proposed: '待核对',
  pending: '待审核',
  approved: '待发布',
  published: '已发布',
  returned: '已退回',
}
export type Stage = keyof typeof stepNames

// Distinguish concrete record maintenance from schema design and cross-system graph analysis.
export function maintenanceQuestion(q: string) {
  if (knowledgeQuestion(q)) return true
  if (
    /\b(?:models?|ontolog(?:y|ies)|rules?|roles?|workflows?|thresholds?|graph|settings|configure|configuration|create|rename|edit|change)\b/i.test(
      q,
    )
  )
    return false
  if (
    /\b(?:records?|missing links?|unlinked|data quality|its sources?|its evidence|its fields|supporting evidence|what can I do|my permissions|my tasks|suggest a link|review sources|attach evidence)\b/i.test(
      q,
    )
  )
    return true
  if (
    /建模|模型|本体|规则|岗位|工作流|阈值|经营贡献|图谱|配置|修改.{0,12}(属性|字段)|字段.{0,10}(显示名|改名)/.test(
      q,
    ) &&
    !/(?:关联|关系)(?:建议|申请|维护|变更|待办)/.test(q)
  )
    return false
  return /关联|关联建议|查记录|业务记录|关系维护|关联完整性|缺少关系|缺少连接|未连接|孤立|为.+补充资料|提交资料|补充资料|审核资料|复核资料|资料审核|登记资料|资料依据|查[找看询]?资料|查[找看询]?依据|知识资料|数据出处|待我审核|我的建议|我的待办|我的权限|能做什么|查字段|字段含义|记录详情|怎么关联|哪些关系/.test(
    q,
  )
}
export type Line = {
  evidenceField?: { name: string; label: string; ref: string; value: string }
  titleRef?: string
  detailRef?: string
  title: string
  detail: string
  note?: string
  values?: string[]
  spec?: string
}
export type Finding = {
  suggestion?: { fromId: string; toId: string; relation: string; basis: string }
  title: string
  lines: Line[]
  summary: string
  summaryEn?: string
  focus?: string
  type:
    | 'records'
    | 'knowledge'
    | 'attach'
    | 'checkSources'
    | 'quality'
    | 'suggest'
    | 'tasks'
    | 'help'
    | 'memory'
  count?: number
}
export type RequestItem = {
  id: string
  revision: number
  check: string
  from: string
  to: string
  label: string
  basis: string
  stage: Stage
  note: string
  mine: boolean
  impact: string
  next?: 'prepare' | 'review' | 'publish'
  canReturn: boolean
  stale: boolean
}
export type Desk = {
  terms?: import('./semantics.ts').Terms
  goals?: import('./objectives.ts').GoalDesk
  memory?: import('./knowledge.ts').Knowledge
  tools: Tool[]
  history: { question: string; when: string }[]
  cursor: string
  result?: Finding
  requests: RequestItem[]
  preview?: { stamp: string; impact: string; from: string; label: string; to: string; basis: string }
}

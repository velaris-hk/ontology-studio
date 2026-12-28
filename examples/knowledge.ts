import { goalQuestion } from './objectives.ts'
import { governanceQuestion, type Governance } from './governance.ts'
export const categories = {
  definition: '业务口径',
  decision: '历史决策',
  exception: '常见异常',
  habit: '维护习惯',
}
export const audiences = {
  operator: '业务经办',
  manager: '业务管理者',
  reviewer: '审核人',
  owner: '建模管理员',
  viewer: '业务查看人',
}
export type Category = keyof typeof categories
export type Audience = keyof typeof audiences
export type Candidate = {
  key: string
  category: Category
  title: string
  guidance: string
  evidence: string
  scenario?: string
  source: 'case' | 'field' | 'relationship' | 'pattern' | 'manual'
}
export type Lesson = Pick<Candidate, 'category' | 'title' | 'guidance' | 'evidence' | 'scenario'> & {
  id: string
  revision: number
  audience: Audience[]
  state: 'pending' | 'published' | 'rejected' | 'withdrawn' | 'expired' | 'outdated' | 'submitted'
  note: string
  days: number
  until?: string
  canReview: boolean
  canWithdraw: boolean
  withdrawalRevision?: number
  mine: boolean
}
export type Knowledge = {
  governance?: Governance
  items: Lesson[]
  candidates: Candidate[]
  matched: string[]
  pending: number
  ai: boolean
  draft?: { key: string; title: string; guidance: string }
}
export function knowledgeQuestion(q: string) {
  if (goalQuestion(q) || governanceQuestion(q)) return true
  if (
    /\b(?:shared knowledge|company knowledge|business knowledge|team knowledge|past decisions|common exceptions)\b/i.test(
      q,
    )
  )
    return true
  return /企业知识|共享知识|经验库|企业记忆|经验建议|历史决策|常见异常|维护习惯|业务口径|记住|沉淀|处理经验|处理口径|处理惯例|以往怎么|过去怎么|之前怎么|同类问题|复用经验|团队经验|以往的做法|按惯例|遇到.+怎么办|以前.{0,12}怎么|通常怎么|如何处理.+异常|怎么处理.{0,12}(退款|退货|分摊|差异)|(?:退款|退货|分摊|差异).{0,14}怎么处理/.test(
    q,
  )
}

import { language } from './i18n/locale.ts'
import type { Actor, Facts, Model, Subject } from '../src/shared.ts'
export type Obj = Subject & { rev: number }
export type Source = {
  id: string
  title: string
  ref: string
  state: string
  submitted_by: string
  reviewer: string
  audience: string
  reason: string
  expired: boolean
  content_rev: number
  policy_rev: number
  valid_until: string | null
  changed_at: string
}
export type Fact = {
  id: string
  object_id: string
  source_id: string
  property: string
  val: Facts[string]
  locator: string
  excerpt: string
  superseded_by: string | null
  evidence_id: string
}
export type Scenario = { code: string; label: string; object_ids: Record<string, string> }
export type Report = {
  period: string
  tax: string
  paid: number
  refund: number
  subsidy: number
  cost: number
  gross: number
  variable: number
  contribution: number
  unallocated: number
  allocation: string
  maturity: string
  estimate: string
  R10: string
  R12: string
}
export type Run = {
  guidance?: {
    arm?: 'control' | 'variant'
    phase?: number
    id: string
    revision: number
    title: string
    guidance: string
    evidence: string
    edition: number
    adopted: boolean | null
    canRespond: boolean
  }[]
  recovery: import('../examples/recovery.ts').Recovery | null
  recalculations: { triggers: string[]; step: string; previous: number | null; result: number | boolean }[]
  resumable: boolean
  attempt: number
  original: null | { payment: string; refund: string; approved: number; paidBack: number; voucher: string }
  proofIssues: {
    id: string
    node: string
    review_post: string
    category: keyof typeof import('../examples/verification.ts').categories
    action: 'hold' | 'track'
    message: string
    resolved_at: string | null
    resolver: string
    decision: string
    digest: string
    created_at: string
  }[]
  supplements: {
    proof?: import('../examples/proofs.ts').FileReport | null
    node: string
    plan: import('../examples/recovery.ts').Plan | null
    materials: { values: Facts; documents: string[] } | null
    id: string
    attempt: number
    state: 'pending' | 'approved' | 'rejected'
    payment: string
    refund: string
    voucher: string
    paid_back: number
    payment_status: string
    evidence: string
    author: string
    reviewer: string | null
    review_note: string | null
    created_at: string
  }[]
  org_version: number | null
  rule_rev: number | null
  calls: {
    rule_key: string
    effect: string | null
    attempt: number
    field_map: Record<string, string> | null
    id: string
    step: string
    label: string
    role: string
    actor_ref: string
    heartbeat_id: string | null
    binding_id: string
    model_rev: number
    rule_rev: number
    paths: string[]
    result: number | boolean
    outcome: string
    created_at: string
  }[]
  request_key: string
  entry: 'native' | 'board' | 'agent'
  pending?: { code: string; role: string; decision: string; issue?: string }
  source_mode: 'synthetic'
  id: string
  scenario: string
  case_id: string
  version: string
  state: string
  invalid: boolean
  current_step: string
  error: string
  handoff: { decision: string; lastState: string; issue: string } | null
  external_rev: number
  created_at: string
  summary: Report | null
  steps: {
    attempt: number
    step: string
    role: string
    recorded_at: string
    actor_ref?: string
    heartbeat_id?: string
    grant_checked_at?: string
    action: string
    decision: string
    state: string
    remote_rev: number
    next_step: string
    binding_id: string
    object_id: string
    paths: string[]
    rev: number
  }[]
}
export type AppSummary = {
  id: string
  space: string
  purpose: string
  rev: string
  enabled: boolean
}
export type Data = {
  terms?: Awaited<ReturnType<typeof import('../src/semantics.ts').displayTerms>>
  pilot: boolean
  access: import('../examples/access.ts').AccessView
  actor: Actor
  space: { title: string; id: string; draft: Model; edit_seq: number; model_rev: number }
  workspaces: { id: string; title: string }[]
  releases: { rev: number; note: string; actor: string; created_at: string; definition: Model }[]
  sources: Source[]
  facts: Fact[]
  objects: Obj[]
  links: { id: string; from_id: string; to_id: string; relation: string; basis: string }[]
  history: {
    seq: string
    actor: string
    operation: string
    subject: string
    at: string
    info: Record<string, unknown>
  }[]
  integration: {
    prefix: string
    roleSource: string
    roster: {
      role: string
      id: string
      title: string
      agent: boolean
      board: boolean
      alias?: string
      review: boolean
      handle: boolean
      agentHandle: boolean
      escalate: boolean
      agentEscalate: boolean
      transfer: boolean
      agentTransfer: boolean
    }[]
    version: string
    companyId: string
    name: string
    online: boolean
    origin: string
    steps: { code: string; name: string; role: string }[]
  } | null
  platform?: {
    bindingsActive: number
    bindingsTotal: number
    apps: AppSummary[]
  }
  scenarios: Scenario[]
  runs: Run[]
}
export const csvColumns = (fields: { key: string }[]) => [
  'namespace',
  'code',
  'title',
  'ref',
  'source',
  'locator',
  'excerpt',
  'audience',
  'validUntil',
  ...fields.map((f) => 'prop.' + f.key),
]
export const assetLabel = (d: Data, id: string, original: string) => {
  const label = d.terms?.labels[id]
  return label ? label[language() === 'en' ? 'en' : 'zh'] : original
}
export const published = (d: Data): Model => d.releases[0]?.definition ?? { types: [], links: [] }
export const active = (d: Data, o: Obj) =>
  d.facts.filter(
    (f) =>
      f.object_id === o.id &&
      !f.superseded_by &&
      d.sources.find((s) => s.id === f.source_id)?.state === 'published',
  )
export const statuses: Record<string, string> = {
  enabled: '已启用',
  disabled: '已停用',
  waiting: '待裁定',
  stopped: '已停止',
  accepted: '已签收',
  need: '待补证',
  blocked: '已阻止',
  manual: '已转人工',
  error: '待核对',
  running: '办理中',
  revoked: '已撤销',
  published: '已发布',
  pending: '待审核',
  rejected: '已驳回',
  expired: '已过期',
  invalid: '依据失效',
}
export const money = (v: number) =>
  '¥' + (v / 100).toLocaleString(language(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const show = (value: Facts[string], type?: string) =>
  type === 'money' ? money(Number(value)) : typeof value === 'boolean' ? (value ? '是' : '否') : String(value)
export const stamp = (ts: string) =>
  new Date(ts).toLocaleString(language(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export const roles: Record<string, string> = {
  owner: '建模管理员',
  reviewer: '资料审核员',
  viewer: '业务访客',
  logistics: '物流',
  care: '售后',
  finance: '财务',
  ops: '运营',
}
export type Write = (path: string, body: object, done?: (v: Record<string, string>) => void) => Promise<boolean>
// Background refreshes should not keep an unattended workspace unlocked.
let interacted = false
if (typeof window !== 'undefined') {
  for (const event of ['pointerdown', 'keydown', 'input', 'wheel'])
    window.addEventListener(
      event,
      (e) => {
        if (e.isTrusted) interacted = true
      },
      { capture: true, passive: true },
    )
}
export async function api(path: string, s: string, body?: object, keepalive = false) {
  const params = new URLSearchParams(s ? { space: s } : {})
  if (path === '/api/state' && location.hash === '#runs') {
    const current = new URLSearchParams(location.search).get('case')
    if (current) params.set('case', current)
  }
  const passive = !interacted
  interacted = false
  const response = await fetch(path + '?' + params.toString(), {
    method: body ? 'POST' : 'GET',
    keepalive,
    headers: {
      'Content-Type': 'application/json',
      'X-Studio-Language': language(),
      ...(passive ? { 'X-Studio-Passive': '1' } : {}),
    },
    body: JSON.stringify(body),
  })
  const result = await response.json()
  if (response.status === 401 || response.headers.get('x-studio-session') === 'locked')
    window.dispatchEvent(new Event('studio-lock'))
  if (!response.ok) throw Error(result.error ?? '服务异常')
  return result
}

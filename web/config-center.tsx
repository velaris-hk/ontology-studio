import type { Presentation } from '../src/response-language.ts'
import { assistantText, simulationReport, reviewSummary } from './i18n/dialogue.ts'
import { count, language, t as localize } from './i18n/locale.ts'
import { Launch } from './launch.tsx'
import { goalQuestion } from '../examples/objectives.ts'
import { GoalLink } from './objectives.tsx'
import { DeskPanel, DeskTools, Prompt, useDesk } from './workspace.tsx'
import { termLookup, resolveTerms } from '../examples/semantics.ts'
import { maintenanceQuestion } from '../examples/workspace.ts'
import { FounderChat, useFounder } from './founder.tsx'
import { FoundryWorkbench } from './foundry.tsx'
import { Progress, useJob } from './jobs.tsx'
import { Orchestration, OutcomeCheck } from './orchestration.tsx'
import type { Dispatch } from '../src/orchestration.ts'
import { Engines } from './engines.tsx'
import { Insights, DecisionSummary } from './insights.tsx'
import type { Decision } from '../src/insights.ts'
import { Comparison, ReadingPanel, StudioHeader, Question } from './studio.tsx'
import type { Reading, Difference } from '../src/studio-contract.ts'
import { Materials, Evidence, ReplayPanel } from './implementation.tsx'
import type { Discovery } from '../src/implementation.ts'
import { useEffect, useState, useRef } from 'react'
import {
  ArrowUpRight,
  ChevronRight,
  X,
  Check,
  Boxes,
  Network,
  FileCheck2,
  Database,
  ShieldCheck,
  Plus,
  RefreshCw,
  Orbit,
  Play,
  Undo2,
  Send,
} from 'lucide-react'
import { api, type Data, type Write } from './data.ts'
import { useUnsaved, confirmDiscard } from './edit-guard.ts'
import type { Intent, Turn } from '../src/config-language.ts'
import type { applyBundle } from '../src/config-runtime.ts'
import { feedKinds } from '../examples/feeds.ts'
import './config-center.css'

const stages = {
  clarifying: '待补充',
  draft: '待确认',
  pending: '待审核',
  rejected: '已退回',
  approved: '待发布',
  published: '已发布',
}
const phase = { clarifying: 0, draft: 1, pending: 2, rejected: 1, approved: 3, published: 4 }
type Report = Awaited<ReturnType<typeof applyBundle>>
type Plan = {
  job_id?: string
  id: string
  revision: number
  stage: keyof typeof stages
  author: string
  reviewer: string | null
  review_note: string | null
  changed_at: string
  body: {
    dispatch?: Dispatch
    insight?: Decision
    differences?: Difference[]
    base: { model: number; rules: number | null; access: number; flow: string | null; org: number }
    turns: Turn[]
    display?: Presentation
    value: Intent | { questions: string[] }
    receipts: { model: string; tokens: number; elapsed: number }[]
    report?: Report
    discovery?: Discovery
  }
}
type Board = {
  background?: boolean
  needsGrant?: boolean
  founder?: boolean
  foundry?: boolean
  engines?: boolean
  plans: Plan[]
  provider: null | { model: string }
  counts: { types: number; model: number; rules: number; sources: number; access: number; linked: boolean }
}
const roles = { care: '售后', ops: '运营', finance: '财务', logistics: '物流' }
const nodes = { O04: '退货物流', O09: '退款到账', R12: '成本分摊' }
const name = (p: Plan) =>
  'title' in p.body.value
    ? assistantText(p.body.value.title, p.body.display?.title)
    : (p.body.turns.find((t) => t.who === 'user')?.text ?? '待补充').slice(0, 28)
const autoPrompt = '按制度和规则表配置全部场景，保留现有权限，用历史记录评估补证影响。'
const prompts = [
  [
    '退款与经营贡献',
    '为皓湖电商配置退货物流、退款到账和成本分摊差异的异常补证，复用原有本体，绑定智脉原生工作流和 Agent 双入口。希望补证审核后自动续办并重算，按限定的订单范围给业务经办授权。',
  ],
  [
    '新增对象和规则',
    '新增供应商对象 Supplier，包含必填的供应商名称 name 和合作天数 days。建立准入规则，合作满 30 天才可通过。保留现有模型。',
  ],
  [
    '调整访问范围',
    '让业务经办只能查看 D1010-L1 和 D1011-L1，同时保留工作流和 Agent 两个入口，空闲 30 分钟退出。',
  ],
]

function RouteSummary({ v, r }: { v: Intent; r?: Report }) {
  return (
    <div className="cc-routes">
      {v.routes.map((t) => {
        const rule = r?.routes.find((item) => item.node === t.node)
        const before = rule?.before.match(/^Allocation\.unallocated\s*<=\s*(\d+)$/)?.[1]
        const limit =
          before !== undefined && Number(before) !== t.thresholdFen ? '¥' + Number(before) / 100 + ' → ' : ''
        const change =
          t.node === 'O04'
            ? '运单匹配'
            : t.node === 'O09'
              ? '到账等于核准金额'
              : '上限 ' + limit + '¥' + (t.thresholdFen ?? 0) / 100
        return (
          <div key={t.node}>
            <b>{nodes[t.node]}</b>
            <span>
              {language() === 'en' ? 'Review by ' + localize(roles[t.reviewer]) : roles[t.reviewer] + '审核'}
            </span>
            <strong>{change}</strong>
          </div>
        )
      })}
      <small>
        {v.routes.every((t) => t.entries.includes('native') && t.entries.includes('agent'))
          ? '原生工作流 + Agent'
          : '按场景绑定入口'}
        {r && !r.diff.length ? ' · 权限不变' : ''}
      </small>
    </div>
  )
}

function Proposal({ p, intent: v }: { p: Plan; intent: Intent }) {
  const { base, report: r } = p.body
  const en = language() === 'en'
  return (
    <>
      <div className="cc-heading">
        <h2 translate="no">{name(p)}</h2>
        <p className="cc-suggestion" translate="no">
          {assistantText(v.summary, p.body.display?.summary)}
        </p>
        <small>
          {en
            ? `Based on model V${base.model} · Rules R${base.rules ?? 0} · Roles V${base.org} · Access V${base.access}`
            : `基于数据模型 V${base.model} · 规则 R${base.rules ?? 0} · 岗位 V${base.org} · 权限 V${base.access}`}
        </small>
      </div>
      {p.body.insight && <DecisionSummary decision={p.body.insight} />}
      {p.body.differences?.length ? (
        <Comparison items={p.body.differences} />
      ) : (
        !!v.routes.length && <RouteSummary v={v} r={r} />
      )}
      {r && (
        <div className="cc-proof">
          <FileCheck2 size={20} />
          <div>
            <p>
              <strong>模拟通过</strong>
              {' · '}
              {simulationReport(r)}
            </p>
          </div>
        </div>
      )}
      {r && p.stage !== 'clarifying' && (
        <div className="cc-review-summary">
          <strong>{en ? 'Review report' : '审核报告'}</strong>
          <p>{reviewSummary(p.stage, p.revision)}</p>
          <small>
            {en
              ? `${p.stage === 'published' ? 'Published' : 'Proposed'} versions · Model V${r.modelRev} · Rules R${r.ruleRev ?? 0} · Access V${r.accessRev}`
              : `${p.stage === 'published' ? '已发布版本' : '拟用版本'} · 数据模型 V${r.modelRev} · 规则 R${r.ruleRev ?? 0} · 权限 V${r.accessRev}`}
          </small>
        </div>
      )}
      {r?.replay && <ReplayPanel data={r.replay} />}
      {v.edits?.length ||
      (v.routes.length &&
        !v.access.length &&
        !v.rules.length &&
        !v.types.length &&
        !v.links.length &&
        !r?.diff.length) ? (
        <details className="cc-more">
          <summary>{v.routes.length ? '配置明细 · 字段、验真与重算范围' : '模型、规则与权限明细'}</summary>
          <PlanDetails p={p} intent={v} />
        </details>
      ) : (
        <PlanDetails p={p} intent={v} />
      )}
    </>
  )
}

function PlanDetails({ p, intent: v }: { p: Plan; intent: Intent }) {
  const { base, report: r } = p.body
  const { changes = [], routes = [] } = r ?? {}
  return (
    <>
      {' '}
      {!!r?.impact?.length && (
        <details open={!r?.replay} className="cc-impact">
          <summary>原单预演 · {r?.impact.length} 条补证路径</summary>
          <p>按四张演练原单的已发布事实逐节点比对，列出可能需要补证的环节。</p>
          {r?.impact.map((row) => (
            <p key={row.scenario + row.entry}>
              {row.scenario} · {row.entry === 'native' ? '原生' : 'Agent'}　
              {row.nodes.map((n) => nodes[n as keyof typeof nodes]).join(' → ')}
            </p>
          ))}
        </details>
      )}
      <div className="cc-track">
        <div>
          <Boxes />
          <div>
            <h3>对象与字段</h3>
            <p>
              {v.reuse.length
                ? language() === 'en'
                  ? `Reuse ${count(v.reuse.length, 'object type')}. `
                  : '复用 ' + v.reuse.length + ' 类对象，'
                : ''}
              {v.types.length || v.links.length
                ? language() === 'en'
                  ? `Update ${count(v.types.length, 'object type')} and ${count(v.links.length, 'relationship')}`
                  : '合并 ' + v.types.length + ' 类对象和 ' + v.links.length + ' 个关系'
                : '保留现有模型'}
            </p>
            {v.reuse.length > 0 && (
              <details>
                <summary>查看复用清单</summary>
                <p translate="no">{(r?.reuse ?? v.reuse).join(language() === 'en' ? ', ' : '、')}</p>
              </details>
            )}
            {changes.map((c) => {
              const prefix = ['新增对象 ', '新增字段 ', '新增关系 '].find((s) => c.startsWith(s))
              const content = c.slice(prefix?.length ?? 0)
              return (
                <p key={c}>
                  {prefix && localize(prefix.trim())}
                  {prefix && ' '}
                  <span translate="no">{content}</span>
                </p>
              )
            })}
            {v.types.map((t) => (
              <p key={t.key}>
                <b translate="no">
                  {t.label} · {t.key}
                </b>
                {t.fields.map((f) => (
                  <span className="cc-field" key={f.key}>
                    <span translate="no">
                      {f.label} · {f.key}
                    </span>
                    {' ('}
                    {f.type}
                    {f.required && (language() === 'en' ? ', required' : ' 必填')}
                    {')'}
                  </span>
                ))}
              </p>
            ))}
            {v.links.map((l) => (
              <p key={l.key} translate="no">
                {l.from} → {l.to} · {l.label} ({l.key})
              </p>
            ))}
          </div>
        </div>
        <div>
          <FileCheck2 />
          <div>
            <h3>业务规则</h3>
            {v.routes.map((t) => {
              const rule = routes.find((k) => k.node === t.node)
              return (
                <div className="cc-item" key={t.node}>
                  <b>{nodes[t.node]}</b>
                  <p>
                    {t.node === 'O04'
                      ? '核对物流匹配标志'
                      : t.node === 'O09'
                        ? '实退金额等于核准金额'
                        : '未分摊金额 ≤ ¥' + ((t.thresholdFen ?? 0) / 100).toFixed(2)}
                  </p>
                  {rule && (
                    <code>
                      {rule.before && rule.before !== rule.expression ? rule.before + ' → ' : ''}
                      <span translate="no">{rule.expression}</span>
                    </code>
                  )}
                </div>
              )
            })}
            {v.rules.map((t) => (
              <details key={t.step}>
                <summary>
                  <span translate="no">{t.label}</span> · <span translate="no">{t.expression}</span>
                </summary>
                {t.samples?.map((m, i) => (
                  <p key={i}>
                    <span translate="no">{JSON.stringify(m.values)}</span> → {m.expected ? '通过' : '拦截'}
                  </p>
                ))}
              </details>
            ))}
            {!v.routes.length && !v.rules.length && <p>保留现行规则</p>}
          </div>
        </div>
        <div>
          <Network />
          <div>
            <h3>工作流与 Agent</h3>
            {v.routes.length ? (
              <>
                <p>差异转补证，审核后自动续办</p>
                {v.routes.map((t) => (
                  <p key={t.node}>
                    <b>{t.node}</b>　
                    {t.entries.map((e) => (e === 'native' ? '原生工作流' : 'Agent')).join(' + ')} ·{' '}
                    {language() === 'en'
                      ? `Review by ${localize(roles[t.reviewer])} · Recalculate `
                      : roles[t.reviewer] + '审核 · 重算 '}
                    {t.targets.join(' / ')}
                  </p>
                ))}
                {routes.length > 0 && (
                  <details>
                    <summary>字段映射与流程版本</summary>
                    <p>{base.flow}</p>
                    {routes.map((t) => (
                      <p key={t.node}>
                        {t.node}　
                        {Object.entries(t.mapping)
                          .map(([k, f]) => f + ' → ' + k)
                          .join('，')}
                      </p>
                    ))}
                  </details>
                )}
              </>
            ) : (
              <p>保持原有绑定</p>
            )}
          </div>
        </div>
        <div>
          <Database />
          <div>
            <h3>核验数据源</h3>
            {v.routes.map((t) => {
              const source = routes.find((k) => k.node === t.node)
              return (
                <p key={t.node}>
                  <b>{t.node}</b>　
                  {source
                    ? (source.created ? '新增' : '复用') +
                      (source.demo ? '演练连接' : '已授权连接') +
                      ' · ' +
                      feedKinds[source.kind as keyof typeof feedKinds] +
                      ' · 每 ' +
                      source.every +
                      ' 分钟'
                    : t.source === 'existing'
                      ? '匹配已有连接'
                      : feedKinds[t.source]}
                </p>
              )
            })}
            {routes.some((t) => t.columns) && (
              <details>
                <summary>凭证模板、台账列与续办条件</summary>
                {routes.map((t) => (
                  <div key={t.node}>
                    <p>
                      <b>
                        {t.node} · {t.title}
                      </b>
                      　{t.template}
                    </p>
                    <p>{t.columns?.join('，')}</p>
                    <code>{t.conditions?.join(' / ')}</code>
                  </div>
                ))}
              </details>
            )}
            {!v.routes.length && <p>无变更</p>}
          </div>
        </div>
        <div>
          <ShieldCheck />
          <div>
            <h3>组织与数据权限</h3>
            {v.access.map((t, i) => (
              <p key={i} translate="no">
                {t}
              </p>
            ))}
            {r?.diff.map((t, i) => (
              <p key={i}>
                <b>
                  {t.target} · {t.field}
                </b>
                　{t.before || '无'} → {t.after || '无'}
              </p>
            ))}
            {r && (
              <p>
                {r.diff.length
                  ? language() === 'en'
                    ? `Affects ${count(r.affected, 'member')}`
                    : '影响 ' + r.affected + ' 名成员'
                  : '未改变现有授权'}
              </p>
            )}
            {!v.access.length && !r && <p>无变更</p>}
          </div>
        </div>
      </div>
    </>
  )
}

export function ConfigurationCenter({
  d,
  changed,
  initialPlan,
  write,
}: {
  write: Write
  d: Data
  changed: () => void
  initialPlan: string
}) {
  const work = useDesk(d, changed, write)
  const [modeling, setModeling] = useState<boolean>()
  const [reading, showReading] = useState<Reading>()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const [example, chooseExample] = useState('')
  const prompt = (value: string) => {
    chooseExample(value)
    edit(value)
    textarea.current?.focus()
  }
  const [board, setBoard] = useState<Board>(),
    [editing, setEditing] = useState(false),
    [loaded, setLoaded] = useState<Discovery>(),
    [tracked, track] = useState(initialPlan.startsWith('job:') ? initialPlan.split(':')[1] : ''),
    [id, select] = useState(''),
    [text, edit] = useState(''),
    [note, comment] = useState(''),
    [busy, run] = useState(''),
    [error, warn] = useState('')
  const owner = d.access.current.key === 'owner',
    p = board?.plans.find((t) => t.id === id)
  const founderEnabled = !!board?.founder && owner
  const chat = useFounder(d.space.id, founderEnabled && !modeling)
  const chatting = founderEnabled && !p && !reading && !loaded && !tracked
  const reviewable = (item: Plan) => item.stage === 'pending' && item.author !== d.actor.id
  const recent = owner ? board?.plans : board?.plans.filter(reviewable)
  const requestText = text === example ? localize(text) : text
  const dirty = !!(loaded || text.trim() || note.trim())
  useUnsaved(dirty || !!busy)
  const move = (key: string) => {
    if (dirty && !confirmDiscard()) return
    edit('')
    comment('')
    warn('')
    setLoaded(undefined)
    setEditing(false)
    showReading(undefined)
    track('')
    select(key)
  }
  const call = (action: string, body: object) => api('/api/center/' + action, d.space.id, body)
  async function load(next?: string) {
    const b: Board = await call('overview', next ? { selected: next } : {})
    setBoard(b)
    select(next ?? (owner ? '' : (b.plans.find(reviewable)?.id ?? '')))
  }
  useEffect(() => {
    if (!tracked) void load(initialPlan || undefined).catch((e) => warn(e.message))
  }, [])
  useEffect(() => {
    const grant = (event: Event) => {
      const { space, active } = (event as CustomEvent).detail
      if (space === d.space.id)
        setBoard((previous) => (previous ? { ...previous, needsGrant: !active } : previous))
    }
    window.addEventListener('studio-grant', grant)
    return () => window.removeEventListener('studio-grant', grant)
  }, [d.space.id])
  const task = p?.body.dispatch
  const jobId = tracked || (p?.stage === 'draft' || p?.stage === 'clarifying' ? p.job_id : '') || ''
  const { job, problem, refresh } = useJob(d.space.id, jobId, async (j) => {
    if (j.state === 'superseded') {
      const updated: Board = await call('overview', j.plan ? { selected: j.plan } : {})
      return () => {
        setBoard(updated)
        select(j.plan ?? '')
        track('')
        warn('原任务已被新版本替代，已显示最新方案。')
      }
    }
    if (j.result) {
      const updated: Board = await call('overview', {})
      return () => {
        setBoard(updated)
        showReading(j.result ?? undefined)
        track('')
        select('')
      }
    }
    if (j.plan && (j.phase !== 'interpret' || j.state === 'waiting' || j.state === 'failed')) {
      const updated: Board = await call('overview', { selected: j.plan })
      return () => {
        setBoard(updated)
        select(j.plan!)
        const current = updated.plans.find((p) => p.id === j.plan)
        if (
          current?.revision !== j.revision &&
          (current?.stage === 'draft' || current?.stage === 'clarifying')
        ) {
          track('')
          warn('该任务的方案已有更新，已显示最新版本。')
        }
      }
    }
    if (!board) {
      const updated: Board = await call('overview', {})
      return () => setBoard(updated)
    }
  })
  const inFlight = !!jobId && (!job || ['queued', 'running', 'retrying'].includes(job.state))
  async function act(action: string, extra: object = {}) {
    if (busy) return
    run(action)
    warn('')
    try {
      if (action === 'job-action') {
        await call(action, extra)
        refresh()
        return
      }
      if (action === 'record' && 'selected' in extra && typeof extra.selected === 'string') {
        await load(extra.selected)
        window.scrollTo(0, 0)
        return
      }
      if (action === 'refresh') {
        if (work.enabled) void work.run({ action: 'status' }, true)
        refresh()
        await load(id || undefined)
        return
      }
      if (action === 'discover') {
        showReading(undefined)
        const next = await call('discover', extra)
        setLoaded(next)
        if (!text.trim() && next.files.length) prompt(autoPrompt)
        return
      }
      const background =
        board?.background && (action === 'describe' || action === 'converse') ? crypto.randomUUID() : undefined
      if (background && board?.needsGrant) {
        window.dispatchEvent(new Event('studio-settings'))
        return
      }
      let x
      if (action === 'founder') {
        const answer = await chat.send(requestText, !!board?.background && !board?.needsGrant)
        if (!answer) return
        if (answer.route === 'model') {
          setModeling(true)
          return
        }
        if (answer.route !== 'settings') {
          if (!answer.route) edit('')
          return
        }
        x = answer.result
      } else x = await call(action, { background, ...(p ? { id: p.id, revision: p.revision } : {}), ...extra })
      if (x.reading) {
        showReading(x.reading)
        edit('')
        return
      }
      showReading(undefined)
      edit('')
      comment('')
      setLoaded(undefined)
      setEditing(false)
      track(x.job ?? '')
      if (x.job) {
        select('')
        refresh()
        return
      }
      await load(x.id)
      if (action === 'adopt') window.scrollTo(0, 0)
      if (action === 'publish') changed()
    } catch (e) {
      warn((e as Error).message)
    } finally {
      run('')
    }
  }
  const step = p ? phase[p.stage] : 0
  const canEdit = owner && !inFlight && p?.stage !== 'published'
  const answering = p?.stage === 'clarifying' && !loaded
  const showEditor = canEdit && (editing || p?.stage === 'clarifying' || p?.stage === 'rejected')
  const v = p?.body.value,
    r = p?.body.report,
    counts = board?.counts
  const status = busy && (
    <div role="status" className="cc-busy">
      <Orbit size={18} />
      {busy === 'discover'
        ? '正在读取资料与授权结构…'
        : busy === 'describe' || busy === 'converse'
          ? '模型正在核对需求与目录…'
          : busy === 'adopt' || busy === 'simulate' || busy === 'preview' || busy === 'submit'
            ? '正在验证规则、凭证和权限…'
            : '正在核对版本…'}
    </div>
  )
  const inGoals = work.active && work.board?.goals && goalQuestion(work.board.history.at(-1)?.question ?? '')
  const termRequest =
    work.enabled &&
    !p &&
    !loaded &&
    !reading &&
    !tracked &&
    (termLookup(work.board?.terms?.assets ?? [], text) ||
      (/^(?:show all|list all|列出所有)/i.test(text) &&
        !!resolveTerms(work.board?.terms?.assets ?? [], text).ids.length))
  const composer = (
    <>
      <form
        className="cc-compose"
        onSubmit={(e) => {
          e.preventDefault()
          if (
            work.enabled &&
            !p &&
            !loaded &&
            !reading &&
            !tracked &&
            (termRequest ||
              maintenanceQuestion(text) ||
              (work.active &&
                !/图谱|岗位|配置|建模|流程|经营贡献|规则|本体|\b(?:add|create|change|update|model|workflow|configuration|settings|rules?|roles?|graph|ontology)\b/i.test(
                  text,
                )))
          ) {
            void work.ask(requestText).then((data) => {
              if (data) edit('')
            })
            return
          }
          work.close()
          void act(chatting ? 'founder' : loaded || p?.body.discovery ? 'describe' : 'converse', {
            text: requestText,
            ...(loaded ? { discovery: loaded.id } : {}),
            ...(reading ? { previous: { question: reading.question, stamp: reading.stamp } } : {}),
          })
        }}
      >
        <textarea
          ref={textarea}
          aria-label="业务需求"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              const form = e.currentTarget.form
              form?.querySelector<HTMLButtonElement>('button.primary')?.click()
            }
          }}
          placeholder={
            inGoals
              ? '描述指标、目标值和复盘周期，例如 30 天内将字段完整率提升至 95%…'
              : work.active && !p && !loaded
                ? work.board?.terms?.open
                  ? '输入业务用语，或为现有资产添加别名…'
                  : '输入记录名称、编号，或继续询问这条记录的依据…'
                : chatting
                  ? chat.last
                    ? '继续提问，或描述需要调整的配置…'
                    : chat.view?.published
                      ? '输入编号查记录，或描述要分析的数据、要修改的规则…'
                      : '例如，按仓库编号关联商品清单和仓库资料…'
                  : reading
                    ? '继续追问，或说明想修改哪一项…'
                    : p
                      ? '补充条件，或说明要调整的内容…'
                      : counts?.linked
                        ? '例如，退款到账由谁审核？如果把未分摊上限调到 12 元，哪些订单会受影响？'
                        : '描述要维护的对象、关系与资料，或设定一项目标…'
          }
          maxLength={chatting ? 2000 : 2500}
          value={requestText}
          disabled={!!busy}
          onChange={(e) => {
            chooseExample('')
            edit(e.target.value)
          }}
        />
        <div className="cc-line">
          {!inGoals && (
            <Materials sample={d.pilot} busy={!!busy} run={(params) => void act('discover', params)} />
          )}
          <button
            className="primary"
            disabled={
              !board ||
              work.busy ||
              (chatting && !work.active && (!chat.view || chat.waiting || chat.running)) ||
              (Boolean(loaded) && !board.provider) ||
              !!busy ||
              text.trim().length < (answering || chatting || termRequest ? 1 : 3)
            }
          >
            <Send size={15} />
            {!chatting &&
            !work.active &&
            !termRequest &&
            !maintenanceQuestion(text) &&
            board?.needsGrant &&
            board.background
              ? '授权后台执行'
              : loaded
                ? '生成实施方案'
                : !p
                  ? '发送'
                  : p.stage === 'clarifying'
                    ? '继续回答'
                    : '重新生成'}
          </button>
        </div>
      </form>
      {inGoals ? (
        <div className="cc-policy">
          <small>仅使用已授权数据。目标和实验分开送审。</small>
        </div>
      ) : (
        <div className="cc-policy">
          <small>
            {work.active ? '记录与关联' : chatting ? '业务图谱问答' : board?.provider ? '智能配置' : '本地查询'}
            {board?.engines && board.provider ? ' · 自动调度' : ''}
          </small>
          <small>
            {work.active
              ? '当前企业内查询。新增关联需要经过核对和审核。'
              : chatting
                ? '只查询当前企业已发布的图谱。变更须由他人审核。'
                : loaded
                  ? board?.engines
                    ? '按需调用建模引擎，发送制度、规则和字段信息。历史明细留在本地。'
                    : '生成时发送需求、制度、规则和字段信息。历史明细留在本地。'
                  : board?.provider
                    ? '模型读取对话和配置摘要，记录明细留在本地。'
                    : '未启用模型，可查询当前配置。'}
            {p && step > 1 ? '重新生成会撤回当前审核。' : ''}
          </small>
        </div>
      )}
      {!board?.provider && board && loaded && <p>生成方案前请在服务端启用模型并重启工作台。</p>}
    </>
  )
  const graphOpen =
    board?.foundry && (modeling ?? (owner && !board.founder && !d.space.model_rev && !initialPlan))
  const graphCard = graphOpen && (
    <FoundryWorkbench
      key={d.space.id + d.actor.id}
      space={d.space.id}
      owner={owner}
      initial={requestText}
      back={() => {
        setModeling(false)
        edit('')
        if (owner) void load(id).catch((e) => warn(e.message))
      }}
    />
  )
  return (
    <div
      className={'cc' + (!p && owner && !jobId ? ' studio-home' + (founderEnabled ? ' fa-home' : '') : '')}
      aria-busy={!!busy}
    >
      <div className="cc-top">
        <div>
          {(p || jobId || !owner) && <h1>业务工作台</h1>}
          <p>
            {counts
              ? language() === 'en'
                ? d.space.title +
                  '　·　' +
                  count(counts.types, 'object type') +
                  '　' +
                  count(counts.rules, 'rule')
                : d.space.title + '　·　' + counts.types + ' 类对象　' + counts.rules + ' 条规则'
              : '正在读取当前配置'}
          </p>
        </div>
        <div className="cc-actions">
          {board?.foundry && !graphOpen && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => {
                if ((loaded || note.trim()) && !confirmDiscard()) return
                setLoaded(undefined)
                comment('')
                setModeling(true)
              }}
            >
              <Network size={16} />
              {owner ? '管理业务图谱' : '图谱审核'}
            </button>
          )}
          {board?.engines && owner && d.access.mode === 'local_implicit' && (
            <Engines key={d.space.id} space={d.space.id} />
          )}
          <button disabled={!!busy} onClick={() => void act('refresh')}>
            <RefreshCw size={15} />
            刷新
          </button>
          <select
            aria-label="配置方案"
            disabled={!!busy || !!graphOpen}
            value={id}
            onChange={(e) => move(e.target.value)}
          >
            <option value="">{owner ? '方案记录' : '全部方案'}</option>
            {board?.plans.map((q) => (
              <option key={q.id} value={q.id} translate="no">
                {localize(
                  q.body.dispatch && q.body.dispatch.phase !== 'done'
                    ? q.body.dispatch.error
                      ? '待处理'
                      : '验证中'
                    : stages[q.stage],
                )}{' '}
                · {name(q)} · {q.id.slice(0, 6)}
              </option>
            ))}
          </select>

          {owner && (p || jobId) && (
            <button disabled={!!busy} onClick={() => move('')}>
              <Plus size={16} />
              新建方案
            </button>
          )}
        </div>
      </div>
      {!graphOpen && p && (
        <div className="cc-bar">
          {' '}
          <ol>
            {['描述需求', '验证与确认', '独立审核', '发布'].map((t, i) => (
              <li key={t} aria-current={step === i ? 'step' : undefined} className={step > i ? 'done' : ''}>
                <span>{step > i ? <Check size={14} /> : i + 1}</span>
                {t}
              </li>
            ))}
          </ol>
        </div>
      )}
      {error && (
        <div role="alert" className="cc-warning">
          {error}
        </div>
      )}
      {problem && (
        <div role="alert" className="cc-warning">
          {problem}
        </div>
      )}
      {job && job.state !== 'superseded' && (
        <Progress
          key={job.id + job.events[0].seq}
          job={job}
          turns={p?.body.turns}
          disposition={p && p.stage !== 'draft' ? stages[p.stage] : undefined}
          busy={dirty || !!busy}
          act={(x) => void act('job-action', x)}
        />
      )}
      {jobId && !job && !problem && <p role="status">正在读取任务进度…</p>}
      {graphOpen ? (
        <div className="cc-home fa-model">
          <div className="fa-card-title">
            <Network size={18} />
            <b>业务关系助手</b>
            <span>{owner ? '核对资料、对象与字段' : '请独立核对本次变更'}</span>
          </div>
          {graphCard}
        </div>
      ) : !p && jobId ? null : !p ? (
        <Launch d={d} changed={changed} quiet={!!(work.active || reading || loaded || text)}>
          <div className="cc-home">
            {owner ? (
              <>
                {work.enabled &&
                  !work.active &&
                  !loaded &&
                  !reading &&
                  !chat.running &&
                  !chat.last?.questions.length && <GoalLink w={work} />}
                {work.active && !reading && !loaded ? (
                  <DeskPanel w={work} owner>
                    {composer}
                  </DeskPanel>
                ) : chatting ? (
                  <FounderChat
                    chat={chat}
                    prompt={prompt}
                    linked={!!counts?.linked && d.pilot}
                    model={() => setModeling(true)}
                    busy={!!busy}
                    expanded={!!text}
                  >
                    {composer}
                  </FounderChat>
                ) : (
                  <>
                    {reading ? (
                      <ReadingPanel
                        key={reading.question}
                        value={reading}
                        clear={() => showReading(undefined)}
                      />
                    ) : (
                      <StudioHeader linked={!!counts?.linked} prompt={prompt} disabled={!!busy} />
                    )}
                    {composer}
                  </>
                )}
                {work.enabled &&
                  !work.active &&
                  !loaded &&
                  !reading &&
                  !chat.running &&
                  !chat.last?.questions.length && (
                    <details
                      className="ws-drawer"
                      open={
                        work.todo > 0 ||
                        !!work.board?.terms?.assets.some((a) => a.pending?.canReview) ||
                        !!work.board?.memory?.governance?.reviews ||
                        (!chatting && !d.integration && !text) ||
                        undefined
                      }
                    >
                      <summary>
                        <Network size={15} />
                        维护记录与关联{work.tools.includes('recall') ? ' · 企业知识' : ''}
                        {work.todo ? ' · ' + work.todo + ' 项待处理' : ''}
                        <ChevronRight size={14} />
                      </summary>
                      <DeskTools w={work} compact />
                      {work.error && <p role="alert">{work.error}</p>}
                    </details>
                  )}
                {status}
                {loaded ? (
                  <div className="cc-selected">
                    <details key={loaded.id}>
                      <summary>
                        <span>实施依据</span>
                        <small>
                          {loaded.files.length ? loaded.files.map((f) => f.name).join('、') : '已授权目录'}
                        </small>
                      </summary>
                      <Evidence data={loaded} compact />
                    </details>
                    <button
                      aria-label="移除本次资料"
                      type="button"
                      disabled={!!busy}
                      onClick={() => {
                        setLoaded(undefined)
                        if (text === autoPrompt) edit('')
                      }}
                    >
                      <X size={15} />
                    </button>
                  </div>
                ) : (
                  !work.active &&
                  !chatting &&
                  !reading &&
                  !text && (
                    <div className="cc-prompts">
                      <button
                        disabled={!!busy}
                        onClick={() =>
                          prompt(
                            counts?.linked
                              ? '查询退货物流、退款到账和成本分摊的双入口审核岗位、同步频率和未分摊上限。'
                              : '查询已发布的对象类型与属性。',
                          )
                        }
                      >
                        查询现有配置
                        <ArrowUpRight size={14} />
                      </button>
                      {prompts
                        .filter((_, i) => counts?.linked || i === 1)
                        .map(([label, t]) => (
                          <button key={label} disabled={!!busy} onClick={() => prompt(t)}>
                            {label}
                            <ArrowUpRight size={14} />
                          </button>
                        ))}
                    </div>
                  )
                )}
              </>
            ) : (
              <>
                {work.enabled && (
                  <DeskPanel w={work}>
                    <Prompt w={work} />
                  </DeskPanel>
                )}
                <div className="home-heading">
                  <h2>{!board ? '正在读取方案…' : recent?.length ? '选择待审核的方案' : '暂无待审核的方案'}</h2>
                  <p>管理员送审后，你可以在「日常工作 → 待办审核」查看需要复核的方案。</p>
                </div>
              </>
            )}
            {owner &&
              !work.active &&
              !chat.last &&
              !!counts?.linked &&
              d.pilot &&
              (['runs', 'rules', 'bindings', 'feeds'] as const).every((menu) =>
                d.access.current.menus.includes(menu),
              ) &&
              !reading &&
              !loaded &&
              !text && (
                <Insights
                  space={d.space.id}
                  busy={!!busy}
                  onRecord={(next) => void act('record', { selected: next })}
                  confirm={(selection) => void act('adopt', selection)}
                />
              )}
            {(!owner || !work.active) && !chat.last && !reading && !loaded && !text && !!recent?.length && (
              <div className="cc-recent">
                {owner && <h3>最近方案</h3>}
                {recent.slice(0, 3).map((q) => (
                  <button disabled={!!busy} key={q.id} onClick={() => move(q.id)}>
                    <span translate="no">{name(q)}</span>
                    <time>
                      {new Date(q.changed_at).toLocaleDateString(language(), {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </time>
                    <strong data-stage={q.stage}>{stages[q.stage]}</strong>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </Launch>
      ) : (
        <div
          className={
            answering
              ? 'cc-grid studio-answer'
              : p && v && 'title' in v && !showEditor && !loaded
                ? 'cc-grid cc-decide'
                : 'cc-grid'
          }
        >
          <section>
            <div className="cc-line">
              <h2>{board?.foundry ? '业务关系助手 · 配置方案' : '需求对话'}</h2>
              <small>{board?.provider?.model ?? '模型未启用'}</small>
            </div>
            {answering && v && 'questions' in v ? (
              <Question
                questions={v.questions.map((q, i) => assistantText(q, p.body.display?.questions?.[i]))}
                answer={() => textarea.current?.focus()}
              />
            ) : (
              <p className="cc-brief" translate="no">
                {p.body.turns.filter((t) => t.who === 'user').at(-1)?.text}
              </p>
            )}
            <details key={p.id + p.revision} className="cc-dialogue">
              <summary>
                {language() === 'en'
                  ? 'Conversation · ' + count(p.body.turns.filter((t) => t.who === 'user').length, 'request')
                  : '查看对话 · ' + p.body.turns.filter((t) => t.who === 'user').length + ' 轮'}
              </summary>
              <div className="cc-chat">
                {p.body.turns.map((t, i) => (
                  <div className={t.who} key={i}>
                    <b>{t.who === 'user' ? p.author : '配置助手'}</b>
                    <p translate="no">{t.who === 'user' ? t.text : assistantText(t.text, t.display)}</p>
                  </div>
                ))}
                <small>
                  {language() === 'en'
                    ? count(p.body.receipts.length, 'model call')
                    : p.body.receipts.length + ' 次模型调用'}{' '}
                  · {p.body.receipts.reduce((sum, t) => sum + t.tokens, 0).toLocaleString()} tokens
                </small>
              </div>
            </details>

            {canEdit && !showEditor && (
              <button
                className="cc-revise"
                disabled={!!busy}
                onClick={() => {
                  setEditing(true)
                  requestAnimationFrame(() => textarea.current?.focus())
                }}
              >
                修改需求
              </button>
            )}
            {p?.body.discovery && !loaded && <Evidence data={p.body.discovery} />}
            {reading && <ReadingPanel value={reading} clear={() => showReading(undefined)} />}
            {showEditor && composer}
            {editing && p && (
              <button
                disabled={!!busy}
                onClick={() => {
                  if (!dirty || confirmDiscard()) {
                    setEditing(false)
                    edit('')
                    setLoaded(undefined)
                    warn('')
                  }
                }}
              >
                取消修改
              </button>
            )}
            {status}
          </section>
          {!answering && (
            <section key={(p?.id ?? 'new') + p?.revision} className="cc-preview">
              <div className="cc-line">
                <h2>{loaded ? '实施依据' : p?.stage === 'published' ? '生效方案' : '变更预览'}</h2>
                <strong>
                  {loaded
                    ? '回放最近 ' + loaded.limit + ' 份案卷'
                    : task && task.phase !== 'done'
                      ? task.error || job?.state === 'failed' || job?.state === 'waiting'
                        ? '待处理'
                        : '自动验证中'
                      : p
                        ? stages[p.stage]
                        : '等待需求'}
                </strong>
              </div>
              {!loaded && task && (!jobId || task.phase === 'done') && (
                <Orchestration
                  task={task}
                  input={p?.body.discovery}
                  retry={owner && !jobId ? () => void act('orchestrate') : undefined}
                />
              )}
              {!loaded && task && !jobId && owner && task.phase !== 'done' && !task.error && (
                <button disabled={!!busy || dirty} onClick={() => void act('orchestrate')}>
                  转入后台继续
                </button>
              )}
              {loaded ? (
                <Evidence data={loaded} compact />
              ) : p && v && 'title' in v ? (
                <Proposal p={p} intent={v} />
              ) : null}
              {!loaded && p && (
                <div className="cc-gate">
                  {p.review_note && p.stage === 'published' ? (
                    <details className="cc-note">
                      <summary>审核记录</summary>
                      <p>
                        <span translate="no">
                          {p.reviewer} · {p.review_note}
                        </span>
                      </p>
                    </details>
                  ) : (
                    p.review_note && (
                      <p>
                        <span translate="no">
                          {p.reviewer} · {p.review_note}
                        </span>
                      </p>
                    )
                  )}
                  {owner &&
                    p.stage === 'draft' &&
                    (!jobId || job?.state === 'done') &&
                    (!task || task.phase === 'done') && (
                      <div className="cc-actions">
                        {!task && (
                          <button
                            className={r ? '' : 'primary'}
                            disabled={dirty || !!busy}
                            onClick={() => void act('preview')}
                          >
                            <Play size={15} />
                            {r ? '重新验证' : '模拟验证'}
                          </button>
                        )}
                        {r && (
                          <button
                            className="primary"
                            disabled={dirty || !!busy}
                            onClick={() => void act('submit')}
                          >
                            <Send size={15} />
                            提交审核
                          </button>
                        )}
                      </div>
                    )}
                  {p.stage === 'pending' &&
                    (owner || p.author === d.actor.id ? (
                      <p>等待资料审核员复核，暂未生效。</p>
                    ) : (
                      <>
                        <textarea
                          aria-label="审核意见"
                          maxLength={180}
                          placeholder="填写核对结果或退回原因"
                          value={note}
                          onChange={(e) => comment(e.target.value)}
                        />
                        <div className="cc-actions">
                          {[false, true].map((accept) => (
                            <button
                              key={String(accept)}
                              className={accept ? 'primary' : ''}
                              disabled={!!busy || note.trim().length < 3}
                              onClick={() => void act('review', { accept, note })}
                            >
                              {accept ? <Check size={16} /> : <Undo2 size={16} />}
                              {accept ? (language() === 'en' ? 'Approve' : '审核通过') : '退回修改'}
                            </button>
                          ))}
                        </div>
                      </>
                    ))}
                  {p.stage === 'approved' &&
                    (owner ? (
                      <button
                        className="primary"
                        disabled={dirty || !!busy}
                        onClick={() => void act('publish')}
                      >
                        <Check size={16} />
                        发布整套配置
                      </button>
                    ) : (
                      <p>审核通过，等待方案作者发布。</p>
                    ))}
                  {p.stage === 'published' &&
                  task &&
                  owner &&
                  board?.engines &&
                  r?.routes.length &&
                  r.ruleRev !== p.body.base.rules &&
                  (['runs', 'rules', 'bindings', 'feeds'] as const).every((m) =>
                    d.access.current.menus.includes(m),
                  ) ? (
                    <OutcomeCheck check={() => call('outcome', { id: p.id, revision: p.revision })} />
                  ) : null}
                  {p.stage === 'published' && r && (
                    <strong>
                      配置已生效 · 数据模型 V{r.modelRev} · 规则 R{r.ruleRev ?? 0} · 权限 V{r.accessRev}
                    </strong>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
}

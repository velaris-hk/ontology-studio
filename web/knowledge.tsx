import { localizedName } from '../examples/semantics.ts'
import { language } from './i18n/locale.ts'
import { useState } from 'react'
import { ArrowRight, BookOpenCheck, ChevronDown, PenLine, Wand2 } from 'lucide-react'
import {
  categories,
  audiences,
  type Audience,
  type Candidate,
  type Category,
  type Lesson,
} from '../examples/knowledge.ts'
import { usePage } from './page-list.tsx'
import { useUnsaved } from './edit-guard.ts'
import type { Control } from './workspace.tsx'
import './knowledge.css'
import { governanceQuestion } from '../examples/governance.ts'
import { optimizationQuestion } from '../examples/optimization.ts'
import { OptimizationCenter } from './optimization.tsx'
import { GovernancePanel } from './governance.tsx'

const states = {
  pending: '待审核',
  published: '已共享',
  rejected: '已退回',
  withdrawn: '已停用',
  outdated: '需重新核对',
  expired: '已过期',
  submitted: '已按指定岗位共享',
}
const roles = Object.keys(audiences) as Audience[]
function Article({ w, item, expanded = true }: { w: Control; item: Lesson; expanded?: boolean }) {
  const term = w.board?.terms?.assets.find((a) => a.id === 'knowledge:' + item.id)
  const [note, write] = useState('')
  useUnsaved(!!note)
  const change = async (step: string) => {
    if (
      await w.run({
        action: 'reviewKnowledge',
        id: item.id,
        revision: item.withdrawalRevision ?? item.revision,
        step,
        note,
      })
    )
      write('')
  }
  const disabled = w.busy || note.trim().length < 3
  return (
    <article className="kn-article">
      <details className="kn-body" open={expanded || undefined}>
        <summary>
          <span className="kn-kicker">
            <span>{categories[item.category]}</span>
            {item.state === 'published' ? '' : states[item.state]} {item.mine ? ' · 我提交的' : ''}
          </span>
          <strong translate="no">{term ? localizedName(term, language()) : item.title}</strong>
          <ChevronDown size={15} />
        </summary>
        {item.guidance && <p translate="no">{item.guidance}</p>}
        <details className="kn-citation" open={item.canReview || undefined}>
          <summary>查看依据和适用岗位</summary>
          <div className="kn-evidence" translate="no">
            {item.evidence}
          </div>
          <small>
            {item.audience.map((a) => audiences[a]).join('、')}　·　
            {item.until
              ? '有效至 ' + new Date(item.until).toLocaleDateString(language())
              : '确认后有效 ' + item.days + ' 天'}
          </small>
        </details>
        {item.note && <p>处理意见　{item.note}</p>}
        {(item.canReview || item.canWithdraw) && (
          <details open={item.canReview || undefined}>
            <summary>
              {item.canReview ? '核对内容与共享范围' : item.state === 'pending' ? '撤回建议' : '停用这条知识'}{' '}
              <ChevronDown size={14} />
            </summary>
            <label>
              处理意见
              <input
                aria-label="知识处理意见"
                value={note}
                placeholder="请说明核对结果或原因，至少 3 个字"
                maxLength={240}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <div className="ws-actions">
              {item.canReview && (
                <>
                  {item.state === 'pending' && (
                    <button className="primary" disabled={disabled} onClick={() => void change('approve')}>
                      确认共享
                    </button>
                  )}
                  <button disabled={disabled} onClick={() => void change('reject')}>
                    退回建议
                  </button>
                </>
              )}
              {!item.canReview && item.canWithdraw && (
                <button disabled={disabled} onClick={() => void change('withdraw')}>
                  {item.state === 'pending' ? '确认撤回' : '确认停用'}
                </button>
              )}
            </div>
          </details>
        )}
      </details>
    </article>
  )
}

function Propose({ w, c, close, initial }: { w: Control; c: Candidate; close: () => void; initial: string }) {
  const manual = c.source === 'manual'
  const [id] = useState(() => crypto.randomUUID())
  const [category, pick] = useState<Category>(c.category)
  const [title, rename] = useState(c.title)
  const [guidance, edit] = useState(manual ? initial : c.guidance)
  const [evidence, cite] = useState(c.evidence)
  const [audience, set] = useState<Audience[]>(['operator', 'manager', 'reviewer', 'owner'])
  const [days, expire] = useState(90)
  const [ai, annotate] = useState(false)
  useUnsaved(!w.busy && (title !== c.title || guidance !== c.guidance || evidence !== c.evidence))
  const submit = async () => {
    const res = await w.run({
      action: 'submitKnowledge',
      id,
      key: c.key,
      category,
      title,
      guidance,
      evidence,
      audience,
      days,
    })
    if (res) close()
  }
  const improve = async () => {
    const draft = (await w.run({ action: 'compose', key: c.key }))?.memory?.draft
    if (draft?.key === c.key) {
      edit(draft.guidance)
      annotate(true)
    }
  }
  return (
    <div className="kn-edit">
      <div className="ws-row">
        <b>{manual ? '记录一条经验' : categories[c.category] + '建议'}</b>
        <button disabled={w.busy} onClick={close}>
          取消
        </button>
      </div>
      {manual && (
        <label>
          知识类型
          <select value={category} onChange={(e) => pick(e.target.value as Category)}>
            {Object.entries(categories).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {manual ? (
        <label>
          依据或出处
          <input
            value={evidence}
            onChange={(e) => cite(e.target.value)}
            placeholder="例如，设备交接规范第 3 条"
            maxLength={300}
          />
        </label>
      ) : (
        <div className="kn-evidence">依据　{evidence}</div>
      )}
      <label>
        知识标题
        <input maxLength={80} value={title} onChange={(e) => rename(e.target.value)} />
      </label>
      <label>
        处理建议
        <textarea
          aria-label="处理建议"
          maxLength={500}
          rows={3}
          value={guidance}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      {!manual && w.board?.memory?.ai && (
        <div className="ws-actions">
          <button disabled={w.busy || guidance !== c.guidance} onClick={() => void improve()}>
            <Wand2 size={14} />
            AI 补充核对建议
          </button>
          <small>
            {ai ? '已添加模型建议，请核实后提交。' : '只发送预设的操作类型与核对主题，不发送资料原文。'}
          </small>
        </div>
      )}
      <fieldset>
        <legend>哪些岗位可以复用</legend>
        {roles.map((r) => (
          <label key={r}>
            <input
              type="checkbox"
              value={r}
              checked={audience.includes(r)}
              onChange={(e) => set(e.target.checked ? [...audience, r] : audience.filter((t) => t !== r))}
            />
            {audiences[r]}
          </label>
        ))}
      </fieldset>
      <div className="ws-row">
        <label>
          有效期
          <select value={days} onChange={(e) => expire(Number(e.target.value))}>
            {[30, 90, 180, 365].map((n) => (
              <option value={n} key={n}>
                {n} 天
              </option>
            ))}
          </select>
        </label>
        <small>
          {c.scenario ? '仅限本案，需同时有两个入口的权限。' : '仅供有完整数据范围的所选岗位复用。'}
          请勿填写个人隐私或密钥。
        </small>
      </div>
      <div className="ws-actions">
        <button
          className="primary"
          onClick={() => void submit()}
          disabled={
            w.busy ||
            !audience.length ||
            title.trim().length < 2 ||
            guidance.trim().length < 6 ||
            evidence.trim().length < 3
          }
        >
          确认并提交审核 <ArrowRight size={15} />
        </button>
        <small>另一位审核人确认后才会共享。</small>
      </div>
    </div>
  )
}
type Tab = 'operations' | 'shared' | 'discovery' | 'progress' | 'governance'
export function MemoryPane({ w }: { w: Control }) {
  const m = w.board!.memory!
  const q = w.board!.history.at(-1)?.question ?? ''
  const initial = q.match(/(?:记住|沉淀)[：:\s]*(.+)$/)?.[1] ?? ''
  const manual = m.candidates.find((c) => c.source === 'manual')
  const [selected, choose] = useState(initial ? manual?.key : undefined)
  const [tab, open] = useState<Tab>(
    optimizationQuestion(q) && m.governance
      ? 'operations'
      : governanceQuestion(q) && m.governance
        ? 'governance'
        : /待审核|审核企业知识/.test(q)
          ? 'progress'
          : /经验建议|建议沉淀/.test(q) && manual
            ? 'discovery'
            : 'shared',
  )
  const [category, pick] = useState('')
  const [all, showAll] = useState(false)
  const active = m.candidates.find((r) => r.key === selected)
  const shared = m.items.filter((i) => i.state === 'published')
  const progress = m.items.filter((i) => i.state !== 'published')
  const proposed = m.candidates.filter((c) => c.source !== 'manual')
  const specific = !all && !/^(查看|查|查询)?(企业知识|共享知识|企业记忆|经验库)[。？]?$/u.test(q)
  const result = specific ? m.matched.flatMap((id) => shared.find((i) => i.id === id) ?? []) : shared
  const options = (tab === 'discovery' ? proposed : tab === 'shared' ? result : progress).filter(
    (i) => !category || i.category === category,
  )
  const page = usePage<Candidate | Lesson>(
    options,
    '知识条目',
    (i) => [i.title, i.evidence, i.guidance, i.scenario].join(' '),
    3,
    tab + category + String(all),
  )
  if (active)
    return (
      <Propose
        key={active.key}
        w={w}
        c={active}
        initial={initial}
        close={() => {
          choose(undefined)
          open('progress')
          pick('')
        }}
      />
    )
  return (
    <section className="kn" aria-label="企业知识">
      {initial && !manual && <p>当前身份只能查询经验。需要提交时，请联系有完整数据范围的维护人员。</p>}
      <div className="kn-tabs">
        <button
          aria-pressed={tab === 'shared'}
          onClick={() => {
            open('shared')
            showAll(true)
          }}
        >
          已共享 {shared.length}
        </button>
        {manual && (
          <button aria-pressed={tab === 'discovery'} onClick={() => open('discovery')}>
            经验建议 {proposed.length}
          </button>
        )}
        {(manual || w.tools.includes('curate')) && (
          <button aria-pressed={tab === 'progress'} onClick={() => open('progress')}>
            {w.tools.includes('curate') ? '待我审核 ' + m.pending : '提交记录'}
          </button>
        )}
        {m.governance && (
          <button aria-pressed={tab === 'governance'} onClick={() => open('governance')}>
            知识治理 {m.governance.alerts || ''}
          </button>
        )}
        {m.governance && (
          <button aria-pressed={tab === 'operations'} onClick={() => open('operations')}>
            业务优化
          </button>
        )}
        {manual && (
          <button className="kn-add" onClick={() => choose(manual.key)}>
            <PenLine size={14} />
            记录经验
          </button>
        )}
      </div>
      {tab === 'operations' && m.governance ? (
        <OptimizationCenter w={w} />
      ) : tab === 'governance' && m.governance ? (
        <GovernancePanel w={w} />
      ) : (
        <>
          {governanceQuestion(q) && !m.governance && (
            <p>当前岗位只能查询已授权的经验。治理分析需要完整范围和单独授权。</p>
          )}
          {tab === 'discovery' && (
            <small>
              从有效资料、历史案件和重复操作中归纳。个人提问不会自动共享。清除提问时会同步清空个人习惯统计。
            </small>
          )}
          {tab === 'shared' && specific && (
            <p>
              找到 {result.length} 条相关经验。
              <button className="kn-link" onClick={() => showAll(true)}>
                查看全部
              </button>
            </p>
          )}
          {options.length > 3 || category ? (
            <label className="kn-filter">
              知识类型
              <select aria-label="按知识类型筛选" value={category} onChange={(e) => pick(e.target.value)}>
                <option value="">全部</option>
                {Object.entries(categories).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {page.controls}
          {page.rows.map((r, i) =>
            'source' in r ? (
              <button key={r.key} className="kn-candidate" onClick={() => choose(r.key)}>
                <span>
                  <small>{categories[r.category]}</small>
                  <b>{r.title}</b>
                  <small>{r.evidence}</small>
                </span>
                <ArrowRight size={16} />
              </button>
            ) : (
              <Article key={r.id + r.revision} w={w} item={r} expanded={i === 0 || tab === 'progress'} />
            ),
          )}
          {!options.length && (
            <p className="kn-empty">
              {tab === 'progress'
                ? '暂无需要处理的建议。'
                : tab === 'discovery'
                  ? '没有新的建议。'
                  : '当前范围内暂无可复用的知识。'}
            </p>
          )}
        </>
      )}
    </section>
  )
}

export function Related({ w }: { w: Control }) {
  const m = w.board?.memory
  if (!m || !m.matched.length) return null
  const records = m.matched.slice(0, 2).flatMap((id) => m.items.find((i) => i.id === id) ?? [])
  return (
    <details className="kn kn-related">
      <summary>
        <BookOpenCheck size={15} /> 相关企业知识 · {m.matched.length}
      </summary>
      {records.map((item) => (
        <Article w={w} key={item.id} item={item} />
      ))}
    </details>
  )
}

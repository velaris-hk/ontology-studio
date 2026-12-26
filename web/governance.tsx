import { useState, useEffect, useRef } from 'react'
import { api } from './data.ts'
import { ChevronDown, Wand2, History } from 'lucide-react'
import { issueLabels, type Advice, type Metrics, type Report } from '../examples/governance.ts'
import { usePage } from './page-list.tsx'
import { useUnsaved } from './edit-guard.ts'
import type { Control } from './workspace.tsx'
import './governance.css'
import { Comparison, useReplay } from './knowledge-impact.tsx'

const percent = (n: number, base: number) => (base ? Math.round((n / base) * 1000) / 10 + '%' : '暂无样本')
const date = (iso: string) => new Date(iso).toLocaleDateString('zh-CN')
function Summary({ m }: { m: Metrics }) {
  const responses = m.adopted + m.declined
  return (
    <>
      <dl className="kg-stats">
        <div>
          <dt>近 30 天引用</dt>
          <dd>{m.recent} 次</dd>
          <small>累计 {m.uses} 次</small>
        </div>
        <div>
          <dt>采纳率</dt>
          <dd>{percent(m.adopted, responses)}</dd>
          <small>
            采纳 {m.adopted} / 反馈 {responses}
          </small>
        </div>
        <div>
          <dt>采纳后达标率</dt>
          <dd>{percent(m.effective, m.eligible)}</dd>
          <small>
            达标 {m.effective} / 可评 {m.eligible}
          </small>
        </div>
      </dl>
      <details className="kg-help">
        <summary>
          工作流 {m.native} · Agent {m.agent}　统计口径 <ChevronDown size={14} />
        </summary>
        <p>
          统计授权范围内各版本的案件引用。同一案件引用两条知识，分开计数。未反馈 {m.uses - responses}{' '}
          次，不计入采纳率。仅评估明确采纳且有有效终态的案件，签收、补证通过并完成指定重算才达标。
        </p>
        <p>
          累计有 {m.rework} 次引用发生过补证退回，{m.issues}{' '}
          次涉及凭证异常。返工和最终结果分开计算，达标率不能说明因果关系。
        </p>
      </details>
    </>
  )
}

function Draft({ w, r, advice, close }: { w: Control; r: Report; advice?: Advice; close: () => void }) {
  const [request] = useState(() => crypto.randomUUID())
  const [wording, edit] = useState(r.suggestion)
  const [reason, explain] = useState([...new Set(r.findings.map((i) => issueLabels[i.kind]))].join('、'))
  const [added, mark] = useState(false)
  useUnsaved(!w.busy)
  const { panel, advice: optimization, impactStamp, settings } = useReplay(w, r, wording)
  const base = { id: r.id, token: r.token, impactStamp, settings }
  const fits = advice && wording.length + 1 + advice.text.length <= 500
  return (
    <div className="kn-edit">
      <label>
        建议改为
        <textarea
          aria-label="修订内容"
          rows={4}
          value={wording}
          disabled={w.busy}
          maxLength={500}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      {advice && (
        <div className="ws-actions">
          <button
            disabled={w.busy || added || !fits}
            onClick={() => {
              edit(wording + ' ' + advice.text)
              mark(true)
            }}
          >
            <Wand2 size={14} />
            加入 AI 建议
          </button>
          <small>
            {added
              ? '已添加，请核实后送审。'
              : !fits
                ? '请把建议内容缩短到 500 字内。'
                : '原文和本地建议都可以编辑。'}
          </small>
        </div>
      )}
      {panel}
      {optimization && !reason.includes(optimization) && (
        <div className="ws-actions">
          <button
            disabled={w.busy || reason.length + optimization.length >= 240}
            onClick={() => explain((reason + ' ' + optimization).trim())}
          >
            将优化建议写入修订原因
          </button>
        </div>
      )}
      <label>
        修订原因
        <input
          placeholder="说明触发修订的依据"
          value={reason}
          maxLength={240}
          onChange={(e) => explain(e.target.value)}
        />
      </label>
      <div className="ws-actions">
        <button
          className="primary"
          disabled={w.busy || !impactStamp || wording.trim().length < 6 || reason.trim().length < 3}
          onClick={() => void w.run({ action: 'proposeRevision', ...base, request, wording, reason })}
        >
          提交修订审核
        </button>
        <button disabled={w.busy} onClick={close}>
          取消
        </button>
      </div>
    </div>
  )
}

function Review({ w, r }: { w: Control; r: Report }) {
  const [note, write] = useState('')
  const c = r.change!
  useUnsaved(!!note && !w.busy)
  const decide = (step: string) =>
    void w.run({
      action: 'reviewRevision',
      step,
      note,
      impactStamp: c.impact?.stamp,
      request: c.id,
      id: r.id,
      token: r.token,
    })
  const disabled = w.busy || note.trim().length < 3
  return (
    <>
      {c.stale && <p role="alert">依据、授权或结果已经变化，请撤回或退回，重新核对后再送审。</p>}
      {c.wording && (
        <div className="kn-evidence">
          <b>拟发布 V{r.versions[0].number + 1}</b>
          <p>{c.wording}</p>
          <small>修订原因　{c.reason}</small>
        </div>
      )}
      {c.impact && <Comparison i={c.impact} />}
      {(c.canReview || c.canCancel) && (
        <>
          <label>
            {c.canReview ? '修订审核意见' : '撤回原因'}
            <input
              maxLength={240}
              value={note}
              onChange={(e) => write(e.target.value)}
              placeholder="请说明核对结果或原因，至少 3 个字"
            />
          </label>
          <div className="ws-actions">
            {c.canReview && (
              <>
                <button className="primary" disabled={disabled || c.stale} onClick={() => decide('approve')}>
                  确认发布新版
                </button>
                <button disabled={disabled} onClick={() => decide('reject')}>
                  退回修订
                </button>
              </>
            )}
            {c.canCancel && (
              <button disabled={disabled} onClick={() => decide('cancel')}>
                撤回修订
              </button>
            )}
          </div>
        </>
      )}
    </>
  )
}

function RecordView({ w, r, advice }: { w: Control; r: Report; advice?: Advice }) {
  const [editing, toggle] = useState(false)
  const current = r.versions[0]
  const m = current.metrics
  return (
    <details className="kg-record">
      <summary>
        <span>
          <small>
            V{current.number} ·{' '}
            {r.change
              ? r.change.canReview
                ? '待我审核'
                : '修订待审'
              : [...new Set(r.findings.map((i) => issueLabels[i.kind]))].join(' · ') || '暂无异常'}
          </small>
          <strong>{r.title}</strong>
        </span>
        <small>本版 {m.uses} 次引用</small>
        <ChevronDown size={15} />
      </summary>
      <div className="kn-article">
        <small>
          工作流 {m.native} · Agent {m.agent} ·{' '}
          {m.adopted + m.declined ? '采纳 ' + m.adopted + ' / ' + (m.adopted + m.declined) : '暂无反馈'} ·{' '}
          {m.eligible ? '达标 ' + m.effective + ' / ' + m.eligible : '暂无可评结果'}
        </small>
        {r.findings.map((i, j) => {
          if (i.kind === 'drift' && current.tracking && !editing && !r.change) return null
          const peer = w.board?.memory?.governance?.reports.find((p) => p.id === i.peer)
          return (
            <div key={j} className="kg-finding">
              <b>{issueLabels[i.kind]}</b>　{i.detail}
              {peer && (
                <details>
                  <summary>对照《{peer.title}》</summary>
                  <p>{peer.guidance}</p>
                  <small>{peer.evidence}</small>
                </details>
              )}
            </div>
          )
        })}
        {advice && (
          <div className="kn-evidence kg-advice">
            <b>AI 建议先核对{advice.priority}</b>
            <p>{advice.text}</p>
          </div>
        )}
        {r.guidance && (
          <>
            <p>
              <b>原文 V{current.number}</b>　{r.guidance}
            </p>
            <small>
              {r.evidence}　·　有效至 {date(r.until)}
            </small>
          </>
        )}
        {current.tracking && !editing && !r.change && (
          <Comparison i={current.tracking.forecast} follow={current.tracking} />
        )}
        {r.lastReturn && <p>上次退回意见　{r.lastReturn}</p>}
        {(r.change || editing) && (
          <small>沿用原岗位和依据，审核通过后重新生效 {r.days} 天。既有案件保留引用时的版本。</small>
        )}
        {r.change ? (
          <Review w={w} r={r} />
        ) : (
          r.canPropose &&
          (editing ? (
            <Draft w={w} r={r} advice={advice} close={() => toggle(false)} />
          ) : (
            <div className="ws-actions">
              <button onClick={() => toggle(true)} disabled={w.busy}>
                {r.findings.length ? '查看修订建议' : '起草修订'}
              </button>
            </div>
          ))
        )}
        {!r.reviewable && <small>审核人不在原共享范围内。如需修改，请按原审核流程提交新知识。</small>}
        <details className="kg-log">
          <summary>
            <History size={14} /> 版本记录 · {r.versions.length}
          </summary>
          {r.versions.map((v) => (
            <div key={v.revision}>
              <b>
                V{v.number} · {date(v.published)}
              </b>{' '}
              <small>
                引用 {v.metrics.uses} · 补证退回 {v.metrics.rework} · 采纳 {v.metrics.adopted} /{' '}
                {v.metrics.adopted + v.metrics.declined} · 达标 {v.metrics.effective} / {v.metrics.eligible}
              </small>
              {v.tracking && v.number !== current.number && (
                <details>
                  <summary>查看本版预测与实绩</summary>
                  <Comparison i={v.tracking.forecast} follow={v.tracking} />
                </details>
              )}
              {v.wording && (
                <>
                  <p>{v.wording}</p>
                  <small>审核意见　{v.note}</small>
                </>
              )}
            </div>
          ))}
        </details>
      </div>
    </details>
  )
}

export function GovernancePanel({ w }: { w: Control }) {
  const g = w.board!.memory!.governance!
  const page = usePage(
    g.reports,
    '知识治理',
    (r) => [r.title, r.scenario, ...r.findings.map((i) => issueLabels[i.kind])].join(' '),
    4,
  )
  const { cursor, memory } = w.board!
  const space = w.d.space.id
  const batch = memory?.ai
    ? page.rows
        .filter((r) => r.canPropose && r.findings.length > 0)
        .map((r) => r.token)
        .join(',')
    : ''
  const [review, setReview] = useState<{ key: string; items: Advice[] }>()
  const key = space + ':' + cursor + ':' + batch
  const items = review?.key === key ? review.items : undefined
  const view = useRef<HTMLElement>(null)
  const observing = g.reports.some((r) => r.versions[0]?.tracking)
  // Passive reads do not add conversation turns. Never replace a draft or a reviewer's notes.
  useEffect(() => {
    if (!observing || w.busy || w.error) return
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !view.current?.getClientRects().length) return
      if (
        view.current.querySelector('.kn-edit, .kn-article input') ||
        document.activeElement?.matches('textarea, input, select')
      )
        return
      void w.run({ action: 'status' }, true)
    }
    const timer = setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [observing, w.board, w.busy, w.error])
  useEffect(() => {
    if (!batch) return
    let live = true
    // Coalesce quick changes to search and pagination. Never overwrite an operator's text.
    const start = setTimeout(() => {
      api('/api/workspace', space, { action: 'refineRevision', tokens: batch.split(','), cursor })
        .then((data) => {
          if (live) setReview({ key, items: data.memory?.governance?.advice ?? [] })
        })
        .catch(() => {
          if (live) setReview({ key, items: [] })
        })
    }, 450)
    return () => {
      live = false
      clearTimeout(start)
    }
  }, [batch, cursor, space, key])
  return (
    <section ref={view} className="kg" aria-label="知识治理">
      <Summary m={g.metrics} />
      <header>
        <b>{g.alerts ? g.alerts + ' 条知识需核对' : '暂无风险提醒'}</b>
        {g.reviews > 0 && <span>待审核 {g.reviews}</span>}
        <button
          className="kn-link"
          disabled={w.busy}
          onClick={() => {
            if (
              view.current?.querySelector('.kn-edit, .kn-article input') &&
              !window.confirm('当前修改尚未提交，确定放弃并重新分析吗？')
            )
              return
            void w.ask('知识治理')
          }}
        >
          {observing ? '刷新效果' : '重新分析'}
        </button>
      </header>
      {batch && (
        <small role="status" className="kg-ai">
          {!items
            ? 'AI 正在核对本页的异常类型、预设主题和统计数量…'
            : items.length
              ? 'AI 已为 ' + items.length + ' 条知识提出建议，展开查看。'
              : 'AI 复核暂不可用，仍可查看本地建议。'}
        </small>
      )}
      {page.controls}
      {page.rows.map((r) => (
        <RecordView
          advice={items?.find((i) => i.token === r.token)}
          key={r.id + ':' + r.revision + ':' + (r.change?.id ?? '')}
          w={w}
          r={r}
        />
      ))}
      {!g.reports.length && <p>暂无可分析的知识。首次审核共享后，这里会自动检查适用范围与办理结果。</p>}
    </section>
  )
}

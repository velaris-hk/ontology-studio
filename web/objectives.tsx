import { language } from './i18n/locale.ts'
import { useEffect, useState, useId } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  ClipboardCheck,
  FileClock,
  Network,
  RefreshCw,
  ScanLine,
  Target,
  Workflow,
} from 'lucide-react'
import {
  metrics,
  displayMetric,
  targetLabel,
  signals,
  stages,
  planStages,
  type Goal,
  type GoalSpec,
  type Reading,
  type Plan,
} from '../examples/objectives.ts'
import { usePage } from './page-list.tsx'
import type { Control } from './workspace.tsx'
import { Experiment } from './optimization.tsx'
import { useUnsaved } from './edit-guard.ts'
import './objectives.css'
const date = (at?: string) =>
  at
    ? new Date(at).toLocaleString(language(), {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '审核后'
const todo = (g: Goal) => Number(g.canReview) + g.plans.filter((p) => p.canReview || p.canAct).length
function Orbit({ progress, count }: { progress: number; count: number }) {
  const id = useId()
  return (
    <svg className="goal-orbit" viewBox="0 0 330 222" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id={id}>
          <stop stopColor="#95b896" />
          <stop offset="1" stopColor="#f3cf87" />
        </linearGradient>
      </defs>
      <g stroke="#96c6a3" strokeWidth=".75">
        {Array.from({ length: 12 }, (_, i) => (
          <ellipse
            key={i}
            cx="168"
            cy="111"
            rx="150"
            ry={32 + i * 4.3}
            transform={`rotate(${i * 3.3 - 26} 168 111)`}
            opacity={0.12 + i * 0.027}
          />
        ))}
        <circle cx="168" cy="111" r="98" strokeDasharray="1 6" opacity=".66" />
        <circle cx="168" cy="111" r="76" fill="#103a30" strokeOpacity=".5" />
      </g>
      <g transform="rotate(-90 168 111)">
        <circle cx="168" cy="111" r="65" stroke="#34594b" strokeWidth="6" />
        <circle
          className="goal-arc"
          cx="168"
          cy="111"
          r="65"
          stroke={`url(#${id})`}
          pathLength="100"
          strokeDasharray={`${progress} 100`}
          strokeLinecap="round"
          strokeWidth="6"
        />
      </g>
      {Array.from({ length: Math.min(count, 12) }, (_, i) => {
        const a = (2 * Math.PI * i) / Math.min(count, 12) - 0.52
        const x = 168 + Math.cos(a) * 121,
          y = 111 + Math.sin(a) * 82
        return (
          <g key={i}>
            <circle cx={x} cy={y} r="8" stroke="#cee4a6" strokeOpacity=".55" />
            <circle cx={x} cy={y} r="3" fill="#f3cf87" />
          </g>
        )
      })}
      <g fill="#f6f2de" textAnchor="middle">
        <text x="168" y="114" fontFamily="Georgia, serif" fontSize="34">
          {progress}%
        </text>
        <text x="168" y="136" fontSize="11" letterSpacing="2">
          目标进度
        </text>
      </g>
    </svg>
  )
}
export function GoalLink({ w }: { w: Control }) {
  const desk = w.board?.goals
  if (!desk) return null
  const active = desk.items.filter((g) => g.stage === 'active'),
    count = desk.items.reduce((a, g) => a + todo(g), 0)
  const first = active.find((x) => x.checks.length)
  const recent = first?.checks[0]
  const trend = first
    ? [
        first.baseline.value,
        ...first.checks
          .slice(0, 12)
          .reverse()
          .map((c) => c.reading.value),
      ].filter((v): v is number => v !== null)
    : []
  const lo = Math.min(...trend),
    hi = Math.max(...trend)
  return (
    <button type="button" className="goal-link" onClick={() => void w.ask('目标与巡检')} disabled={w.busy}>
      <Target size={19} />
      <strong>目标与巡检</strong>
      <span>
        {count
          ? count + ' 项待处理'
          : first && recent
            ? metrics[first.spec.metric].name +
              ' ' +
              displayMetric(first.spec.metric, recent.reading.value) +
              ' · ' +
              signals[recent.signal] +
              (active.length > 1 ? ' 等 ' + active.length + ' 个目标' : '')
            : active.length
              ? active.length + ' 个目标持续跟踪'
              : '设定本体质量或经营目标'}
      </span>
      {trend.length > 1 && (
        <svg className="goal-mini" width="90" height="26" viewBox="0 0 90 26" fill="none" aria-hidden="true">
          <polyline
            points={trend
              .map((v, i) =>
                [2 + (86 * i) / (trend.length - 1), hi === lo ? 13 : 22 - (18 * (v - lo)) / (hi - lo)].join(
                  ',',
                ),
              )
              .join(' ')}
            pathLength="1"
            strokeWidth="2"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      )}
      <ArrowUpRight size={16} />
    </button>
  )
}
function Schedule({ s, b }: { s: GoalSpec; b: Reading }) {
  return (
    <div className="goal-schedule">
      <span>{s.days} 天</span>
      <span>{s.hours === 24 ? '每天' : '每 ' + s.hours + ' 小时'}巡检</span>
      <span>{s.reportDays === 7 ? '每周' : '每 ' + s.reportDays + ' 天'}复盘</span>
      <span>
        {b.source === 'synthetic' ? '演练签收' : b.source === 'live' ? '业务签收' : '已发布本体'} · V{b.rev}
      </span>
      {s.protect && <span>每案贡献不下降</span>}
    </div>
  )
}
function Split({ r, s, b }: { r: Reading; s: GoalSpec; b?: Reading }) {
  const page = usePage(r.segments, '目标分组', (x) => x.name, 5)
  return (
    <div className="goal-split">
      {page.controls}
      {page.rows.map((x) => (
        <div key={x.id}>
          <strong>{x.name}</strong>
          {x.value !== null && metrics[s.metric].unit === '%' && (
            <i
              aria-hidden="true"
              className="goal-tick"
              data-met={(x.value - s.target) * metrics[s.metric].direction >= 0}
              style={{ width: x.value + '%' }}
            />
          )}
          <small>{x.native != null ? '原生 ' + x.native + ' · Agent ' + x.agent : x.n + ' 个样本'}</small>
          <span>
            {b && <small>{displayMetric(s.metric, b.segments.find((a) => a.id === x.id)?.value)} → </small>}
            {displayMetric(s.metric, x.value)}
          </span>
        </div>
      ))}
    </div>
  )
}
function Decision({ w, g, p, steps }: { w: Control; g: Goal; p?: Plan; steps: [string, string][] }) {
  const [text, edit] = useState('')
  useUnsaved(!!text)
  const send = async (step: string) => {
    const data = await w.run({
      action: p ? 'goalPlan' : 'decideGoal',
      ...(p ? { goal: g.id } : {}),
      step,
      id: (p ?? g).id,
      revision: (p ?? g).revision,
      note: text,
    })
    if (data) edit('')
  }
  return (
    <div className="goal-decision">
      <label>
        {p?.canAct ? '执行反馈' : '处理意见'}
        <input
          maxLength={240}
          value={text}
          placeholder={p?.canAct ? '填写核对结果，实际效果由巡检回读' : '写明依据，至少 3 个字'}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <div className="ws-actions">
        {steps.map(([step, label], i) => (
          <button
            key={step}
            className={!i && step !== 'finish' ? 'primary' : ''}
            onClick={() => void send(step)}
            disabled={w.busy || text.trim().length < 3}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
function ExperimentRow({ w, p, g }: { w: Control; p: Plan; g: Goal }) {
  const a = p.proposal
  const follow = g.checks[0]?.reading.segments.find((x) => x.follow?.id === p.id)?.follow
  const gov = w.board!.memory!.governance!
  const r = gov.reports.find((x) => x.id === p.segment)
  const brief = gov.operations.briefs.find((x) => x.key === a.brief)
  return (
    <details className="goal-plan" key={p.id}>
      <summary>
        <span>
          <small>
            {planStages[p.stage]} · {a.source === 'model' ? 'AI 规划 ' + (a.model ?? '') : '本地规划'} · 第{' '}
            {p.seq} 次巡检
          </small>
          <strong>{a.name}</strong>
          {follow && (
            <small>
              交接后 · 原生 {follow.native} 件，Agent {follow.agent} 件　{metrics[g.spec.metric].name}{' '}
              {displayMetric(g.spec.metric, follow.value)}
            </small>
          )}
        </span>
        <ChevronDown size={16} />
      </summary>
      <div className="goal-stack">
        <p>
          {a.hypothesis}
          {a.compare}
          {a.guard}
        </p>
        <ol>
          {a.steps.map((step, i) => (
            <li
              key={i}
              data-current={p.stage === 'working' && p.completed.length === i}
              data-done={!!p.completed[i]}
            >
              <b>{step.name}</b> · {step.title}
              {p.completed[i] && (
                <p>
                  {p.completed[i].note} · {date(p.completed[i].at)}
                </p>
              )}
            </li>
          ))}
        </ol>
        {p.note && <p>审核意见　{p.note}</p>}
        {p.canReview && (
          <>
            <small>通过后只派发核对任务。新增试用、修改分组或发布仍需分别审核。</small>
            <Decision
              g={g}
              p={p}
              w={w}
              steps={[
                ['approve', '批准协作'],
                ['return', '退回计划'],
              ]}
            />
          </>
        )}
        {p.canAct && <Decision g={g} p={p} w={w} steps={[['complete', '提交反馈并回读']]} />}
        {['working', 'measuring'].includes(p.stage) &&
          g.stage === 'active' &&
          (r && (r.trial || r.change || brief) ? (
            <Experiment w={w} r={r} b={brief} o={gov.operations} />
          ) : g.baseline.source === 'graph' ? (
            <div className="ws-actions">
              <button
                onClick={() => void w.ask(g.spec.metric === 'links' ? '查关联完整性' : '补充资料')}
                disabled={w.busy}
              >
                {g.spec.metric === 'links' ? '查看缺失关联' : '补充资料'}
              </button>
              <button
                onClick={() => void w.ask(g.spec.metric === 'links' ? '查看我的关联待办' : '审核资料')}
                disabled={w.busy}
              >
                {g.spec.metric === 'links' ? '核对关联待办' : '资料审核'}
              </button>
            </div>
          ) : (
            <small>当前没有可调整的试用。符合条件后可在业务优化中送审。</small>
          ))}
      </div>
    </details>
  )
}
function GoalDetail({ g, w }: { g: Goal; w: Control }) {
  const latest = g.checks[0],
    s = g.spec,
    b = g.baseline,
    metric = metrics[s.metric],
    r = latest?.reading
  const [tab, select] = useState(
    /复盘/.test(w.board!.history.at(-1)?.question ?? '') ? 2 : todo(g) && !g.canReview ? 1 : 0,
  )
  const [history, archive] = useState(false)
  const active = g.stage === 'active'
  const list = g.plans.filter((p) => history || !['superseded', 'returned'].includes(p.stage))
  const plans = usePage(list, '实验', (p) => p.proposal.name, 5, g.id + history)
  const reports = g.checks.filter((c) => c.recap)
  const pct =
    r?.value == null
      ? 0
      : (r.value - s.target) * metric.direction >= 0
        ? 100
        : (s.target - b.value!) * metric.direction <= 0
          ? 0
          : Math.round(100 * Math.max(0, Math.min(1, (r.value - b.value!) / (s.target - b.value!))))
  const current = r?.value
  const schedule = (report: boolean) =>
    void w.run({ action: 'scanGoal', id: g.id, revision: g.revision, report })
  return (
    <div className="goal-stack">
      <div className="goal-hero" key={latest?.seq ?? 0}>
        <div className="goal-info">
          <div className="goal-state">
            <ScanLine size={15} />
            {stages[g.stage]}
            {latest && '　/　' + signals[latest.signal]}
          </div>
          <h3>{metric.name}</h3>
          <div className="goal-value">
            {displayMetric(s.metric, current)}
            <span>{targetLabel(s)}</span>
          </div>
          <div className="goal-caption">
            基线 {displayMetric(s.metric, b.value)} · {b.n} 个样本
          </div>
          <div className="goal-caption" role="status">
            {g.busy
              ? '正在等待后台巡检结果…'
              : latest
                ? '第 ' + latest.seq + ' 次巡检 · ' + date(latest.time)
                : '审核通过后开始记录'}
          </div>
        </div>
        <Orbit progress={pct} count={b.segments.length} />
      </div>
      <Schedule s={s} b={b} />
      {g.issue && <p role="alert">{g.issue}</p>}
      {g.canReview && (
        <>
          <p>确认纳入的范围、目标值和执行周期。通过后自动巡检、编制报告和拟定实验。</p>
          <Split s={s} r={b} />
          <Decision
            g={g}
            w={w}
            steps={[
              ['approve', '审核通过并启动'],
              ['return', '退回目标'],
            ]}
          />
        </>
      )}
      <div className="goal-tabs" role="group" aria-label="目标详情">
        {['目标进度', '实验协作 · ' + list.length, '复盘报告 · ' + reports.length].map((t, i) => (
          <button key={i} aria-pressed={tab === i} onClick={() => select(i)}>
            {t}
          </button>
        ))}
      </div>
      <div className="goal-stack goal-reveal" key={tab}>
        {tab === 0 && (
          <>
            {latest && (
              <p>
                {latest.gap != null && latest.gap > 0
                  ? '距离目标还差 ' +
                    (metric.unit === '%'
                      ? latest.gap.toFixed(2) + ' 个百分点'
                      : displayMetric(s.metric, latest.gap)) +
                    '。'
                  : ''}
                {latest.signal === 'waiting'
                  ? '等待新样本覆盖全部分组。'
                  : latest.signal === 'risk'
                    ? '每案贡献下降，请先核对风险。'
                    : ''}
                {b.source !== 'graph' &&
                  '仅统计启用后签收的案件。每案贡献 ' +
                    displayMetric('contribution', r?.average) +
                    '，基线 ' +
                    displayMetric('contribution', b.average) +
                    '。'}
              </p>
            )}
            {!g.canReview && <Split r={r ?? b} b={r ? b : undefined} s={s} />}
            <details>
              <summary>计算口径与历史巡检</summary>
              <p>
                {metric.definition}。
                {b.source === 'graph'
                  ? '每次读取当前可见的已发布数据。'
                  : '以审核前近 30 天为基线，启用后累计观察。'}
                进度按基线到目标的净变化计算，限于 0 至 100%。
              </p>
              {g.checks.slice(0, 16).map((c) => (
                <p key={c.seq}>
                  第 {c.seq} 次 · {date(c.time)}　{displayMetric(s.metric, c.reading.value)} ·{' '}
                  {signals[c.signal]}
                </p>
              ))}
            </details>
            {active && (
              <small>
                下次巡检 {date(g.next)}　复盘 {date(g.reportAt)}　截止 {date(g.deadline)}
              </small>
            )}
            <div className="ws-actions">
              {active && g.mine && (
                <>
                  <button disabled={w.busy || g.busy} onClick={() => schedule(false)}>
                    <RefreshCw size={14} />
                    立即巡检
                  </button>
                  <button disabled={w.busy || g.busy} onClick={() => schedule(true)}>
                    <FileClock size={14} />
                    生成复盘
                  </button>
                </>
              )}
              <button disabled={w.busy} onClick={() => void w.run({ action: 'status' })}>
                刷新进度
              </button>
            </div>
            <details>
              <summary>审核记录与巡检管理</summary>
              <p>{g.note ?? '待审核'}</p>
              {g.mine && !['returned', 'finished'].includes(g.stage) && (
                <Decision
                  g={g}
                  w={w}
                  steps={
                    g.stage === 'pending'
                      ? [['finish', '撤回目标']]
                      : [active ? ['pause', '暂停巡检'] : ['resume', '核对授权并恢复'], ['finish', '结束目标']]
                  }
                />
              )}
            </details>
          </>
        )}
        {tab === 1 && (
          <>
            {!list.length && <p>暂时没有需要执行的实验。发现偏差后将优先核对影响最大的分组。</p>}
            {plans.controls}
            {plans.rows.map((p) => (
              <ExperimentRow p={p} w={w} g={g} key={p.id} />
            ))}
            <label>
              <input type="checkbox" checked={history} onChange={(e) => archive(e.target.checked)} />{' '}
              包含已退回和已失效的实验
            </label>
          </>
        )}
        {tab === 2 && (
          <>
            {!reports.length && (
              <p>尚未生成复盘。{active ? '下一份预计在 ' + date(g.reportAt) + ' 生成。' : ''}</p>
            )}
            {reports.map((c, i) => (
              <details key={c.seq} className="goal-plan" open={!i || undefined}>
                <summary>
                  <span>
                    <small>
                      {date(c.recap!.from)} 至 {date(c.time)} · 第 {c.seq} 次巡检
                    </small>
                    <strong>{c.recap!.headline}</strong>
                  </span>
                  <ChevronDown size={16} />
                </summary>
                <div className="goal-stack">
                  <strong>{c.recap!.next}</strong>
                  {c.recap!.observations.map((t, i) => (
                    <p key={i}>{t}</p>
                  ))}
                </div>
              </details>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
export function GoalBoard({ w }: { w: Control }) {
  const d = w.board!.goals!,
    draft = d.preview
  const [focus, pick] = useState('')
  const g = d.items.find((x) => x.id === focus) ?? d.items.find((x) => todo(x)) ?? d.items[0]
  const due = g?.next ? Date.parse(g.next) - Date.now() : Infinity
  useEffect(() => {
    if (!g || g.stage !== 'active' || w.busy || w.error) return
    const timer = setTimeout(
      () => void w.run({ action: 'status' }, true),
      g.busy ? 2500 : Math.min(60000, Math.max(3500, due + 1500)),
    )
    return () => clearTimeout(timer)
  }, [g, w, due])
  return (
    <section className="goals goal-stack" aria-label="目标管理">
      {d.hint && <p role="status">{d.hint}</p>}
      {draft ? (
        <div className="goal-stack goal-preview">
          <strong>
            <ClipboardCheck size={18} /> 核对目标
          </strong>
          <h3>
            {metrics[draft.spec.metric].name}　{displayMetric(draft.spec.metric, draft.baseline.value)} →{' '}
            {targetLabel(draft.spec)}
          </h3>
          <Schedule s={draft.spec} b={draft.baseline} />
          <p>
            {metrics[draft.spec.metric].definition}。
            {draft.baseline.source !== 'graph' ? '基线取近 30 天，目标启用后重新采样。' : ''}
          </p>
          <Split r={draft.baseline} s={draft.spec} />
          <button
            disabled={w.busy}
            className="primary"
            onClick={() => void w.run({ action: 'submitGoal', id: crypto.randomUUID(), token: draft.token })}
          >
            提交目标审核
          </button>
        </div>
      ) : (
        <>
          {d.items.length > 1 && (
            <label>
              当前目标
              <select value={g.id} onChange={(e) => pick(e.target.value)}>
                {d.items.map((x) => (
                  <option key={x.id} value={x.id}>
                    {metrics[x.spec.metric].name} · {targetLabel(x.spec)} · {stages[x.stage]} ·{' '}
                    {x.baseline.segments
                      .map((t) => t.name)
                      .join('、')
                      .slice(0, 32)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {g ? (
            <GoalDetail w={w} g={g} key={g.id} />
          ) : (
            <p>
              当前企业还没有运营目标。
              {d.canCreate
                ? '在下方描述期望结果和期限，我会先核对可用数据。'
                : '管理员提交后，可在这里查看目标。'}
            </p>
          )}
        </>
      )}
      {d.canCreate && (
        <details open={(!draft && !g) || undefined}>
          <summary>如何描述新目标</summary>
          <p>
            可选指标包括
            {Object.values(metrics)
              .map((m) => m.name)
              .join('、')}
            。请一次设定一个指标。
          </p>
          <div className="ws-actions">
            <button
              disabled={w.busy}
              onClick={() => void w.ask('30 天内资料覆盖率提升至 100%，每天巡检，每周复盘')}
            >
              <Network size={15} />
              资料覆盖率提升至 100%
            </button>
            <button
              disabled={w.busy}
              onClick={() => void w.ask('经营目标，30 天内返工率降低 20%，每案经营贡献不下降，每周复盘')}
            >
              <Workflow size={15} />
              返工率降低 20%
            </button>
          </div>
        </details>
      )}
    </section>
  )
}

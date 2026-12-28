import { GoalPanel } from './semantic-goals.tsx'
import { goalPrompt, indicators } from '../examples/semantic-goals.ts'
import { useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  ArrowDownRight,
  CalendarClock,
  ChevronRight,
  RefreshCw,
  Layers3,
  ClipboardCheck,
} from 'lucide-react'
import { signalNames, type Signal, type Experiment, type Tuning } from '../examples/semantic-trial.ts'
import {
  businessRisk,
  compareOutcome,
  type Effect,
  type Operations,
  type Tracking,
} from '../examples/semantic-operations.ts'
import type { Counts } from '../examples/learning.ts'
import type { Control } from './workspace.tsx'
import { language, t } from './i18n/locale.ts'
import { usePage } from './page-list.tsx'
import './semantic-operations.css'

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 + '%' : '—')
const when = (s: string) =>
  new Date(s).toLocaleString(language() === 'en' ? 'en-US' : 'zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const states = {
  pending: '待试用审核',
  running: '灰度试用中',
  promoted: '已全面推广',
  rolled_back: '已回滚',
  returned: '已退回',
  withdrawn: '已撤回',
}
const status = { off: '尚未开启', active: '巡检已开启', paused: '巡检已暂停', blocked: '巡检需重新授权' }
const modes = { model: '本机模型建议', signals: '巡检建议', manual: '人工提交' }
const columns = [
  ['识别覆盖率', 'resolved', 'total'],
  ['识别准确率', 'correct', 'labeled'],
  ['知识召回率', 'retrieved', 'relevant'],
] as const

function Quality({ ops }: { ops: Operations }) {
  const { quality: q, checks } = ops
  const last = checks[0]?.quality.total
  return (
    <>
      <div className="sop-stats">
        {columns.map(([label, k, d]) => {
          const delta =
            last?.[d] && q.total[d] ? Math.round(1000 * (q.total[k] / q.total[d] - last[k] / last[d])) / 10 : 0
          return (
            <div key={k}>
              <span>{label}</span>
              <b>{pct(q.total[k], q.total[d])}</b>
              <small>
                {q.total[d] ? q.total[k] + ' / ' + q.total[d] : t('暂无样本')}{' '}
                {delta !== 0 && (
                  <span className={delta > 0 ? 'sop-positive' : 'sop-negative'}>
                    {delta > 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                    {Math.abs(delta)} pp
                  </span>
                )}
              </small>
              <div className="sop-scale">
                <i style={{ width: q.total[d] ? (q.total[k] / q.total[d]) * 100 + '%' : '0%' }} />
              </div>
            </div>
          )
        })}
      </div>
      <div className="sop-flags">
        {(Object.keys(signalNames) as Signal[]).map((k) => (
          <span key={k}>
            {signalNames[k]} <b>{q.signals[k]}</b>
          </span>
        ))}
      </div>
      <details>
        <summary>分语言看质量与样本量</summary>
        <div className="sop-language sop-head">
          <span />
          {columns.map(([label]) => (
            <small key={label}>{label}</small>
          ))}
        </div>
        {(
          [
            ['中文查询', q.zh],
            ['英文查询', q.en],
            ['其他或历史查询', q.other],
          ] as [string, Counts][]
        )
          .filter(([, r], i) => i < 2 || r.total)
          .map(([name, r]) => (
            <div className="sop-language" key={name}>
              <strong>{name}</strong>
              {columns.map(([label, k, d]) => (
                <span key={k}>
                  <small className="sop-inline-label">{label}</small>
                  <span>
                    {pct(r[k], r[d])}{' '}
                    {r[d] > 0 && (
                      <small>
                        ({r[k]}/{r[d]})
                      </small>
                    )}
                  </span>
                </span>
              ))}
            </div>
          ))}
        <small>最多一千次有效查询。箭头显示与上次巡检的百分点差值。没有标注时，准确率和召回率留空。</small>
      </details>
    </>
  )
}
function Patrol({ ops, w }: { ops: Operations; w: Control }) {
  const goal = ops.goals?.current
  const p = ops.patrol,
    editor = w.board!.terms!.learning!.editor
  const [personal, consent] = useState(p.personal && p.mine),
    [hours, set] = useState(p.hours)
  const send = (step: string) =>
    void w.run({
      action: 'semanticPatrol',
      revision: p.revision,
      request: crypto.randomUUID(),
      hours,
      personal,
      step,
    })
  const history = usePage(ops.checks, '巡检历史', undefined, 4)
  return (
    <details className="sop-patrol">
      <summary>
        <CalendarClock size={16} /> {p.working ? '正在巡检' : status[p.stage]}{' '}
        <small>{ops.checks[0] && when(ops.checks[0].at)}</small>{' '}
        <span>{editor ? '巡检设置与记录' : '巡检历史'}</span>
      </summary>
      <div className="sop-config">
        {p.due && <small>下次巡检 · {when(p.due)}</small>}
        {!!p.failures && <p role="alert">上次巡检未完成，请检查委托、权限或本机服务。</p>}
        {editor &&
          (p.stage === 'active' ? (
            <div className="gl-top">
              {p.mine && (
                <button disabled={w.busy || p.working} onClick={() => send('inspect')}>
                  立即巡检
                </button>
              )}
              <button disabled={w.busy} onClick={() => send('pause')}>
                暂停语义巡检
              </button>
              <small>{p.personal ? '已纳入发起人的近期提问' : '仅使用成员主动分享的短语'}</small>
            </div>
          ) : goal?.stage === 'active' ? (
            <div>
              {goal.mine && (
                <button
                  disabled={w.busy}
                  onClick={() =>
                    void w.run({
                      action: 'semanticPatrol',
                      revision: p.revision,
                      request: crypto.randomUUID(),
                      hours: goal.spec.hours,
                      personal: goal.spec.personal,
                      step: 'enable',
                    })
                  }
                >
                  恢复目标巡检
                </button>
              )}
            </div>
          ) : (
            <>
              <small>后台根据成员主动分享的短语提出实验。每轮最多保留三项待审方案，审核前不改变查询。</small>
              <label>
                巡检间隔
                <select value={hours} onChange={(e) => set(+e.target.value)}>
                  {[1, 6, 24].map((n) => (
                    <option key={n} value={n}>
                      {n} {t('小时')}
                    </option>
                  ))}
                </select>
              </label>
              <label className="learn-check">
                <input type="checkbox" checked={personal} onChange={(e) => consent(e.target.checked)} />
                允许从本人最近八轮提问中提取短语，随方案交给术语管理员审核
              </label>
              <div className="gl-top">
                <button className="primary" disabled={w.busy} onClick={() => send('enable')}>
                  开启语义巡检
                </button>
              </div>
            </>
          ))}
        {history.rows.map((c) => (
          <div className="sop-flags" key={c.at}>
            <time>{when(c.at)}</time>
            <span>已提交实验 {c.proposed}</span>
            <span>需关注 {c.risks}</span>
            <span>
              已结案或发布 {c.published}/{c.records}
            </span>
            <span>
              演练案件 {c.closed - c.published}/{c.linked - c.records}
            </span>
            <span>识别准确率 {pct(c.quality.total.correct, c.quality.total.labeled)}</span>
            {c.model && (
              <small>
                {c.model === 'used'
                  ? '本机模型已参与'
                  : c.model === 'unavailable'
                    ? '模型暂不可用'
                    : '模型未建议匹配'}
              </small>
            )}
          </div>
        ))}
        {history.controls}
      </div>
    </details>
  )
}
export function ConfidenceNote({ trial: r }: { trial: Experiment }) {
  const c = r.results.confidence
  if (!c) return null
  const text = {
    insufficient: '独立样本不足',
    uncertain: '差异尚不明确',
    better: '试用组准确率更高',
    worse: '试用组准确率更低',
  }
  const value = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1)
  return (
    <div className="sop-confidence">
      <div className="sop-flags">
        <b>{text[c.verdict]}</b>
        {c.interval && (
          <span>
            95% 置信区间 · {value(c.interval[0])} … {value(c.interval[1])} pp
          </span>
        )}
      </div>
      <small>
        每人首次标注 · {t('对照组')} {c.controlCorrect}/{c.control} · {t('试用组')} {c.variantCorrect}/
        {c.variant}
      </small>
      {r.plan.minimum === 1 ? (
        <small>演练门槛不代表统计显著。</small>
      ) : (
        <small>每组至少五人，且准确率差值区间下限大于零，才满足可信度要求。</small>
      )}
    </div>
  )
}
const arms = { variant: '试用组', control: '对照组', rollout: '推广后' }
function Difference({ row, rows }: { row: Effect; rows: Effect[] }) {
  const delta = compareOutcome(row, rows)
  if (!delta) return null
  const number = (n: number, digits = 1) => (n > 0 ? '+' : '') + n.toFixed(digits)
  return (
    <div className="sop-flags">
      <b>{t('相对对照组')}</b>
      <span>完成率差值 {number(delta.closed)} pp</span>
      {delta.seconds != null && <span>用时差值 {number(delta.seconds)} s</span>}
      {delta.rework != null && <span>返工率差值 {number(delta.rework)} pp</span>}
      {delta.amount != null && <span>经营贡献差值 ¥{number(delta.amount, 2)}</span>}
    </div>
  )
}
function EffectRows({ rows }: { rows: Effect[] }) {
  const page = usePage(rows, '业务结果', (e) => e.scenario + ' ' + e.entry, 5)
  return (
    <>
      {page.rows.map((e, i) => (
        <div className="sop-outcome" key={i}>
          <strong>
            <span translate="no">{e.scenario}</span> ·{' '}
            {e.entry === 'graph' ? '关联变更' : e.entry === 'native' ? '原生工作流' : 'Agent'} · {arms[e.group]}
          </strong>
          <div className="sop-flags">
            <span>
              已结案或发布 {e.closed}/{e.total}
            </span>
            <span>异常或退回 {e.failed}</span>
            <span>平均用时 {e.closed ? Math.round(e.elapsedMs / e.closed / 1000) + ' s' : '—'}</span>
            {e.kind === 'run' && (
              <>
                <span>返工率 {pct(e.rework, e.closed)}</span>
                <span>
                  平均经营贡献 {e.amountCount ? '¥' + (e.contribution / e.amountCount / 100).toFixed(2) : '—'} (
                  {e.amountCount})
                </span>
              </>
            )}
          </div>
          <Difference row={e} rows={rows} />
        </div>
      ))}
      {page.controls}
    </>
  )
}
export function Outcomes({ trial: r }: { trial: Experiment }) {
  const simulation = r.effects.filter((x) => x.synthetic),
    live = r.effects.filter((x) => !x.synthetic)
  return (
    <details className="sop-impact">
      <summary>
        跨场景影响与业务结果{' '}
        <span>
          {t('场景')} {r.footprint.length} · {t('记录')} {r.effects.reduce((n, e) => n + e.total, 0)}
        </span>
      </summary>
      <p>
        可能涉及的场景 · <span translate="no">{r.footprint.join(' · ') || '—'}</span>
      </p>
      {businessRisk(r.effects) && (
        <p className="sop-negative">存在退回、异常或指标下降，请核对分组和样本量。</p>
      )}
      {live.length > 0 && (
        <>
          <h4>已关联的业务记录</h4>
          <EffectRows rows={live} />
        </>
      )}
      {simulation.length > 0 && (
        <>
          <h4>演练案件</h4>
          <EffectRows rows={simulation} />
        </>
      )}
      {!r.effects.length && <p>没有已关联的案件或变更，暂不能评估业务影响。</p>}
      <small>
        按同一场景和入口比较。只有明确关联、已签收或已发布的结果才计入用时和贡献。观察差异不能证明因果关系。
      </small>
    </details>
  )
}
function attention(r: Experiment) {
  return r.stale || !!r.results.losses || !!r.monitor?.losses || businessRisk(r.effects)
}
export function OperationsDesk({
  w,
  data,
  review,
}: {
  w: Control
  data: Tuning
  review: (r: Experiment) => ReactNode
}) {
  const ops = data.operations!
  const focused = goalPrompt(w.board!.history.at(-1)?.question ?? '')
  const goalPanel = ops.goals && <GoalPanel w={w} data={data} />
  const [selected, select] = useState(''),
    [archive, show] = useState(false)
  const live = data.trials.filter((t) => ['pending', 'running', 'promoted'].includes(t.state))
  const priorities = new Map(ops.goals?.current?.latest?.plans.map((p, i) => [p.id, i]))
  const rows = data.trials
    .filter((t) => (archive ? !live.includes(t) : live.includes(t)))
    .sort(
      (a, b) =>
        Number(attention(b)) - Number(attention(a)) ||
        (priorities.get(a.id) ?? 3) - (priorities.get(b.id) ?? 3),
    )
  const page = usePage(rows, '集中审核', (r) => r.plan.phrases.join(' '), 4, String(archive))
  const active = page.rows.find((r) => r.id === selected)
  return (
    <section className="sop opt" aria-label="语义运营中心">
      {focused && goalPanel}
      <div className="gl-top sop-title">
        <Layers3 size={19} />
        <h3>语义质量</h3>
        <small>
          近三十天 · {ops.quality.total.total} {t('次查询')}
        </small>
        <button
          disabled={w.busy}
          onClick={() => void w.run({ action: 'optimization' })}
          aria-label="刷新运营数据"
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {focused ? (
        <details>
          <summary>查看近三十天质量看板</summary>
          <Quality ops={ops} />
        </details>
      ) : (
        <Quality ops={ops} />
      )}
      {!focused && goalPanel}
      <Patrol ops={ops} w={w} key={ops.patrol.revision} />
      <div className="gl-top sop-title">
        <ClipboardCheck size={18} />
        <h3>集中审核</h3>
        <small>
          {t('需关注')} {live.filter(attention).length}
        </small>
        <button
          aria-pressed={archive}
          disabled={w.busy}
          onClick={() => {
            select('')
            show(!archive)
          }}
        >
          {archive ? '返回当前实验' : '查看历史实验'}
        </button>
      </div>
      {!rows.length && <small>当前没有可查看的实验。</small>}
      <div className="sop-queue">
        {page.rows.map((r) => (
          <button
            className="sop-row"
            key={r.id}
            aria-expanded={active?.id === r.id}
            disabled={w.busy}
            onClick={() => select(r.id === selected ? '' : r.id)}
          >
            <span>
              <strong translate="no">{r.plan.phrases.join(' · ') || '—'}</strong>
              <small>
                {modes[r.origin]} · {r.percent}%{' '}
                {r.goalMetrics?.length
                  ? ' · ' + r.goalMetrics.map((x) => t(indicators[x].label)).join(' · ')
                  : null}
              </small>
            </span>
            <span>
              {attention(r) && <span className="sop-negative">{t('需关注')} · </span>}
              {states[r.state]}
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      {page.controls}
      {active && review(active)}
    </section>
  )
}
export function TrackOutcome({ w, offer }: { w: Control; offer: Tracking }) {
  const [choice, set] = useState(offer.cases[0] ?? '')
  const send = (kind: string) =>
    void w.run({ action: 'trackSemantic', id: offer.id, kind, ...(kind === 'run' ? { scenario: choice } : {}) })
  return (
    <details className="sop-follow">
      <summary>{offer.selection ? '已开启业务结果跟踪' : '跟踪这次查询的业务结果'}</summary>
      <p>只关联提问后三十分钟内，本人当前岗位的下一次匹配操作。新的选择会替换之前的跟踪。</p>
      {offer.selection ? (
        <button disabled={w.busy} onClick={() => send('cancel')}>
          取消跟踪
        </button>
      ) : (
        <div className="ws-actions">
          {!!offer.cases.length && (
            <>
              <select value={choice} aria-label="关联场景" onChange={(e) => set(e.target.value)}>
                {offer.cases.map((c) => (
                  <option key={c} translate="no">
                    {c}
                  </option>
                ))}
              </select>
              <button disabled={w.busy} onClick={() => send('run')}>
                跟踪下一笔案件
              </button>
            </>
          )}
          {offer.link && (
            <button disabled={w.busy} onClick={() => send('link')}>
              跟踪下一次关联变更
            </button>
          )}
        </div>
      )}
    </details>
  )
}

import { askForConfirmation, language } from './i18n/locale.ts'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import { targetNames } from '../examples/recovery.ts'
import type { Brief, Operations, Period } from '../examples/optimization.ts'
import type { Report } from '../examples/governance.ts'
import type { Control } from './workspace.tsx'
import { usePage } from './page-list.tsx'
import { TrialView } from './knowledge-trial.tsx'
import { Draft, Review } from './governance.tsx'
import './optimization.css'

const money = (fen: number | null) =>
  fen === null
    ? '暂无数据'
    : (fen < 0 ? '−' : '') + '¥' + (Math.abs(fen) / 100).toLocaleString(language(), { maximumFractionDigits: 2 })
const pct = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + '%' : '—')

function Summary({ p, o }: { p: Period; o: Operations }) {
  const a = p.total
  const scenarios = usePage(p.byScenario, '业务场景', (s) => s.name + ' ' + s.scenario, 5)
  const max = Math.max(1, ...p.byScenario.map((x) => x.totals.cases))
  if (!a.cases)
    return (
      <p className="opt-empty">
        所选期间暂无可核对的签收案件。案件引用已授权的知识、补证通过并完成重算后，将在这里显示经营贡献。
      </p>
    )
  return (
    <>
      <dl className="kg-stats opt-stats">
        <div>
          <dt>签收经营贡献</dt>
          <dd>{money(a.contribution)}</dd>
          <small>
            工作流 {a.native} · Agent {a.agent}
          </small>
        </div>
        <div>
          <dt>试用贡献差额</dt>
          <dd>{a.paired ? money(a.delta) : '待对照'}</dd>
          <small>{a.paired} 个新版案件有对照</small>
        </div>
        <div>
          <dt>预计节省审核费</dt>
          <dd>{a.priced ? money(a.reviewSaving) : '未估算'}</dd>
          <small>{a.priced} 案有审核单价</small>
        </div>
      </dl>
      <div className="opt-breakdown">
        <div className="opt-line">
          <b>业务场景</b>
          <span>签收案件</span>
          <span>返工率</span>
          <span>经营贡献</span>
        </div>
        {scenarios.controls}
        {scenarios.rows.map(({ scenario, name, totals: t }) => (
          <div key={scenario} className="opt-line" title={scenario}>
            <span>{name}</span>
            <span>
              <i style={{ width: pct(t.cases, max) }} />
              {t.cases}
            </span>
            <span>{pct(t.rework, t.cases)}</span>
            <span>{money(t.contribution)}</span>
          </div>
        ))}
      </div>
      <small>
        共 {a.cases} 案，{a.rework} 案发生返工，平均用时 {a.seconds} 秒。
        {o.excluded > 0 ? '全部记录另有 ' + o.excluded + ' 案未达统计条件。' : ''}
      </small>
      {p.previous?.cases && a.contribution !== null && p.previous.contribution !== null ? (
        <small>
          前 {p.days} 天有 {p.previous.cases} 案，签收贡献 {money(p.previous.contribution)}。本期总额变化{' '}
          {money(a.contribution - p.previous.contribution)}，每案变化{' '}
          {money(Math.round(a.contribution / a.cases - p.previous.contribution / p.previous.cases))}。
        </small>
      ) : null}
      <details className="opt-info">
        <summary>每日签收与收益口径</summary>
        <p>
          按签收时间统计本企业授权场景。同一案件只计一次。试用贡献差额按同一实验、阶段和入口的两组平均经营贡献之差乘新版案件数计算。审核费按两组复核次数差估算，负数表示多支出。两项差额均不能证明因果，也不再加到签收金额中。
        </p>
        <small>最近 {p.trend.length} 个有签收的日期 · 北京时间</small>
        {p.trend
          .slice()
          .reverse()
          .map((x) => (
            <div className="opt-day" key={x.date}>
              <time>{x.date}</time>
              <span>{x.cases} 案</span>
              <b>{money(x.contribution)}</b>
            </div>
          ))}
      </details>
      <details className="opt-info">
        <summary>跨场景影响 · {p.shared.length} 个共用重算节点</summary>
        {p.shared.map((x) => (
          <div className="opt-step" key={x.step}>
            <strong>
              {targetNames[x.step] ?? x.step} · {x.cases} 案
            </strong>
            <p>
              {p.byScenario
                .filter((s) => x.scenarios.includes(s.scenario))
                .map((s) => s.name)
                .join('、')}
              共用此节点。关联案件中有 {x.rework} 案返工，签收经营贡献共 {money(x.contribution)}。
            </p>
          </div>
        ))}
        {p.shared.length > 0 && (
          <>
            <b>关联场景的试用表现</b>
            {p.byScenario
              .filter((s) => p.shared.some((group) => group.scenarios.includes(s.scenario)))
              .map(({ name, scenario, totals: t }) => (
                <div key={scenario} className="opt-day">
                  <span>{name}</span>
                  <span>{t.paired} 个新版案有对照</span>
                  <strong>{t.paired ? '差额 ' + money(t.delta) : '待对照'}</strong>
                </div>
              ))}
            {p.byScenario.some(
              (s) =>
                s.totals.delta !== null &&
                s.totals.delta < 0 &&
                p.shared.some((group) => group.scenarios.includes(s.scenario)),
            ) && <p role="alert">共用节点的部分场景出现负差额，请逐项复核，避免被其他场景的改善抵消。</p>}
          </>
        )}
        <small>
          {p.shared.length
            ? '共用节点提示需要一起复核的场景。不同节点可能涉及同一案件，金额不可累加。'
            : '暂未发现两个场景共同触发的重算。'}
        </small>
      </details>
    </>
  )
}
function Confidence({ o, id }: { o: Operations; id: string }) {
  const stats = o.evidence.filter((x) => x.id === id)
  if (!stats.length) return null
  return (
    <section className="opt-confidence" aria-label="统计可信度">
      <b>返工率差异 · 95% 置信区间</b>
      {stats.map((x) => (
        <div key={x.label + x.phase}>
          <strong>
            第 {x.phase} 阶段 · {x.label}
          </strong>
          　原版 {x.control} 案 / 新版 {x.variant} 案
          <p>
            {x.interval
              ? '新版减原版 ' +
                x.change!.toFixed(1) +
                ' 个百分点，区间 ' +
                x.interval[0].toFixed(1) +
                ' 至 ' +
                x.interval[1].toFixed(1) +
                '。'
              : '暂无法计算区间。'}
            {x.caveats.length ? x.caveats.join('，') : x.change! < 0 ? '观察到返工率降低' : '观察到返工率升高'}
          </p>
        </div>
      ))}
      <small>
        区间包含零时，尚不能确定改善方向。各入口独立评估，多次查看、样本重叠或演练数据均不能作为正式推广依据。
      </small>
    </section>
  )
}
function status(r: Report, b?: Brief) {
  if (r.change) return r.change.canReview ? '待我审核' : r.change.rollout ? '试用待审' : '修订待审'
  if (r.trial?.pending) return r.trial.pending.canReview ? '待我审核' : '调整待审'
  if (r.trial)
    return !r.trial.plan.scenario
      ? '范围演练'
      : r.trial.result.paused
        ? '风险暂停'
        : '试用中 · ' + r.trial.percent + '%'
  if (b) return b.draft ? (b.draft.source === 'model' ? 'AI 实验草案' : '本地实验草案') : '正在拟定实验'
  if (r.lastReturn) return '已退回 · 待修订'
  const last = r.pastTrials?.[0]
  return last?.state === 'revise'
    ? '已恢复原版 · 待修订'
    : last?.state === 'rollback'
      ? '已回滚'
      : last?.state === 'promote'
        ? '已全面发布'
        : '已结束'
}
export function Experiment({ w, r, b, o }: { w: Control; r: Report; b?: Brief; o: Operations }) {
  const [editing, edit] = useState(false)
  const t = r.trial
  const draft = b?.draft
  const latest = o.evidence.filter((x) => x.id === t?.id && x.phase === t?.phase)
  const uncertain = latest.some((x) => x.caveats.length > 0 || x.interval === undefined || x.interval[1] >= 0)
  return (
    <details className="kg-record">
      <summary>
        <span>
          <small>{status(r, b)}</small>
          <strong>{r.title}</strong>
        </span>
        <small>
          {b
            ? b.trigger === 'contribution'
              ? '两个入口贡献下降'
              : b.rework + ' / ' + b.cases + ' 案返工'
            : t?.result.paused
              ? '请先核对风险'
              : uncertain
                ? '继续观察'
                : 'V' + r.versions[0].number}
        </small>
        <ChevronDown size={15} />
      </summary>
      <div className="kn-article">
        {r.change && <Review r={r} w={w} />}
        {r.canPropose && !b && (r.revisionDraft || r.lastReturn) && (
          <>
            {r.lastReturn && <p>上次退回意见　{r.lastReturn}</p>}
            {editing ? (
              <Draft w={w} r={r} close={() => edit(false)} />
            ) : (
              <div className="ws-actions">
                <button disabled={w.busy} onClick={() => edit(true)}>
                  继续修订
                </button>
              </div>
            )}
          </>
        )}
        {b && draft && (
          <>
            <p>{draft.reason}</p>
            {b.shared > 0 && <small>涉及 {b.shared} 个共用重算节点，请同时关注其他场景。</small>}
            {editing ? (
              <Draft w={w} r={r} brief={b} close={() => edit(false)} />
            ) : (
              <>
                <div className="kn-evidence">
                  <b>拟增加的核对步骤</b>
                  <p>{draft.wording.slice(r.guidance.length)}</p>
                </div>
                <small>
                  建议先试用 {b.scope.percent}%，原有授权范围内每组至少 {b.scope.minimum}{' '}
                  案。需另一位审核人确认后才分组。
                </small>
                <div className="ws-actions">
                  <button className="primary" disabled={w.busy} onClick={() => edit(true)}>
                    核对实验方案
                  </button>
                  <button
                    disabled={w.busy}
                    onClick={() => void w.run({ action: 'dismissExperiment', key: b.key })}
                  >
                    暂不试用
                  </button>
                </div>
              </>
            )}
          </>
        )}
        {t && (
          <>
            <Confidence id={t.id} o={o} />
            <TrialView w={w} r={r} t={t} uncertain={uncertain} />
          </>
        )}
        {r.pastTrials?.map((old) => (
          <details key={old.id}>
            <summary>
              V{old.version} ·{' '}
              {old.state === 'rollback' ? '已回滚' : old.state === 'revise' ? '已转修订' : '已全面发布'}
            </summary>
            <Confidence id={old.id} o={o} />
            <TrialView w={w} r={r} t={old} />
          </details>
        ))}
      </div>
    </details>
  )
}

export function OptimizationCenter({ w }: { w: Control }) {
  const g = w.board!.memory!.governance!,
    o = g.operations
  const [period, change] = useState(30)
  const p = o.windows.find((x) => x.days === period)!
  const panel = useRef<HTMLElement>(null)
  const planning = o.briefs.some((b) => !b.draft)
  const rows = g.reports
    .flatMap((r) => {
      const b = o.briefs.find((x) => x.id === r.id)
      return r.trial || r.change || b || r.pastTrials?.length || (r.canPropose && r.lastReturn)
        ? [
            {
              r,
              b,
              priority: r.change || r.trial?.pending ? 0 : r.trial?.result.paused ? 1 : b ? 2 : r.trial ? 3 : 4,
            },
          ]
        : []
    })
    .sort((a, b) => a.priority - b.priority)
  const [pending, filter] = useState(false)
  const waiting = rows.filter((x) => x.priority === 0)
  const page = usePage(
    pending ? waiting : rows,
    '优化事项',
    ({ r, b }) => r.title + ' ' + status(r, b),
    4,
    String(pending),
  )
  const safe = () =>
    panel.current?.getClientRects().length &&
    document.visibilityState === 'visible' &&
    !panel.current.querySelector('.kn-edit') &&
    !Array.from(panel.current.querySelectorAll<HTMLInputElement>('.kn-article input')).some((x) => x.value) &&
    !panel.current.contains(document.activeElement?.closest('input,textarea') ?? null)
  useEffect(() => {
    if (w.busy || w.error) return
    const tick = () => {
      if (safe() && (!planning || w.planError)) void w.run({ action: 'status' }, true)
    }
    const refresh = setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(refresh)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [planning, w.planError, w.board, w.busy, w.error])
  return (
    <section className="kg opt-center" aria-label="业务优化运营中心" ref={panel}>
      <header>
        <strong>企业收益</strong>
        <small>
          {o.source === 'synthetic' ? '演练数据 · ' : o.source === 'business' ? '签收数据 · ' : ''}
          {new Date(o.asOf).toLocaleTimeString(language())} 更新
        </small>
        <select aria-label="收益统计期间" value={period} onChange={(e) => change(Number(e.target.value))}>
          <option value={7}>近 7 天</option>
          <option value={30}>近 30 天</option>
          <option value={0}>全部时间</option>
        </select>
        <button
          className="kn-link"
          aria-label="刷新收益"
          disabled={w.busy}
          onClick={() => {
            if (!safe() && !askForConfirmation('尚有内容未提交，确定重新读取案件记录吗？')) return
            void w.run({ action: 'status' }, true)
          }}
        >
          <RefreshCw size={15} />
        </button>
      </header>
      <Summary p={p} o={o} />
      <header className="opt-inbox">
        <strong>实验与审核</strong>
        <small>{waiting.length} 项待审</small>
        <button className="kn-link" aria-pressed={pending} onClick={() => filter(!pending)}>
          {pending ? '查看全部' : '只看待审'}
        </button>
      </header>
      <small role="status">
        {planning
          ? w.planError
            ? w.planError
            : w.board?.memory?.ai
              ? 'AI 正在根据返工和贡献变化拟定实验…'
              : '正在生成本地实验草案…'
          : '实验与审核按完整阶段查看，不受上方日期筛选影响。'}
      </small>
      {page.controls}
      {page.rows.map(({ r, b }) => (
        <Experiment
          key={[r.id, r.revision, r.change?.id, r.trial?.stamp, r.trial?.pending?.id, b?.key].join(':')}
          r={r}
          b={b}
          o={o}
          w={w}
        />
      ))}
      {!page.rows.length && !page.controls && (
        <p className="opt-empty">{pending ? '目前没有待审核的决定。' : '目前没有试用或待审事项。'}</p>
      )}
    </section>
  )
}

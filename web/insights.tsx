import { assistantText } from './i18n/dialogue.ts'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, RefreshCw, ScanLine } from 'lucide-react'
import type { Decision, InsightReport } from '../src/insights.ts'
import type { Metrics, Option } from '../src/insight-metrics.ts'
import { api } from './data.ts'
import './insights.css'

const labels = { O04: '退货物流', O09: '退款到账', R12: '成本分摊' }
const causes = { O04: '物流不匹配', O09: '实退金额与申请不符', R12: '成本仍为暂估' }
const focus = { rules: '规则一致性', review: '审核效率', rate: '补证频率', money: '经营贡献' }
const yuan = (value: number) => '¥' + (value / 100).toFixed(2)
const percent = (a: number, b: number) => (b ? Math.round((a / b) * 100) + '%' : '暂无样本')
const scope = (m: Pick<Metrics, 'total' | 'excluded'>) =>
  m.total + ' 份已签收案卷' + (m.excluded ? ' · 排除 ' + m.excluded + ' 份无效依据' : '')
function headline(m: Metrics) {
  const conflict = m.stats.some((t) => t.conflicts.length)
  const late = m.stats.reduce((n, t) => n + t.review.overdue, 0)
  const risk = m.options.find((o) => o.key === 'coverage')
  if (m.money.mismatch) return '有 ' + m.money.mismatch + ' 份经营贡献与签收公式不符'
  if (conflict) return '发现无法同时满足的续办条件'
  if (late) return late + ' 份补证待审超过 30 分钟'
  if (risk) return risk.covered + ' 份已知成本偏差可纳入复核'
  if (m.money.changed) return m.money.changed + ' 份案卷签收经营贡献与初算有差异'
  if (m.stats.some((t) => t.review.slow || t.review.rework)) return '审核时长或退回比例达到观察线'
  const high = m.stats.filter((t) => t.high)
  if (high.length) return high.map((t) => labels[t.node]).join('、') + '补证率偏高'
  if (m.stats.some((t) => t.extra || t.missed)) return '当前规则与历史补证结果有差异'
  return m.total - m.excluded < m.baseline.minCases ? '可用案卷不足，继续观察' : '本次未检出明显异常'
}
function Findings({ data: m }: { data: Decision['metrics'] }) {
  const count = m.stats.reduce((n, t) => n + t.conflicts.length, 0)
  const drift = m.stats.reduce((n, t) => n + t.missed + t.extra, 0)
  const high = m.stats.filter((t) => t.high).length
  const slow = m.stats.filter((t) => t.review.slow).length
  const redo = m.stats.filter((t) => t.review.rework).length
  const money = m.money
  return (
    <div className="observations">
      <details>
        <summary>
          规则冲突<b>{count ? count + ' 处冲突' : drift ? drift + ' 次历史差异' : '未检出冲突'}</b>
        </summary>
        {m.stats.map((t) => (
          <p key={t.node}>
            {labels[t.node]}　
            {t.conflicts.length
              ? t.conflicts.map((c) => c.entry + ' · ' + c.field).join('、')
              : t.compared
                ? '按当前规则回放 ' + t.compared + ' 份，少触发 ' + t.missed + ' 次，多触发 ' + t.extra + ' 次'
                : '缺少可比记录'}
          </p>
        ))}
        <small>
          核对同一入口、同一字段的条件是否互斥。跨版本判定变化单独统计。遇到硬冲突，请先核对字段映射和阈值。
        </small>
      </details>
      <details>
        <summary>
          审核瓶颈<b>{slow ? slow + ' 个节点超时' : redo ? redo + ' 个节点退回较多' : '未见积压'}</b>
        </summary>
        {m.stats.map(({ node, review: r }) => (
          <p key={node}>
            {labels[node]}　待审 {r.pending}，超时 {r.overdue}。退回 {r.rejected}/{r.decided} 次
            {r.decided ? '，九成在 ' + r.p90 + ' 秒内处理' : ''}
          </p>
        ))}
        <small>
          每次提交到审核决定独立计时。观察线为 30 分钟，或至少 5 次决定中退回达
          25%。优先核查集中退回原因和岗位覆盖，演练包含主动驳回。
        </small>
      </details>
      <details open>
        <summary>
          补证率<b>{high ? high + ' 个节点偏高' : '未达到观察线'}</b>
        </summary>
        {m.stats.map((t) => (
          <div className="rate-row" key={t.node}>
            <div>
              <strong>{labels[t.node]}</strong>
              <span>
                {t.needs} / {t.visited}
              </span>
              <b>{percent(t.needs, t.visited)}</b>
            </div>
            <div className="rate-track">
              <i style={{ width: t.visited ? percent(t.needs, t.visited) : 0 }} />
            </div>
            <small>
              {t.byEntry
                .map((v) => (v.entry === 'native' ? '原生 ' : 'Agent ') + v.needs + '/' + v.visited)
                .join(' · ')}
              　{causes[t.node]} {t.reasons} 份
            </small>
          </div>
        ))}
        <small>
          按经过该节点的案卷去重。至少 6 份且补证率达 50% 时提示。先核对原始字段与验真数据的更新时间。
        </small>
      </details>
      <details>
        <summary>
          经营贡献
          <b>
            {money.mismatch
              ? money.mismatch + ' 份核对异常'
              : money.compared
                ? money.changed + ' / ' + money.compared + ' 份偏差'
                : '暂无可比金额'}
          </b>
        </summary>
        <p>
          以签收毛利减原始变动费用为初算值。签收贡献偏差达到 5 元的案卷中，{money.lower} 份调低，
          {money.changed - money.lower} 份调高。绝对差额合计 {yuan(money.absolute)}。
        </p>
        <small>
          另有 {money.mismatch}{' '}
          份签收贡献与签收毛利减最终变动费用不符，已单独列出。请核查分摊版本与暂估转实记录。
        </small>
      </details>
    </div>
  )
}
function Benefits({ option: o }: { option: Option }) {
  return (
    <div className="estimated">
      {o.polls > 0 && (
        <p>
          同等请求量下，验真等待合计预计减少 <b>{o.waitMinutes} 分钟</b>，每天约增加 {o.polls} 次同步。
        </p>
      )}
      {o.previous && (
        <p>
          采用 R{o.previous.rev} 的上限，预计新增 <b>{o.extraReviews} 次复核</b>，覆盖 {o.covered}{' '}
          份已知偏差，绝对差额 {yuan(o.coveredFen)}。
        </p>
      )}
      <small>
        以当前生效规则为回放基准。{o.polls > 0 ? '假设每次补证等一次同步且到达时间均匀。' : ''}
        {o.previous ? '覆盖额按历史案卷计，不代表新增利润。' : ''}
      </small>
    </div>
  )
}
export function DecisionSummary({ decision: d }: { decision: Decision }) {
  return (
    <div className="decision-summary">
      <Benefits option={d.option} />
      <details>
        <summary>洞察依据 · {scope(d.metrics)}</summary>
        {d.advice && <p>模型推测 · {assistantText(d.advice.value.hypothesis, d.advice.display?.hypothesis)}</p>}
        <Findings data={d.metrics} />
        <small>收益按同一批案卷比较生效规则与建议。下方历史回放以各案当时的实际补证为基准。</small>
      </details>
    </div>
  )
}
type Select = { option: Option['key']; stamp: string }
function Options({
  report,
  confirm,
  busy,
}: {
  report: InsightReport
  confirm: (choice: Select) => void
  busy: boolean
}) {
  const [key, choose] = useState<Option['key']>()
  const opts = report.metrics.options
  const option = opts.find((t) => t.key === key) ?? opts[0]
  if (!option) return <p>暂无可直接模拟的调整。展开各项依据查看排查建议。</p>
  return (
    <>
      <h3>比较优化方案</h3>
      <div className="ins-options" role="group" aria-label="优化方案">
        {opts.map((t) => (
          <button key={t.key} disabled={busy} aria-pressed={t === option} onClick={() => choose(t.key)}>
            {t.key === 'both' ? '组合方案' : t.title}
          </button>
        ))}
      </div>
      <div className="ins-lines">
        {option.changes.map((t) =>
          t.kind === 'feed' || t.kind === 'route' ? (
            <p key={t.kind + t.node}>
              {labels[t.node]}
              <strong>
                {t.kind === 'feed' ? '每 ' + t.every + ' 分钟同步' : '未分摊上限 ' + yuan(t.thresholdFen!)}
              </strong>
            </p>
          ) : null,
        )}
      </div>
      <Benefits option={option} />
      <button
        disabled={busy}
        className="primary"
        onClick={() => confirm({ stamp: report.stamp, option: option.key })}
      >
        {busy ? '正在模拟…' : '确认并模拟'}
        <ArrowRight size={15} />
      </button>
      <small>模拟通过后由你提交审核，当前配置保持不变。</small>
    </>
  )
}

export function Insights({
  space,
  busy,
  confirm,
  onRecord,
}: {
  space: string
  busy: boolean
  confirm: (x: Select) => void
  onRecord: (id: string) => void
}) {
  const [data, set] = useState<InsightReport>()
  const [open, expand] = useState(false)
  const [waiting, wait] = useState(false)
  const [failure, warn] = useState('')
  const [nonce, refresh] = useState(0)
  useEffect(() => {
    let stopped = false,
      running = false
    const scan = async () => {
      if (stopped || running || document.hidden) return
      running = true
      try {
        const fetchReport = (localOnly: boolean): Promise<InsightReport> =>
          api('/api/center/insights', space, { localOnly })
        const quick = await fetchReport(true)
        if (stopped) return
        warn('')
        set((prev) => (prev?.stamp === quick.stamp ? prev : quick))
        if (quick.aiEnabled) {
          wait(true)
          const full = await fetchReport(false)
          if (!stopped) set(full)
        }
      } catch {
        if (!stopped) warn('洞察暂不可用，请重新分析。')
      } finally {
        running = false
        if (!stopped) wait(false)
      }
    }
    void scan()
    const tick = setInterval(scan, 180000)
    document.addEventListener('visibilitychange', scan)
    return () => {
      stopped = true
      clearInterval(tick)
      document.removeEventListener('visibilitychange', scan)
    }
  }, [space, nonce])
  const show = (v: boolean) => {
    expand(v)
    window.scrollTo(0, 0)
  }
  const retry = (
    <button aria-label="重新分析" onClick={() => refresh(nonce + 1)} disabled={busy}>
      <RefreshCw size={14} />
      重新分析
    </button>
  )
  if (failure)
    return (
      <div className="cc-line" role="alert">
        {failure}
        {retry}
      </div>
    )
  if (!data) return <small role="status">正在核对业务记录…</small>
  const title = headline(data.metrics)
  if (!open)
    return (
      <div className="insights">
        <button className="ins-brief" disabled={busy} onClick={() => show(true)} aria-label="查看业务洞察">
          <ScanLine size={20} />
          <span>
            <b>业务洞察</b>
            {title}
          </span>
          <small>{scope(data.metrics)}</small>
          <ChevronRight size={16} />
        </button>
      </div>
    )
  const ai = data.advice
  const after = data.outcome
  return (
    <div className="insights" data-open="true">
      <div className="cc-line">
        <button disabled={busy} onClick={() => show(false)}>
          <ArrowLeft size={15} />
          返回对话
        </button>
        {retry}
      </div>
      <h1>{title}</h1>
      <p>
        业务洞察　·　R{data.ruleRev ?? 0}　·　{scope(data.metrics)}　·　原生工作流和 Agent
      </p>
      <div className="ins-layout">
        <section aria-label="洞察依据">
          <Findings data={data.metrics} />
        </section>
        <section aria-label="收益模拟">
          {ai ? (
            <div className="ins-advice">
              <b>AI 推测 · {focus[ai.value.focus]}</b>
              <p>{assistantText(ai.value.hypothesis, ai.display?.hypothesis)}</p>
              <p>{assistantText(ai.value.next, ai.display?.next)}</p>
              <small>{ai.receipt.model} · 仅使用汇总指标</small>
            </div>
          ) : (
            <p role="status">
              {waiting
                ? '模型正在分析汇总指标…'
                : data.aiEnabled
                  ? '本次采用本地指标分析'
                  : '本地分析 · 模型未启用'}
            </p>
          )}
          {after && (
            <div className="ins-advice" aria-label="发布后跟踪">
              <h3>发布后跟踪 · R{data.ruleRev}</h3>
              <p>
                本窗口内新签收 {after.native + after.agent} 份，原生 {after.native} 份，Agent {after.agent} 份。
              </p>
              {after.comparable > 0 && (
                <p>
                  对照 R{after.previous}，{after.comparable} 份可比案卷中有 {after.newChecks}{' '}
                  份新增分摊复核。其中 {after.changed} 份达到偏差观察线，绝对差额 {yuan(after.absolute)}。
                </p>
              )}
              <button disabled={busy} onClick={() => onRecord(after.id)}>
                查看已发布方案
                <ChevronRight size={14} />
              </button>
            </div>
          )}
          <Options key={data.stamp} report={data} confirm={confirm} busy={busy} />
        </section>
      </div>
    </div>
  )
}

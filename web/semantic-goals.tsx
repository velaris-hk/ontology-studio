import { useState } from 'react'
import { Target, ChevronDown, FileText, ArrowRight, RefreshCw } from 'lucide-react'
import {
  goalPrompt,
  indicators,
  isQuality,
  type Goals,
  type Spec,
  type SemanticGoal,
  type Reading,
  type Snapshot,
  type Indicator,
  type GoalStep,
} from '../examples/semantic-goals.ts'
import type { Tuning } from '../examples/semantic-trial.ts'
import type { Control } from './workspace.tsx'
import { language, t } from './i18n/locale.ts'
import './semantic-goals.css'

const labels = {
  pending: '等待目标审核',
  active: '目标执行中',
  finished: '已到期',
  stopped: '已停止追踪',
  returned: '已退回',
  withdrawn: '已撤回',
}
const actions = {
  approve: '批准并开始追踪',
  stop: '结束目标',
  withdraw: '撤回目标',
  return: '退回目标',
  report: '立即生成复盘',
}
const kinds = { opening: '首次复盘', scheduled: '定期复盘', requested: '即时复盘', final: '到期复盘' }
const date = (s: string) =>
  new Date(s).toLocaleString(language() === 'en' ? 'en-US' : 'zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const names = (ids: Indicator[]) => ids.map((k) => t(indicators[k].label)).join(' · ')
function amount(k: Indicator, n: number | null, diff = false) {
  if (n == null) return '—'
  const unit = indicators[k].unit
  const number = n.toLocaleString(language() === 'en' ? 'en-US' : 'zh-CN', { maximumFractionDigits: 2 })
  if (unit === 'CNY') return '¥' + number
  if (unit === 'min') return number + ' ' + t('分钟')
  return number + (diff ? (language() === 'en' ? ' pp' : ' 个百分点') : '%')
}
function Scope({ spec }: { spec: Spec }) {
  const cases = spec.targets.some((x) => !isQuality(x.metric) && x.metric !== 'publication')
  return (
    <div className="sg-scope">
      <span>
        {t('期限')} {spec.days} {t('天')}
      </span>
      <span>
        {t('巡检间隔')} {spec.hours} {t('小时')}
      </span>
      <span>
        {t('复盘间隔')} {spec.reportDays} {t('天')}
      </span>
      {cases && <b>{spec.simulation ? '仅演练案件' : '仅正式案件'}</b>}
    </div>
  )
}
function Table({
  spec,
  base,
  current,
  prior,
}: {
  spec: Spec
  base: Reading[]
  current?: Reading[]
  prior?: Reading[]
}) {
  const visible = current ?? base
  return (
    <div className="sg-table">
      {spec.targets.map(({ metric: k, value }, i) => {
        const r = visible[i],
          p = prior?.[i],
          gap = r.gap
        const done = gap === 0
        return (
          <div key={k} className="sg-row">
            <div className="sg-name">
              <strong>{indicators[k].label}</strong>
              <small>
                {t('样本量')} {r.samples}
              </small>
            </div>
            <div>
              <small>{current ? '当前值' : '基线值'}</small>
              <b>{amount(k, r.value)}</b>
            </div>
            <div>
              <small>{t('目标值')}</small>
              <b>
                {indicators[k].up ? '≥ ' : '≤ '}
                {amount(k, value)}
              </b>
            </div>
            <div className={gap === null ? 'sg-muted' : done ? 'sg-ok' : 'sg-gap'}>
              <small>
                {gap === null ? '待采样' : done ? '已达标' : indicators[k].up ? '还需提高' : '还需降低'}
              </small>
              <b>{gap === null ? '—' : done ? '✓' : amount(k, gap, true)}</b>
            </div>
            {current && (
              <small className="sg-prior">
                {t('基线值')} {amount(k, base[i].value)}
                {p && (
                  <>
                    {' '}
                    · {t('上次巡检')} {amount(k, p.value)}
                  </>
                )}
              </small>
            )}
          </div>
        )
      })}
    </div>
  )
}
const explain = () => (
  <small>
    基线取近三十天记录。执行后只看批准以来近三十天的样本，未采样的指标不判定达标。每案经营贡献只计已签收且有金额的案件。
  </small>
)
function Brief({
  row,
  spec,
  base,
  trials,
  history = false,
}: {
  row: Snapshot
  spec: Spec
  base: Reading[]
  trials: Tuning['trials']
  history?: boolean
}) {
  const hasGaps = row.readings.some((r) => !!r.gap)
  const missing = row.readings.filter((r) => r.value === null)
  const lookup = missing.some((r) => isQuality(r.metric))
  const records = missing.some((r) => !isQuality(r.metric))
  return (
    <div className="sg-brief">
      {history && <Table spec={spec} base={base} current={row.readings} prior={row.previous} />}
      <div className="sg-scope">
        <span>待试用审核 {row.pending}</span>
        <span>灰度试用中 {row.running}</span>
        <span>已全面推广 {row.promoted}</span>
        <span>需关注 {row.risks}</span>
      </div>
      <div className="sg-advice">
        {row.risks > 0 && <p>实验出现风险，请先核对退步和异常记录。</p>}
        {row.focus.length > 0 && (
          <p>
            {t('优先改善')} · {names(row.focus)}
          </p>
        )}
        {!hasGaps && !missing.length && <p>当前样本均达标，请继续跟踪。</p>}
        {lookup && <p>请补充查询和标注，确认识别与召回效果。</p>}
        {records && <p>请在符合条件的回答下开启跟踪，关联案件或变更。</p>}
        {hasGaps && row.plans.length === 0 && !row.pending && !row.running && (
          <p>暂无符合条件的新实验，请核对已分享的短语和标注。</p>
        )}
      </div>
      {!!row.plans.length && (
        <div className="sg-plans">
          <strong>{row.planner === 'model' ? '本机 AI 建议顺序' : '按证据排序'}</strong>
          {row.plans.map((p, i) => {
            const experiment = trials.find((x) => x.id === p.id)
            return (
              <div key={p.id}>
                <span>{i + 1}.</span>
                <span translate="no">{experiment?.plan.phrases.join(' · ') || '—'}</span>
                <ArrowRight size={14} />
                <span>{names(p.metrics)}</span>
              </div>
            )
          })}
          <small>方案已进入集中审核，批准试用后才会影响查询。</small>
        </div>
      )}
      {history && (
        <div className="sg-scope">
          <span>未识别表达 {row.signals.unknown}</span>
          <span>频繁追问 {row.signals.repeat}</span>
          <span>知识召回不足 {row.signals.miss}</span>
          <span>错误匹配 {row.signals.wrong}</span>
        </div>
      )}
    </div>
  )
}

function History({ g, trials }: { g: SemanticGoal; trials: Tuning['trials'] }) {
  return (
    <>
      {g.reports.length > 0 && (
        <details className="sg-reports">
          <summary>
            <FileText size={15} /> {t('复盘记录')} · {g.reports.length}
          </summary>
          {g.reports.map((r) => (
            <details key={r.at}>
              <summary>
                {r.report ? kinds[r.report] : '巡检历史'} · {date(r.at)}
              </summary>
              <Brief row={r} spec={g.spec} base={g.baseline} trials={trials} history />
            </details>
          ))}
        </details>
      )}
      {g.decisions.length > 0 && (
        <details>
          <summary>目标审核记录</summary>
          {g.decisions.map((d, i) => (
            <p key={i}>
              {actions[d.action]} · <span translate="no">{d.note}</span>
            </p>
          ))}
        </details>
      )}
    </>
  )
}
function Decide({ w, g, canReport }: { w: Control; g: SemanticGoal; canReport: boolean }) {
  const [note, write] = useState('')
  const pending = g.stage === 'pending'
  const options: GoalStep[] = g.review
    ? pending
      ? ['approve', 'return']
      : ['stop']
    : g.mine && pending
      ? ['withdraw']
      : []
  const submit = (step: GoalStep) =>
    void w.run({
      action: 'semanticGoal',
      command: {
        step,
        request: crypto.randomUUID(),
        id: g.id,
        revision: g.revision,
        check: g.check,
        ...(step === 'report' ? {} : { note }),
      },
    })
  if (!options.length)
    return canReport ? (
      <button disabled={w.busy || g.requested} onClick={() => submit('report')}>
        {g.requested ? '复盘已排队' : '立即生成复盘'}
      </button>
    ) : null
  const review = (
    <div className="sg-form">
      <label>
        目标决策说明
        <textarea
          rows={2}
          value={note}
          onChange={(e) => write(e.target.value)}
          maxLength={240}
          disabled={w.busy}
        />
      </label>
      <div className="sg-buttons">
        {options.map((step) => (
          <button
            key={step}
            className={step === 'approve' ? 'primary' : ''}
            disabled={w.busy || note.trim().length < 3}
            onClick={() => submit(step)}
          >
            {actions[step]}
          </button>
        ))}
      </div>
    </div>
  )
  return pending && g.review ? (
    review
  ) : (
    <details>
      <summary>{pending ? '撤回目标' : '结束目标'}</summary>
      {!pending && <small>结束目标会停止目标规划。已在试用或推广的实验仍需单独处理。</small>}
      {review}
    </details>
  )
}
function Editor({ data, w }: { data: Goals; w: Control }) {
  const [text, edit] = useState(data.question ?? '')
  const same = text.trim() === data.question
  const draft = same ? data.draft : undefined
  function send() {
    const command = draft
      ? {
          step: 'submit',
          id: crypto.randomUUID(),
          request: crypto.randomUUID(),
          description: text,
          check: draft.check,
        }
      : { step: 'preview', description: text }
    void w.run({ action: 'semanticGoal', command })
  }
  return (
    <div className="sg-form">
      <label>
        描述目标
        <textarea
          disabled={w.busy}
          rows={2}
          placeholder="30 天内识别准确率达到 95%，每案经营贡献至少 120 元，每周复盘。"
          value={text}
          maxLength={2000}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      {same && data.clarify && <p role="alert">{data.clarify}</p>}
      {draft && (
        <>
          <Scope spec={draft.spec} />
          <Table spec={draft.spec} base={draft.baseline} />
          {explain()}
          <small>
            {draft.spec.personal ? '沿用已授权的个人提问与分享短语。' : '仅根据成员主动分享的短语规划实验。'}
          </small>
          <small>批准后开始后台巡检。目标、试用和推广分别审核。</small>
        </>
      )}
      <div className="sg-buttons">
        <button className="primary" onClick={send} disabled={w.busy || !text.trim()}>
          {draft ? '提交目标审核' : '预览目标'}
        </button>
      </div>
    </div>
  )
}
export function GoalPanel({ w, data }: { w: Control; data: Tuning }) {
  const goals = data.operations!.goals!
  const g = goals.current,
    p = data.operations!.patrol
  const editor = w.board!.terms!.learning!.editor
  const [open, toggle] = useState(
    !!goals.question || goalPrompt(w.board!.history.at(-1)?.question ?? '') || !!g,
  )
  if (!editor && !g && !goals.archive.length) return null
  return (
    <section className="sg" aria-label="语义目标">
      <button className="sg-title" aria-expanded={open} onClick={() => toggle(!open)}>
        <Target size={19} />
        <strong>语义目标</strong>
        <span>{g ? labels[g.stage] : editor ? '设定目标' : '历史目标'}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="sg-body">
          {g ? (
            <>
              {goals.clarify && <small>{goals.clarify}</small>}
              <Scope spec={g.spec} />
              {g.stage === 'active' && (
                <div className="sg-scope">
                  {g.latest && (
                    <span>
                      {t('上次巡检')} {date(g.latest.at)}
                    </span>
                  )}
                  {g.due && (
                    <span>
                      {t('下次复盘')} {date(g.due)}
                    </span>
                  )}
                  {g.deadline && (
                    <span>
                      {t('截止日期')} {date(g.deadline)}
                    </span>
                  )}
                  <button
                    aria-label="刷新目标"
                    disabled={w.busy}
                    onClick={() => void w.run({ action: 'optimization' })}
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              )}
              {g.stage === 'active' && p.stage !== 'active' && (
                <p role="alert">巡检已暂停或授权失效，请在巡检设置中恢复。</p>
              )}
              <Table spec={g.spec} base={g.baseline} current={g.latest?.readings} prior={g.latest?.previous} />
              {g.latest ? (
                <Brief row={g.latest} spec={g.spec} base={g.baseline} trials={data.trials} />
              ) : g.stage === 'pending' ? (
                <>
                  {explain()}
                  <small>
                    {g.spec.personal
                      ? '沿用已授权的个人提问与分享短语。'
                      : '仅根据成员主动分享的短语规划实验。'}
                  </small>
                </>
              ) : (
                <small>正在等待首次巡检，当前展示审核基线。</small>
              )}
              <Decide
                key={g.id + g.revision}
                g={g}
                w={w}
                canReport={g.mine && editor && p.stage === 'active' && !p.working && !!g.latest}
              />
              <History g={g} trials={data.trials} />
            </>
          ) : (
            editor && <Editor data={goals} w={w} />
          )}
          {!!goals.archive.length && (
            <details className="sg-archive">
              <summary>历史目标</summary>
              {goals.archive.map((item) => (
                <details key={item.id}>
                  <summary>
                    {labels[item.stage]} · {names(item.spec.targets.map((t) => t.metric))}
                  </summary>
                  <Scope spec={item.spec} />
                  <Table spec={item.spec} base={item.baseline} current={item.latest?.readings} />
                  <History g={item} trials={data.trials} />
                </details>
              ))}
            </details>
          )}
        </div>
      )}
    </section>
  )
}

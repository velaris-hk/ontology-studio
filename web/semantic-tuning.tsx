import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, ChartNoAxesCombined, RefreshCw, Scale } from 'lucide-react'
import { localizedName, normalize, type Asset } from '../examples/semantics.ts'
import {
  signalNames,
  type Signal,
  type Experiment,
  type Tuning,
  type TrialStep,
  type Idea,
} from '../examples/semantic-trial.ts'
import type { Assessment } from '../examples/learning.ts'
import type { Control } from './workspace.tsx'
import { language, t } from './i18n/locale.ts'
import { usePage } from './page-list.tsx'
import { ConfidenceNote, Outcomes } from './semantic-operations.tsx'
import './semantic-tuning.css'

const states = {
  pending: '待试用审核',
  running: '灰度试用中',
  promoted: '已全面推广',
  rolled_back: '已回滚',
  returned: '已退回',
  withdrawn: '已撤回',
}
const steps = {
  start: '批准试用',
  promote: '批准推广',
  rollback: '确认回滚',
  return: '退回方案',
  withdraw: '撤回方案',
}
const why = {
  choose: '请选择对应资产',
  model: '本机模型建议',
  correction: '参考后续提问',
  related: '相近表达',
  knowledge: '参考预期知识',
  label: '依据人工标注',
}
type RenderImpact = (report: Assessment) => ReactNode
type Props = { w: Control; data: Tuning; impact: RenderImpact }
const label = (assets: Asset[], id: string) => {
  const a = assets.find((x) => x.id === id)
  return a ? localizedName(a, language()) : id
}
function Targets({ ids, assets }: { ids: string[]; assets: Asset[] }) {
  return <span translate="no">{ids.map((id) => label(assets, id)).join(' · ') || '—'}</span>
}
function Proposal({ w, impact, data, ideas }: { ideas: Idea[] } & Props) {
  const { assets, learning } = w.board!.terms!
  const options = assets.filter((a) => a.editable && !a.stale && !a.pending)
  const [draft, set] = useState<{ keys: string[]; target: string }>()
  const [percent, split] = useState(25),
    [minimum, limit] = useState(5)
  const [proof, save] = useState<{ key: string; report: Assessment }>()
  const page = usePage(ideas, '建议调整的表达', (i) => i.phrase, 5)
  const first = ideas.find((i) => !i.conflict && i.target) ?? ideas.find((i) => !i.conflict)
  const target = draft?.target ?? first?.target ?? ''
  const keys =
    draft?.keys ??
    (first
      ? ideas
          .filter((i) => !i.conflict && (i.key === first.key || (target && i.target === target)))
          .slice(0, 4)
          .map((i) => i.key)
      : [])
  const selected = ideas.filter((i) => keys.includes(i.key))
  const articles = [...new Set(selected.flatMap((i) => i.articles.map((k) => 'knowledge:' + k)))]
  const fields = { keys, target, percent, minimum }
  const key = JSON.stringify(fields)
  const report = proof?.key === key ? proof.report : undefined
  const mismatch = selected.some((i) => ['label', 'knowledge'].includes(i.why) && target !== i.target)
  const disabled = w.busy || !target || !keys.length || mismatch
  const attempted = useRef(false)
  const [hints, cache] = useState<Tuning>()
  const model = hints?.model ?? data.model
  useEffect(() => {
    if (
      attempted.current ||
      model ||
      w.busy ||
      !learning?.modelAvailable ||
      !options.length ||
      !ideas.some((i) => !i.target && !i.conflict)
    )
      return
    attempted.current = true
    void w.run({ action: 'suggestOptimization' }).then((d) => cache(d?.terms?.learning?.tuning))
  }, [w, learning, model, ideas, options.length])
  if (!ideas.length) return <p>暂时没有可优化的个人提问。遇到错误匹配时，可在「识别与召回」标注正确结果。</p>
  return (
    <div className="opt-block">
      <div className="gl-top">
        <ChartNoAxesCombined size={17} />
        <h4>建议调整的表达</h4>
        <small>个人近期提问与成员主动分享的短语</small>
      </div>
      <small>选择同义表达，最多四条。送审后，所选表达和目标资产将对本企业的术语管理人员可见。</small>
      {model === 'unavailable' && <small>本机模型暂不可用，可手动选择资产。</small>}
      {model === 'unresolved' && <small>模型没有找到可靠匹配，请核对业务含义。</small>}
      <div className="opt-list">
        {page.rows.map((i) => {
          const on = keys.includes(i.key)
          const suggestion = hints?.ideas.find((h) => h.key === i.key) ?? i
          return (
            <label className="opt-idea" key={i.key}>
              <input
                type="checkbox"
                checked={on}
                disabled={w.busy || i.conflict || (!on && keys.length >= 4)}
                onChange={() =>
                  set({
                    keys: on ? keys.filter((k) => k !== i.key) : [...keys, i.key],
                    target: !on && !keys.length ? (suggestion.target ?? '') : target,
                  })
                }
              />
              <span>
                <strong translate="no">{i.phrase}</strong>
                <small>
                  {i.shared && <span>成员分享 · </span>}
                  {i.signals.map((s) => t(signalNames[s])).join(' · ')} × {i.count}
                </small>
              </span>
              <ArrowRight size={15} />
              <span>
                {i.conflict ? (
                  '请先核对冲突标注'
                ) : (
                  <>
                    <Targets ids={suggestion.target ? [suggestion.target] : []} assets={assets} />
                    <small>{why[suggestion.why]}</small>
                  </>
                )}
              </span>
            </label>
          )
        })}
      </div>
      {page.controls}
      {page.controls && selected.length > 0 && (
        <small>
          已选择 · <span translate="no">{selected.map((i) => i.phrase).join(' · ')}</span>
        </small>
      )}
      {options.length ? (
        <>
          <div className="opt-fields">
            <label>
              目标资产
              <select disabled={w.busy} value={target} onChange={(e) => set({ keys, target: e.target.value })}>
                <option value="">请选择对应资产</option>
                {options.map((a) => (
                  <option translate="no" key={a.id} value={a.id}>
                    {localizedName(a, language())} · {a.id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              试用比例
              <select disabled={w.busy} value={percent} onChange={(e) => split(+e.target.value)}>
                {[10, 25, 50].map((n) => (
                  <option value={n} key={n}>
                    {n}%
                  </option>
                ))}
              </select>
            </label>
            <label>
              每组最少标注人数
              <select disabled={w.busy} value={minimum} onChange={(e) => limit(+e.target.value)}>
                {(data.rehearsal ? [1, 5, 10] : [5, 10]).map((n) => (
                  <option value={n} key={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {minimum === 1 && <small>单人样本只适合演练。</small>}
          {articles.length > 0 && (
            <small>
              同时召回知识 · <Targets ids={articles} assets={assets} />
            </small>
          )}
          {mismatch && <p role="alert">标注与目标不一致，请先核对标注</p>}
          {report && impact(report)}
          <div className="gl-top">
            <button
              disabled={disabled}
              className={report ? '' : 'primary'}
              onClick={async () => {
                set({ keys, target })
                const d = await w.run({ action: 'previewOptimization', ...fields })
                const report = d?.terms?.learning?.tuning?.preview?.replay
                save(report ? { key, report } : undefined)
              }}
            >
              回放历史查询
            </button>
            {report && (
              <button
                disabled={
                  disabled ||
                  !report.changed ||
                  !!report.regressions ||
                  report.after.correct < report.before.correct ||
                  report.after.retrieved < report.before.retrieved
                }
                className="primary"
                onClick={() =>
                  void w.run({
                    action: 'submitOptimization',
                    id: crypto.randomUUID(),
                    ...fields,
                    impact: report.digest,
                  })
                }
              >
                提交试用审核
              </button>
            )}
            {report && !report.changed && <small>回放没有发现变化，请调整优化方案</small>}
            {report &&
              (!!report.regressions ||
                report.after.correct < report.before.correct ||
                report.after.retrieved < report.before.retrieved) && (
                <small>回放出现退步，请修订后再提交</small>
              )}
          </div>
        </>
      ) : (
        <p>请先发布本企业的术语或本体。</p>
      )}
    </div>
  )
}

function Results({ trial: r }: { trial: Experiment }) {
  const m = r.results
  return (
    <div className="opt-metrics">
      <div className="learn-line">
        <small>衡量指标</small>
        <strong>对照组</strong>
        <strong>试用组</strong>
      </div>
      <div className="learn-line">
        <small>已标注人数</small>
        <b>{m.controlMembers}</b>
        <b>{m.variantMembers}</b>
      </div>
      {(
        [
          ['识别覆盖率', 'resolved', 'total'],
          ['识别准确率', 'correct', 'labeled'],
          ['知识召回率', 'retrieved', 'relevant'],
        ] as const
      ).map(([name, top, all]) => (
        <div className="learn-line" key={name}>
          <small>{name}</small>
          {[m.control, m.variant].map((s, i) => (
            <span key={i}>{s[all] ? s[top] + ' / ' + s[all] : '—'}</span>
          ))}
        </div>
      ))}
      <div className="learn-counts">
        <span>
          已评估表达{' '}
          <b>
            {m.covered}/{r.plan.phrases.length}
          </b>
        </span>
        <span>同题对比</span>
        <span>
          改善 <b>{m.wins}</b>
        </span>
        <span>
          退步 <b>{m.losses}</b>
        </span>
        <span>
          已评分 <b>{m.scored}</b>
        </span>
      </div>
      {r.state === 'running' && !r.stale && (
        <strong>
          {m.recommendation === 'rollback'
            ? '出现退步，建议回滚。'
            : m.recommendation === 'promote'
              ? r.plan.minimum === 1
                ? '已达到演练条件，仅供验证操作流程。'
                : '已达到试用条件，建议审核后推广。'
              : '建议继续观察。请在「识别与召回」标注试用期间的查询。'}
        </strong>
      )}
    </div>
  )
}

export function Review({ w, trial: r, impact }: { w: Control; trial: Experiment; impact: RenderImpact }) {
  const { assets } = w.board!.terms!
  const [note, type] = useState('')
  const pending = r.state === 'pending'
  const choices: TrialStep[] = r.review
    ? pending
      ? ['start', 'return']
      : ['running', 'promoted'].includes(r.state)
        ? r.state === 'running'
          ? ['promote', 'rollback']
          : ['rollback']
        : []
    : r.mine && pending
      ? ['withdraw']
      : []
  return (
    <section className="opt-block opt-trial">
      <div className="gl-top">
        <Scale size={17} />
        <strong>{states[r.state]}</strong>
        <small>
          {r.percent}% · {t('每组最少标注人数')} {r.plan.minimum}
        </small>
      </div>
      <div className="gl-top">
        <b translate="no">{r.plan.phrases.join(' · ') || '—'}</b>
        <ArrowRight size={15} />
        <Targets ids={[r.plan.target]} assets={assets} />
      </div>
      {r.plan.expected.length > 0 && (
        <small>
          原匹配 · <Targets ids={r.plan.expected} assets={assets} />
        </small>
      )}
      {r.plan.articles.length > 0 && (
        <small>
          同时召回知识 · <Targets ids={r.plan.articles.map((k) => 'knowledge:' + k)} assets={assets} />
        </small>
      )}
      {r.waiting && <small>请先结束正在运行的语义实验</small>}
      {pending && r.goalEnded && <p role="alert">目标已结束，请退回或撤回此方案。</p>}
      {r.stale && <p role="alert">资产版本或可见范围已变化，当前查询沿用原匹配。</p>}
      {pending ? (
        impact(r.replay)
      ) : (
        <>
          <Results trial={r} />
          <ConfidenceNote trial={r} />
          {r.monitor && (
            <>
              <div className="learn-counts">
                <strong>推广后</strong>
                <span>
                  查询次数 <b>{r.monitor.variant.total}</b>
                </span>
                <span>
                  已评分 <b>{r.monitor.scored}</b>
                </span>
                <span>
                  改善 <b>{r.monitor.wins}</b>
                </span>
                <span>
                  退步 <b>{r.monitor.losses}</b>
                </span>
              </div>
              {r.state === 'promoted' && r.monitor.losses > 0 && <p role="alert">出现退步，建议回滚。</p>}
            </>
          )}
          <details>
            <summary>查看回放与审核记录</summary>
            {impact(r.replay)}
            {r.decisions.map((d, i) => (
              <p key={i}>
                {steps[d.step]} · <span translate="no">{d.note}</span>
              </p>
            ))}
          </details>
        </>
      )}
      <Outcomes trial={r} />
      {!!choices.length && (
        <>
          <label>
            决策说明
            <textarea
              disabled={w.busy}
              rows={2}
              value={note}
              maxLength={240}
              onChange={(e) => type(e.target.value)}
              placeholder="说明依据或需要修订的地方"
            />
          </label>
          <div className="gl-top">
            {choices.map((step) => (
              <button
                key={step}
                className={step === 'start' || step === 'promote' ? 'primary' : ''}
                disabled={
                  w.busy ||
                  note.trim().length < 3 ||
                  (step === 'promote' && (r.stale || r.results.recommendation !== 'promote')) ||
                  (step === 'start' && (r.stale || r.waiting || r.goalEnded))
                }
                onClick={() =>
                  void w.run({
                    action: 'decideOptimization',
                    id: r.id,
                    revision: r.revision,
                    check: r.check,
                    request: crypto.randomUUID(),
                    step,
                    note,
                  })
                }
              >
                {steps[step]}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
export function TuningDesk({ w, data, impact }: Props) {
  const busy = data.trials.find((x) => x.state === 'pending' || x.state === 'running')
  const history = usePage(
    data.trials.filter((x) => x !== busy),
    '优化记录',
    (x) => x.plan.phrases.join(' '),
    3,
  )
  const ideas = data.ideas.filter(
    (i) =>
      !data.trials.some(
        (x) => x.state === 'promoted' && x.plan.phrases.some((n) => normalize(n) === normalize(i.phrase)),
      ),
  )
  const props = { w, data, impact }
  return (
    <section className="opt" aria-label="语义优化">
      <div className="gl-top">
        <h4>近三十天的查询信号</h4>
        <small>企业最近一千次有效查询，可重复计数</small>
        <button
          className="gl-compare"
          onClick={() => void w.run({ action: 'optimization' })}
          disabled={w.busy}
          aria-label="刷新实验"
        >
          <RefreshCw size={15} />
        </button>
      </div>
      <div className="opt-counts">
        {(Object.keys(signalNames) as Signal[]).map((s) => (
          <div key={s}>
            <b>{data.counts[s]}</b>
            <small>{signalNames[s]}</small>
          </div>
        ))}
      </div>
      {busy ? (
        <Review w={w} trial={busy} key={busy.id + busy.revision} impact={impact} />
      ) : w.board!.terms!.learning!.editor ? (
        <Proposal {...props} ideas={ideas} />
      ) : (
        <p>当前没有待审核或进行中的试用。</p>
      )}
      {history.rows.length > 0 && (
        <>
          <h4>优化记录</h4>
          {history.rows.map((x) => (
            <Review w={w} trial={x} key={x.id + x.revision} impact={impact} />
          ))}
          {history.controls}
        </>
      )}
    </section>
  )
}

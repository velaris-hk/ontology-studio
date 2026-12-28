import { language } from './i18n/locale.ts'
import { useState } from 'react'
import type { Report } from '../examples/governance.ts'
import {
  actionNames,
  type Trial,
  type TrialScope,
  type TrialPlan,
  type TrialAction,
  type Pair,
} from '../examples/knowledge-trial.ts'
import type { Control } from './workspace.tsx'
import { useUnsaved } from './edit-guard.ts'
import { value, labels } from './knowledge-impact.tsx'
import './knowledge-trial.css'

const profile = (key: string) =>
  key === 'operator' ? '业务经办' : key === 'owner' ? '建模管理员' : '全部办理身份'
export function RolloutForm({
  r,
  scope,
  experiment,
  set,
}: {
  r: Report
  experiment?: boolean
  scope?: TrialScope
  set: (v?: TrialScope) => void
}) {
  const opts = r.options
  if (!opts) return null
  const patch = (p: Partial<TrialScope>) => scope && set({ ...scope, ...p })
  return (
    <div className="kt-config">
      <label>
        发布方式
        <select
          disabled={experiment}
          aria-label="发布方式"
          value={scope ? 'trial' : 'all'}
          onChange={(e) =>
            set(
              e.target.value === 'trial'
                ? {
                    unit: '',
                    post: '',
                    profile: '',
                    scenario: r.scenario ?? null,
                    orgVersion: opts.version,
                    percent: 20,
                    minimum: 10,
                    limit: 10,
                  }
                : undefined,
            )
          }
        >
          <option value="all">审核后向原授权范围发布</option>
          <option value="trial">{r.scenario ? '先小范围试用' : '演练试用与审核'}</option>
        </select>
      </label>
      {scope && (
        <>
          <small>
            {scope.scenario
              ? '仅在「' + r.title + '」对应的场景分组。范围外的案件沿用原版。'
              : '未绑定案件流程。此演练仅验证范围与审核，不分配案件或计算收益。'}
          </small>
          <div className="kt-fields">
            <label>
              所属组织
              <select value={scope.unit} onChange={(e) => patch({ unit: e.target.value })}>
                <option value="">全部组织</option>
                {opts.units.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              智脉岗位
              <select value={scope.post} onChange={(e) => patch({ post: e.target.value })}>
                <option value="">全部岗位</option>
                {opts.posts.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              办理身份
              <select value={scope.profile} onChange={(e) => patch({ profile: e.target.value })}>
                {!experiment && <option value="">全部办理身份</option>}
                {opts.profiles.map((x) => (
                  <option key={x} value={x}>
                    {profile(x)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!opts.units.length && !opts.posts.length && (
            <small>本空间暂无已发布的组织岗位，可按办理身份限定范围。</small>
          )}
          <label>
            新版案件比例 · {scope.percent}%
            <input
              aria-label="新版案件比例"
              type="range"
              min="1"
              max={experiment ? 50 : 99}
              value={scope.percent}
              onChange={(e) => patch({ percent: Number(e.target.value) })}
            />
          </label>
          <Split percent={scope.percent} />
          <details>
            <summary>样本量与风险上限</summary>
            <div className="kt-fields">
              <label>
                每组最低样本数
                <input
                  type="number"
                  min={2}
                  max={100000}
                  value={scope.minimum || ''}
                  onChange={(e) => patch({ minimum: Number(e.target.value) })}
                />
              </label>
              <label>
                返工率上升上限（百分点）
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={scope.limit || ''}
                  onChange={(e) => patch({ limit: Number(e.target.value) })}
                />
              </label>
            </div>
            <small>
              达到样本量后，返工升幅触及上限、处理时长增加超过
              25%、审核次数增加或经营贡献下降时，暂停分组。需另一位审核人确认后才能调整版本。
            </small>
          </details>
        </>
      )}
    </div>
  )
}

function Split({ percent }: { percent: number }) {
  return (
    <div className="kt-split">
      <span>原版 {100 - percent}%</span>
      <span>新版 {percent}%</span>
      <div aria-hidden>
        <i style={{ width: percent + '%' }} />
      </div>
    </div>
  )
}
export function ScopeNote({ p }: { p: TrialPlan }) {
  return (
    <div className="kt-scope">
      <strong>{p.scenario ? '试用范围 · ' + p.scenario : '仅演练权限 · 未绑定案件流程'}</strong>
      <p>
        {p.unitName} · {p.postName} · {profile(p.profile)}
      </p>
      <Split percent={p.percent} />
      <small>
        每组至少 {p.minimum} 案，返工率升幅上限 {p.limit} 个百分点。两种入口分别分组。
      </small>
    </div>
  )
}
function Table({ pair }: { pair: Pair }) {
  const { control: a, variant: b } = pair
  if (!a.assigned && !b.assigned) return <p>暂未分配案件，签收后将自动显示对照结果。</p>
  return (
    <>
      <table aria-label="同期原版和新版对照">
        <thead>
          <tr>
            <th scope="col">每案均值</th>
            <th scope="col">原版</th>
            <th scope="col">新版</th>
            <th scope="col">变化</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">已纳入</th>
            <td>{a.cases} 案</td>
            <td>{b.cases} 案</td>
            <td>—</td>
          </tr>
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => {
            const x = a[k],
              y = b[k],
              d = x === null || y === null ? null : y - x
            return (
              <tr key={k}>
                <th scope="row">{labels[k]}</th>
                <td>{value(k, x)}</td>
                <td>{value(k, y)}</td>
                <td data-caution={(d !== null && (k === 'contributionFen' ? d < 0 : d > 0)) || undefined}>
                  {value(k, d, true)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <small>
        已分组 {a.assigned + b.assigned} 案，未办结 {a.pending + b.pending}，失败 {a.failed + b.failed}
        ，无效或资料不全 {a.excluded + b.excluded}。
      </small>
      {a.cases > 0 && b.cases > 0 && (
        <p className="kt-saving">
          按新版 {b.cases} 案折算，审核费用
          {a.costFen === null || b.costFen === null
            ? '未定价'
            : (a.costFen >= b.costFen ? '少支出 ' : '多支出 ') +
              value('costFen', Math.abs(a.costFen - b.costFen) * b.cases)}
          ，经营贡献差额 {value('contributionFen', (b.contributionFen! - a.contributionFen!) * b.cases, true)}。
        </p>
      )}
    </>
  )
}
function Actions({ r, t, w, wait }: { r: Report; t: Trial; w: Control; wait?: boolean }) {
  const [step, choose] = useState<TrialAction | ''>(
    wait
      ? ''
      : t.result.safeToGrow && t.result.advice === 'expand' && t.percent < 99
        ? 'expand'
        : t.result.advice === 'rollback'
          ? 'rollback'
          : 'revise',
  )
  const [show, open] = useState(false)
  const [number, set] = useState(Math.min(99, t.percent + 10))
  const [text, edit] = useState('')
  const [request] = useState(() => crypto.randomUUID())
  const p = t.pending,
    invalid = text.trim().length < 3 || w.busy
  const base = { id: r.id, trial: t.id, stamp: t.stamp }
  const decide = (decision: string) =>
    void w.run({ ...base, action: 'decideTrial', request: p!.id, step: decision, note: text })
  useUnsaved((show || !!text) && !w.busy)
  if (p)
    return (
      <div className="kt-pending">
        <strong>
          待审核 · {actionNames[p.action]}
          {p.percent ? '至 ' + p.percent + '%' : ''}
        </strong>
        <p>{p.reason}</p>
        {p.stale && <small role="alert">案件或权限已变化，请退回后重新核对。</small>}
        {(p.canReview || p.canCancel) && (
          <>
            <label>
              {p.canReview ? '试用审核意见' : '撤回说明'}
              <input maxLength={240} value={text} onChange={(e) => edit(e.target.value)} />
            </label>
            <div className="ws-actions">
              {p.canReview ? (
                <>
                  <button className="primary" disabled={invalid || p.stale} onClick={() => decide('approve')}>
                    确认执行试用决定
                  </button>
                  <button disabled={invalid} onClick={() => decide('reject')}>
                    退回决定
                  </button>
                </>
              ) : (
                <button disabled={invalid} onClick={() => decide('cancel')}>
                  撤回决定
                </button>
              )}
            </div>
          </>
        )}
      </div>
    )
  if (!t.canRequest) return null
  if (!show)
    return (
      <div className="ws-actions">
        <button disabled={w.busy} onClick={() => open(true)}>
          调整试用
        </button>
      </div>
    )
  return (
    <div className="kn-edit">
      <label>
        下一步
        <select value={step} onChange={(e) => choose(e.target.value as TrialAction)}>
          {wait && (
            <option disabled value="">
              选择要提交的调整
            </option>
          )}
          {(Object.keys(actionNames) as TrialAction[]).map((k) => (
            <option
              key={k}
              value={k}
              disabled={
                (k === 'expand' || k === 'promote') &&
                (!t.result.safeToGrow || (k === 'expand' && t.percent >= 99))
              }
            >
              {actionNames[k]}
            </option>
          ))}
        </select>
      </label>
      {step === 'expand' && (
        <label>
          扩大至（%）
          <input
            type="number"
            value={number || ''}
            min={t.percent + 1}
            max={99}
            onChange={(e) => set(Number(e.target.value))}
          />
        </label>
      )}
      <small>
        {!step
          ? '默认继续观察，无需提交。'
          : step === 'promote'
            ? '结束试用，原授权范围内的所有新案件都将使用新版。'
            : step === 'expand'
              ? '仍限定原试用范围，后续案件按新比例分组。'
              : step === 'revise'
                ? '先恢复原版，再编辑修订草稿，修改后的内容需重新送审。'
                : '恢复试用前的内容和有效期，已发起的案件保留原引用。'}
      </small>
      <label>
        调整原因
        <input maxLength={240} value={text} onChange={(e) => edit(e.target.value)} />
      </label>
      <div className="ws-actions">
        <button
          className="primary"
          disabled={
            invalid ||
            !step ||
            (step === 'expand' && (!Number.isInteger(number) || number <= t.percent || number >= 100))
          }
          onClick={() =>
            void w.run({
              ...base,
              action: 'requestTrial',
              request,
              step,
              percent: step === 'expand' ? number : undefined,
              reason: text,
            })
          }
        >
          提交试用决定
        </button>
        <button
          onClick={() => {
            open(false)
            edit('')
          }}
        >
          取消
        </button>
      </div>
    </div>
  )
}

const names = { all: '全部入口', native: '工作流', agent: 'Agent' }
export function TrialView({ w, r, t, uncertain }: { w: Control; r: Report; t: Trial; uncertain?: boolean }) {
  const [kind, select] = useState<keyof typeof names>('all')
  const { result: res } = t,
    active = t.state === 'running',
    wait = uncertain && res.advice === 'expand'
  return (
    <section className="ki kt" aria-label="知识试用对照">
      <div className="ki-title">
        <strong>
          V{t.base} 与 V{t.version} · {t.percent}% 试用
        </strong>
        {res.synthetic && <span>演练数据</span>}
        <select
          aria-label="按入口查看试用"
          value={kind}
          onChange={(e) => select(e.target.value as keyof typeof names)}
        >
          {(Object.keys(names) as (keyof typeof names)[]).map((k) => (
            <option key={k} value={k}>
              {names[k]}
            </option>
          ))}
        </select>
      </div>
      {active && (
        <div className="kt-call" data-hold={res.paused || undefined}>
          <b>
            {res.paused ? '已暂停分组 · ' : ''}
            {wait || res.advice === 'wait' ? '继续观察' : '建议' + actionNames[res.advice]}
          </b>
          <p>
            {wait
              ? '部分指标改善，两个入口的返工数据尚不足以支持推广。请继续收集同阶段样本。'
              : res.risks.length > 1
                ? res.risks[0]
                : res.summary}
          </p>
          {res.risks.length > 1 && (
            <details>
              <summary>查看全部 {res.risks.length} 项提醒</summary>
              {res.risks.map((x) => (
                <p key={x}>{x}</p>
              ))}
            </details>
          )}
        </div>
      )}
      {t.plan.scenario ? (
        <>
          {res.stage && (
            <>
              <b>本阶段样本</b>
              <Table pair={res.stage[kind]} />
              <details className="ki-detail">
                <summary>查看各阶段累计</summary>
                <Table pair={res[kind]} />
              </details>
            </>
          )}
          {!res.stage && <Table pair={res[kind]} />}
          <small>
            当前阶段独立计算。审核成本按送审单价估算，经营贡献沿用签收值。
            {Math.min((res.stage ?? res).all.variant.cases, (res.stage ?? res).all.control.cases) < 10
              ? '样本少，仅供观察。'
              : '观察差异不代表因果。'}
          </small>
        </>
      ) : (
        <p>此知识未绑定案件流程，仅演练权限与审核。没有可比样本。</p>
      )}
      <details className="ki-detail">
        <summary>范围、版本与决定记录</summary>
        <ScopeNote p={{ ...t.plan, percent: t.percent }} />
        <small>
          初始比例 {t.plan.percent}% · 当前第 {t.phase} 阶段 · {new Date(t.started).toLocaleDateString(language())}{' '}
          开始
        </small>
        <p>
          原版 V{t.base}　{t.original}
        </p>
        <p>
          新版 V{t.version}　{t.wording}
        </p>
        {t.history.map((h, i) => (
          <details key={i}>
            <summary>
              {actionNames[h.action]}
              {h.percent ? '至 ' + h.percent + '%' : ''} ·{' '}
              {h.state === 'approved' ? '已执行' : h.state === 'cancelled' ? '已撤回' : '已退回'}
            </summary>
            <small>{new Date(h.at).toLocaleString(language())}</small>
            <p>申请　{h.reason}</p>
            <p>处理意见　{h.note}</p>
            <Table pair={h.comparison} />
          </details>
        ))}
      </details>
      {active && <Actions wait={wait} r={r} w={w} t={t} key={t.phase + ':' + (t.pending?.id ?? 'new')} />}
    </section>
  )
}

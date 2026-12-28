import { language } from './i18n/locale.ts'
import { RuntimeDesk } from './runtime-desk.tsx'
import { useEffect, useState, useRef } from 'react'
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  FlaskConical,
  RotateCw,
  ShieldCheck,
} from 'lucide-react'
import type { RolloutView } from '../src/governance.ts'
import type { Safeguards } from '../src/rollout.ts'
import type { LimitsView, Limits } from '../src/partner-limits.ts'
import type { Assessment } from '../src/tuning.ts'
import { api } from './data.ts'
import './release-desk.css'
type Common = {
  space: string
  owner: boolean
  wait: (task: () => Promise<void>) => Promise<void>
  say: (text: string) => void
  back?: () => void
}
const when = (time: string | null) =>
  time
    ? new Date(time).toLocaleString(language(), {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '等待首次巡检'
const states = {
  pending: '待审核',
  watch: '持续巡检',
  canary: '灰度中',
  full: '全量观察',
  rolled: '已回滚',
  blocked: '已暂停',
  rejected: '未启动',
  finished: '已结束',
}
const labels = {
  start: '启动',
  expand: '扩大至 50%',
  promote: '全量发布',
  finish: '结束观察',
  rollback: '回滚原版',
}

export function Launch({
  space,
  item,
  model,
  wait,
  done,
}: {
  space: string
  item: Assessment
  model: boolean
  wait: Common['wait']
  done: (id: string) => void
}) {
  const [config, change] = useState<Safeguards>({
    percent: 10,
    minimum: 20,
    minutes: 15,
    warnings: Math.max(
      5,
      Math.min(
        500,
        item.metrics.reduce((n, m) => n + m.max, 0),
      ),
    ),
    ms: 5000,
  })
  const [experiment, choose] = useState(!!item.tips.length)
  const submit = () =>
    wait(async () => {
      const result = experiment
        ? await api('/api/tuning', space, {
            action: 'trial',
            id: item.id,
            model,
            evidence: item.evidence,
            rollout: config,
          })
        : await api('/api/governance', space, { action: 'watch', id: item.id, version: item.version, config })
      done(result.id)
    })
  const field = (key: Exclude<keyof Safeguards, 'percent'>, label: string, min: number, max: number) => (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={config[key]}
        onChange={(e) => change({ ...config, [key]: Number(e.target.value) })}
      />
    </label>
  )
  return (
    <details className="gv-setup" open={item.watching || undefined}>
      <summary>持续巡检与灰度实验</summary>
      {item.watching && <p>灰度获批后将接替原版巡检，并使用本次设定的保护条件。</p>}
      <p>每轮重新读取已授权的输入。巡检单独计数，不会增加正常运行的样本量。</p>
      {item.tips.length > 0 && !item.watching && (
        <label>
          <input type="checkbox" checked={experiment} onChange={(e) => choose(e.target.checked)} />
          将建议与 V{item.version} 对照试用
        </label>
      )}
      <div className="gv-form">
        {field('minutes', '巡检间隔（分钟）', 1, 1440)}
        {field('warnings', '单次告警上限（条）', 0, 500)}
        {field('ms', '节点总耗时上限（毫秒）', 100, 120000)}
        {experiment && (
          <>
            <label>
              新版试用比例
              <select
                aria-label="新版试用比例"
                value={config.percent}
                onChange={(e) =>
                  change({ ...config, percent: Number(e.target.value) as Safeguards['percent'] })
                }
              >
                {[10, 25, 50].map((n) => (
                  <option value={n} key={n}>
                    {n}%
                  </option>
                ))}
              </select>
            </label>
            {field('minimum', '每组最少运行次数', 1, 10000)}
          </>
        )}
      </div>
      <p>
        {experiment
          ? '审核通过后分配编排运行请求。新版执行失败、告警或耗时超限会自动恢复原版。扩大试用和全量发布须再次审核。'
          : '审核通过后，按设定间隔检查当前版本并记录异常。'}
      </p>
      <button className="fc-main" onClick={submit}>
        <FlaskConical size={15} />
        {experiment ? '试跑并申请灰度' : '申请持续巡检'}
      </button>
    </details>
  )
}
function useView<T>(p: Common, path: string) {
  const [rows, set] = useState<T[]>([]),
    [search, filter] = useState(''),
    [selected, select] = useState('')
  const seq = useRef(0)
  const load = async () => {
    const key = ++seq.current
    const next = await api(path, p.space, { action: 'status' })
    if (seq.current === key) set(next.items)
  }
  useEffect(() => {
    void p.wait(load)
    return () => {
      seq.current++
    }
  }, [path, p.space])
  const send = (cmd: object) =>
    p.wait(async () => {
      await api(path, p.space, cmd)
      await load()
      p.say('操作已记录，已刷新当前状态')
    })
  const header = (title: string, caption: string, runtime?: () => void) => (
    <div className="oh-title">
      <div>
        <h2>{title}</h2>
        <p>{caption}</p>
      </div>
      {runtime && (
        <button onClick={runtime}>
          <Activity size={15} />
          企业运行
        </button>
      )}
      {p.back && (
        <button onClick={p.back}>
          <ArrowLeft size={15} />
          返回
        </button>
      )}
      <button onClick={() => void p.wait(load)}>
        <RotateCw size={15} />
        刷新
      </button>
    </div>
  )
  const find = (
    <input
      className="gv-find"
      type="search"
      placeholder="搜索名称、版本或状态"
      aria-label="筛选治理记录"
      value={search}
      onChange={(e) => filter(e.target.value)}
    />
  )
  return { rows, selected, select, header, send, load, find, search }
}

function Decision({
  approve,
  disabled,
  act,
}: {
  approve: string
  disabled?: boolean
  act: (yes: boolean, reason: string) => void
}) {
  const [note, type] = useState('')
  return (
    <div className="gv-review">
      <label>
        审核意见
        <input
          value={note}
          maxLength={120}
          onChange={(e) => type(e.target.value)}
          placeholder="说明预期影响与审核依据"
        />
      </label>
      <div className="oh-actions">
        <button className="fc-main" disabled={!note.trim() || disabled} onClick={() => act(true, note.trim())}>
          <Check size={16} />
          {approve}
        </button>
        <button disabled={!note.trim()} onClick={() => act(false, note.trim())}>
          退回申请
        </button>
      </div>
    </div>
  )
}
export function ReleaseDesk(p: Common & { initial?: string }) {
  const [runtime, showRuntime] = useState(false)
  const v = useView<RolloutView>(p, '/api/governance')
  const rows = v.rows.filter((r) =>
    (r.title + ' V' + r.baseline + ' V' + r.candidate + states[r.state] + r.note).includes(v.search),
  )
  const r = rows.find((r) => r.id === (v.selected || p.initial)) ?? rows[0]
  useEffect(() => {
    if (runtime || !r?.due || r.intent) return
    const timer = setInterval(() => {
      if (!document.hidden) void v.load().catch(() => p.say('巡检信息更新失败，请刷新'))
    }, 4000)
    return () => clearInterval(timer)
  }, [r?.id, r?.intent, r?.due, runtime])
  if (runtime) return <RuntimeDesk key={p.space} {...p} back={() => showRuntime(false)} />
  const delta = (n: number) => (n > 0 ? '+' + n : String(n))
  const send = (action: string, extra: object = {}) =>
    v.send({ action, id: r.id, revision: r.revision, ...extra })
  const active = r && ['canary', 'watch', 'full', 'blocked'].includes(r.state)
  return (
    <div className="oh gv">
      {v.header('持续运营', '按编排版本跟踪实际运行。灰度期间按比例试用，保留原版以便回滚。', () =>
        showRuntime(true),
      )}
      <div className="oh-grid">
        <div>
          {v.find}
          <div className="oh-inbox" aria-label="持续运营列表">
            {rows.map((x) => (
              <button key={x.id} aria-pressed={x === r} onClick={() => v.select(x.id)}>
                <Activity />
                <span>
                  <b>{x.title}</b>
                  <small>
                    V{x.baseline}
                    {x.candidate ? ' → V' + x.candidate : ''} ·{' '}
                    {x.intent ? '待审核 · ' + labels[x.intent] : states[x.state]}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </div>
        {!r ? (
          <section className="oh-sheet">
            <h3>暂无匹配的巡检</h3>
            <p>所有者可在「运行优化」中选择已发布编排，申请持续巡检或试用优化方案。</p>
          </section>
        ) : (
          <section className="oh-sheet" key={r.id}>
            <div className="oh-caption">
              <Activity size={16} />
              {states[r.state]} · {r.checked ? '最近巡检 ' + when(r.checked) : when(null)}
            </div>
            <h3>{r.title}</h3>
            {r.candidate && (
              <>
                <div className="gv-split">
                  <span>
                    原版 V{r.baseline} · {100 - r.percent}%
                  </span>
                  <strong>
                    新版 V{r.candidate} · {r.percent}%
                  </strong>
                </div>
                <div className="gv-bar">
                  <div style={{ width: r.percent + '%' }} />
                </div>
                <p>
                  {r.change}。{r.engine} 试跑用时 {r.trialMs} ms，{r.trialWarnings} 条告警。
                </p>
              </>
            )}
            <p className="gv-note">
              {r.note}
              {r.suggestion !== r.note ? '。' + r.suggestion : ''}
            </p>
            {r.metrics.length > 0 && (
              <>
                <h4>效果对照</h4>
                {r.state === 'canary' && r.current.length === 2 && (
                  <p>
                    本阶段新版相对原版，次均告警{' '}
                    {delta(Number((r.current[1].warnings - r.current[0].warnings).toFixed(2)))} 条，耗时{' '}
                    {delta(r.current[1].ms - r.current[0].ms)} ms。样本按运行请求分配，结果仅供观察。
                  </p>
                )}
                <div className="gv-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>版本与来源</th>
                        <th>成功 / 次数</th>
                        <th>次均告警</th>
                        <th>平均耗时</th>
                        <th>异常</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.metrics.map((m) => (
                        <tr key={m.edition + m.source}>
                          <td>
                            V{m.edition} · {m.source === 'probe' ? '巡检' : '运行'}
                          </td>
                          <td>
                            {m.n - m.failed} / {m.n}
                          </td>
                          <td>{m.warnings}</td>
                          <td>{m.ms} ms</td>
                          <td>{m.incidents}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p>
                  <small>
                    表中为累计结果。{r.candidate && '当前阶段每组至少 ' + r.config.minimum + ' 次正常运行。'}
                    {r.current.map((c) => ' V' + c.edition + ' 已运行 ' + c.n + ' 次。')}
                  </small>
                </p>
              </>
            )}
            <h4>巡检与保护条件</h4>
            <p>
              每 {r.config.minutes} 分钟巡检，单次告警上限 {r.config.warnings} 条，节点总耗时上限 {r.config.ms}{' '}
              ms。{r.candidate && '新版超限或执行失败会自动回滚。在结束保护前，全量发布后仍执行该策略。'}
            </p>
            {r.due && <small>下次巡检　{when(r.due)}</small>}
            <details className="gv-steps">
              <summary>检查节点与最近记录</summary>
              <p>{r.nodes.join(' · ')}</p>
              {r.events.map((e, i) => (
                <p key={i}>
                  {when(e.at)}　V{e.edition} · {e.source === 'probe' ? '巡检' : '运行'} · {e.issue || '通过'} ·{' '}
                  {e.warnings} 条告警 · {e.ms} ms
                </p>
              ))}
            </details>
            {r.intent ? (
              <div className="gv-review" key={r.revision}>
                <strong>
                  待审核 ·{' '}
                  {r.intent === 'start'
                    ? r.candidate
                      ? '分配 ' + r.config.percent + '% 运行请求给新版，授权超限回滚'
                      : '开启定时巡检'
                    : labels[r.intent]}
                </strong>
                {p.owner ? (
                  <button onClick={() => send('withdraw')}>撤回申请</button>
                ) : (
                  <Decision
                    approve={'批准' + labels[r.intent]}
                    act={(approve, reason) => send('review', { approve, reason, evidence: r.evidence })}
                  />
                )}
              </div>
            ) : (
              p.owner &&
              active && (
                <div className="oh-actions">
                  {r.state !== 'blocked' && (
                    <button onClick={() => send('inspect')}>
                      <RotateCw size={16} />
                      立即巡检
                    </button>
                  )}
                  {r.state !== 'blocked' && (
                    <button
                      className="fc-main"
                      disabled={!!r.candidate && !r.ready}
                      onClick={() => send('propose', { intent: r.action })}
                    >
                      申请{labels[r.action as keyof typeof labels]}
                      <ArrowRight size={16} />
                    </button>
                  )}
                  {r.candidate && (
                    <button onClick={() => send('propose', { intent: 'rollback' })}>申请回滚</button>
                  )}
                </div>
              )
            )}
          </section>
        )}
      </div>
    </div>
  )
}

const modes = { enabled: '允许运行', paused: '暂停运行', retired: '永久退役' }
const scopeNames = { workspace: '本体结构', uploads: '上传资料', packages: '方案包', probes: '合成探测' }
const quotas = {
  perMinute: '每分钟调用上限',
  concurrent: '并发上限',
  timeout: '超时（毫秒）',
  bytes: '单次输入或输出（字节）',
}
function Rules({ v, p, send }: { v: LimitsView; p: Common; send: (x: object) => void }) {
  const [form, edit] = useState<Limits>(v.pending ?? v.rules)
  const act = (action: string, more: object = {}) =>
    send({ action, digest: v.digest, revision: v.revision, ...more })
  const immutable = !!v.pending || !p.owner || v.rules.mode === 'retired'
  const diff = Object.keys(v.rules).filter((k) => form[k as keyof Limits] !== v.rules[k as keyof Limits])
  return (
    <section className="oh-sheet">
      <div className="oh-caption">
        <ShieldCheck size={16} />
        {v.external ? '独立服务' : '独立线程'} · {v.installed ? '已安装' : '未启用'} · {modes[v.rules.mode]}
      </div>
      <h3>
        {v.title}　{v.version}
      </h3>
      <small>{v.family}</small>
      <div className="gv-meter">
        <div className="gv-split">
          <strong>最近一分钟</strong>
          <span>
            {v.calls} / {v.rules.perMinute} 次
          </span>
        </div>
        <div className="gv-bar">
          <div style={{ width: Math.min(100, (v.calls * 100) / v.rules.perMinute) + '%' }} />
        </div>
        <p>
          执行中 {v.running} / {v.rules.concurrent}　失败 {v.failed}　拒绝 {v.denied}
        </p>
      </div>
      <fieldset disabled={immutable}>
        <label>
          版本状态
          <select
            aria-label="版本状态"
            value={form.mode}
            onChange={(e) => edit({ ...form, mode: e.target.value as Limits['mode'] })}
          >
            {Object.entries(modes).map(([k, title]) => (
              <option key={k} value={k}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <h4>允许的输入来源</h4>
        <div className="oh-actions">
          {(Object.keys(scopeNames) as (keyof typeof scopeNames)[])
            .filter((k) => k !== 'probes' || v.external)
            .map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={form[k]}
                  onChange={(e) => edit({ ...form, [k]: e.target.checked })}
                />
                {scopeNames[k]}
              </label>
            ))}
        </div>
        <div className="gv-form">
          {(Object.keys(quotas) as (keyof typeof quotas)[]).map((k) => (
            <label key={k}>
              {quotas[k]}
              <input
                type="number"
                value={form[k]}
                onChange={(e) => edit({ ...form, [k]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <h4>升级与停用影响</h4>
      <p>{v.affected.length ? v.affected.join('、') : '当前没有依赖该版本的在用编排或方案包。'}</p>
      {v.stale && <p>影响已变化，请退回后重新提交。</p>}
      {v.note && <p>最近审核意见　{v.note}</p>}
      {diff.length > 0 && (
        <div className="gv-review">
          <strong>
            {v.pending ? '待审核' : '准备修改'} · {diff.length} 项变更
          </strong>
          {diff.map((k) => {
            const value = (r: Limits) =>
              k === 'mode'
                ? modes[r.mode]
                : typeof r[k as keyof Limits] === 'boolean'
                  ? r[k as keyof Limits]
                    ? '允许'
                    : '禁止'
                  : String(r[k as keyof Limits])
            return (
              <div key={k}>
                {({ mode: '版本状态', ...scopeNames, ...quotas } as Record<string, string>)[k]}　
                {value(v.rules)} → {value(form)}
              </div>
            )
          })}
          {form.mode === 'retired' && <strong>退役后本工作区不能再启用这一版本。</strong>}
          {v.pending ? (
            p.owner ? (
              <button onClick={() => act('withdraw')}>撤回策略申请</button>
            ) : (
              <Decision
                disabled={v.stale}
                approve="批准策略"
                act={(approve, reason) => act('review', { approve, reason })}
              />
            )
          ) : (
            p.owner && (
              <button className="fc-main" onClick={() => act('propose', { rules: form, impact: v.impact })}>
                提交策略审核
              </button>
            )
          )}
        </div>
      )}
    </section>
  )
}
export function LimitsDesk(p: Common) {
  const v = useView<LimitsView>(p, '/api/limits')
  const rows = v.rows.filter((r) => (r.title + r.family + r.version + modes[r.rules.mode]).includes(v.search))
  const item =
    rows.find((r) => r.digest === v.selected) ??
    rows.find((r) => r.pending) ??
    rows.find((r) => r.installed) ??
    rows[0]
  return (
    <div className="oh gv">
      {v.header('模块运行治理', '按工作区和版本管理数据权限、并发和资源用量。审核通过后生效。')}
      <div className="oh-grid">
        <div>
          {v.find}
          <div className="oh-inbox">
            {rows.map((r) => (
              <button key={r.digest} aria-pressed={r === item} onClick={() => v.select(r.digest)}>
                <ShieldCheck />
                <span>
                  <b>
                    {r.title} · {r.version}
                  </b>
                  <small>
                    {r.pending ? '策略待审' : modes[r.rules.mode]} · {r.family}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </div>
        {item ? (
          <Rules v={item} p={p} send={v.send} key={item.digest + item.revision + !!item.pending} />
        ) : (
          <div className="oh-sheet">没有匹配的授权模块</div>
        )}
      </div>
    </div>
  )
}

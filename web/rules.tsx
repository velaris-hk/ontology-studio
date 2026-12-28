import { count, language, t as caption } from './i18n/locale.ts'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  CopyPlus,
  FileCheck2,
  FlaskConical,
  Play,
  Plus,
  Save,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react'
import { assetLabel, api, money, stamp, roles, published, type Data, type Run } from './data.ts'
import type { Spec } from '../src/rulebook.ts'
import type { Facts } from '../src/shared.ts'
import type { Slot } from '../examples/return-rules.ts'
import { useUnsaved, confirmDiscard } from './edit-guard.ts'
import { BindingBoard } from './routing.tsx'
import { Empty } from './ui.tsx'

type Row = {
  outcome: string
  inputs?: Facts
  step: string
  label: string
  expected: number | boolean
  actual: number | boolean | null
  pass: boolean
  error: string
}
type Version = {
  rev: number
  model_rev: number
  state: string
  parent_rev: number | null
  created_at: string
  program: Spec[]
  author: string
  reviewer?: string
  submit_note?: string
  review_note?: string
  publish_note?: string
  report: { total: number; passed: number; rows: Row[] }
}
type Snapshot = {
  catalog: Record<string, string[]> | null
  history: Version[]
  active: number | null
  version?: Version
  slots: Slot[]
  modelRev: number
  engine: string
}
const status: Record<string, string> = {
  draft: '草稿',
  failed: '模拟未通过',
  simulated: '模拟通过',
  pending: '待审核',
  approved: '待发布',
  published: '已发布',
  rejected: '已驳回',
}
const effects: Record<string, string> = {
  block: '未通过时停止',
  manual: '未通过时转人工',
  need: '未通过时补证',
  amount: '计算金额',
}
const resultNames: Record<string, string> = {
  pass: '通过',
  block: '阻止办理',
  manual: '转人工',
  need: '待补证',
  amount: '已复算',
}
const render = (v: number | boolean | null) =>
  v === null ? '无法计算' : typeof v === 'boolean' ? (v ? '通过' : '不通过') : money(v)
const fresh = (slots: Slot[]) => slots.map(({ step, label, expression }) => ({ step, label, expression }))
const readable = (e: unknown) => (e instanceof Error ? e.message : '请求失败，请重试')

function Param({
  name,
  v,
  label,
  on,
}: {
  name: string
  v: Facts[string]
  label: string
  on: (x: Facts[string]) => void
}) {
  return (
    <label>
      {label}
      {typeof v === 'boolean' ? (
        <select value={String(v)} onChange={(e) => on(e.target.value === 'true')}>
          <option value="true">是</option>
          <option value="false">否</option>
        </select>
      ) : (
        <input
          title={name}
          type={typeof v === 'number' ? 'number' : 'text'}
          value={v}
          onChange={(e) => on(typeof v === 'number' ? Number(e.target.value) : e.target.value)}
        />
      )}
    </label>
  )
}
function Probe({
  slot,
  rule,
  space,
  label,
}: {
  slot: Slot
  rule: Spec
  space: string
  label: (k: string) => string
}) {
  const [i, choose] = useState(0),
    [values, change] = useState<Facts>(slot.samples[0].values)
  const [answer, set] = useState(''),
    [busy, lock] = useState(false)
  const seq = useRef(0)
  useEffect(() => {
    seq.current++
    set('')
    lock(false)
  }, [rule, values])
  const run = async () => {
    const id = ++seq.current
    lock(true)
    try {
      const out = await api('/api/rules/probe', space, { rule, values })
      if (id === seq.current) set(out.outcome === 'amount' ? money(out.value) : resultNames[out.outcome])
    } catch (e) {
      if (id === seq.current) set(readable(e))
    } finally {
      if (id === seq.current) lock(false)
    }
  }
  return (
    <details className="rs-probe">
      <summary>修改输入试算</summary>
      <div className="rs-row">
        <select
          aria-label="选择试算样本"
          value={i}
          onChange={(e) => {
            const k = Number(e.target.value)
            choose(k)
            change(slot.samples[k].values)
          }}
        >
          {slot.samples.map((t, i) => (
            <option key={t.label} value={i}>
              {t.label}
            </option>
          ))}
        </select>
        <small>金额单位为分。试算不写业务数据，也不改变发布基准。</small>
      </div>
      <div className="rs-values">
        {Object.entries(values).map(([k, v]) => (
          <Param key={k} v={v} name={k} label={label(k)} on={(x) => change({ ...values, [k]: x })} />
        ))}
      </div>
      <div className="rs-row">
        <button disabled={busy} onClick={run}>
          <Play size={14} />
          试算当前规则
        </button>
        <output aria-live="polite">{answer}</output>
      </div>
    </details>
  )
}
function Editor({
  d,
  snapshot,
  load,
  refresh,
  openModel,
  bindings,
  toggle,
}: {
  bindings: boolean
  toggle: () => void
  d: Data
  snapshot: Snapshot
  load: (rev?: number) => Promise<void>
  refresh: () => Promise<void>
  openModel: (source?: string) => void
}) {
  const { version: v, slots, active, modelRev } = snapshot
  const owner = d.actor.role === 'owner'
  const [program, write] = useState<Spec[]>(v?.program ?? fresh(slots))
  const [edited, mark] = useState(false)
  const [note, setNote] = useState(''),
    [busy, lock] = useState(false),
    [error, warn] = useState('')
  const dirty = edited || !!note.trim()
  useUnsaved(dirty)
  const field = useRef<HTMLTextAreaElement>(null)
  const model = published(d)
  const forms = model.types.flatMap((t) =>
    t.fields.map((f) => ({
      ref: t.key + '.' + f.key,
      label: assetLabel(d, 'field:' + t.key + '.' + f.key, f.label),
      type: f.type,
      entity: assetLabel(d, 'type:' + t.key, t.label),
    })),
  )
  const label = (k: string) =>
    k === 'Result.gross' ? '商品毛利' : (forms.find((t) => t.ref === k)?.label ?? k)
  const [cur, pick] = useState(sessionStorage.getItem('rulefocus:' + d.space.id) ?? (slots.length ? 'O08' : ''))
  const rule = program.find((t) => t.step === cur) ?? program[0]
  const slot = slots.find((t) => t.step === rule?.step)
  const stale =
    !!v && (v.model_rev !== modelRev || (v.state !== 'published' ? v.parent_rev !== active : v.rev !== active))
  const editable = owner && (!v || edited || ['draft', 'failed'].includes(v.state))
  const state = edited || !v ? 'draft' : v.state
  const report = edited ? null : v?.report
  const submitted = !!v && !edited && !stale
  const ruleName = (r: Spec) =>
    submitted && v.rev === d.terms?.revision ? assetLabel(d, 'rule:' + r.step, r.label) : r.label
  const action = submitted
    ? owner
      ? state === 'simulated'
        ? 'submit'
        : state === 'approved'
          ? 'publish'
          : ''
      : state === 'pending'
        ? 'review'
        : ''
    : ''
  const placeholder = action === 'review' ? '审核意见' : action === 'publish' ? '发布说明' : '送审说明'
  // Use whole field tokens outside string literals. Keep hidden inputs out of the review snapshot.
  const referenced = (expression: string) => {
    const names = new Set(expression.replace(/"[^"]*"/g, '').match(/[A-Za-z]\w*\.[A-Za-z]\w*/g) ?? [])
    return forms.filter((f) => names.has(f.ref))
  }
  const sampleValue = (f: (typeof forms)[number], vals: Facts) =>
    vals[f.ref] ?? (f.type === 'string' ? '' : f.type === 'boolean' ? false : 0)
  const prepare = (t: Spec) => {
    if (!t.samples) return t
    const fields = referenced(t.expression)
    const samples = t.samples.map((s) => ({
      ...s,
      values: Object.fromEntries(fields.map((f) => [f.ref, sampleValue(f, s.values)])),
    }))
    return { ...t, samples }
  }
  const apply = (p: Spec[]) => {
    write(p)
    mark(true)
    warn('')
  }
  const change = (delta: Partial<Spec>) =>
    apply(program.map((t) => (t.step === rule.step ? { ...t, ...delta } : t)))
  const select = (step: string) => {
    pick(step)
    sessionStorage.setItem('rulefocus:' + d.space.id, step)
  }
  const run = async (verb: string, accept?: boolean) => {
    if (busy) return
    lock(true)
    warn('')
    try {
      const body =
        verb === 'draft' || verb === 'simulate'
          ? { program: program.map(prepare), modelRev, parent: active }
          : { rev: v!.rev, note, ...(verb === 'review' ? { accept } : {}) }
      const out = await api('/api/rules/' + verb, d.space.id, body)
      await load(out.rev)
      void refresh()
    } catch (e) {
      warn(readable(e))
    } finally {
      lock(false)
    }
  }
  const append = () => {
    let n = 1
    while (program.some((r) => r.step === 'Custom' + n)) n++
    const f = forms.find((f) => f.type === 'integer' || f.type === 'money') ?? forms[0]
    if (!f) return
    const sample = (positive: boolean) => ({
      label: positive ? '正例' : '反例',
      values: {
        [f.ref]:
          f.type === 'string' ? (positive ? '样本' : '') : f.type === 'boolean' ? positive : Number(positive),
      },
      expected: positive,
    })
    const step = 'Custom' + n
    apply([
      ...program,
      {
        step,
        label: f.label + '检查',
        expression: f.ref + (f.type === 'string' ? ' != ""' : f.type === 'boolean' ? ' == true' : ' > 0'),
        samples: [sample(true), sample(false)],
      },
    ])
    select(step)
  }
  const insert = (path: string) => {
    const el = field.current
    if (!el || !editable) return
    const begin = el.selectionStart
    const expression = rule.expression.slice(0, begin) + path + rule.expression.slice(el.selectionEnd)
    change({ expression })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(begin + path.length, begin + path.length)
    })
  }
  const results = report?.rows.filter((t) => t.step === rule?.step) ?? []
  const linked = model.rules?.find((r) => r.key === rule?.source)
  const paths = slot ? Object.keys(slot.samples[0].values) : forms.map((f) => f.ref)
  const custom = rule && !slot ? referenced(rule.expression) : []
  const phase = state === 'published' ? 3 : state === 'approved' ? 2 : state === 'pending' ? 1 : 0
  const canSim = owner && program.length > 0 && editable
  return (
    <>
      <div className="rs-row rs-header">
        <div className="rs-row rs-fill">
          <strong>{edited ? '未保存的修改' : v ? 'R' + v.rev + ' · ' + status[v.state] : '新规则集'}</strong>
          <small>
            本体 v{v && !edited ? v.model_rev : modelRev} · {active ? '已发布 R' + active : '暂无发布版'}
          </small>
          <select
            aria-label="选择规则版本"
            value={v?.rev ?? ''}
            disabled={busy || !snapshot.history.length}
            onChange={(e) => {
              if (!dirty || confirmDiscard()) void load(Number(e.target.value))
            }}
          >
            {!v && <option value="">初始模板</option>}
            {snapshot.history.map((t) => (
              <option key={t.rev} value={t.rev}>
                R{t.rev} · {status[t.state]} · {stamp(t.created_at)}
              </option>
            ))}
          </select>
        </div>
        {owner &&
          (!editable ? (
            <button onClick={() => apply(program)}>
              <CopyPlus size={16} />
              基于此版修改
            </button>
          ) : (
            <>
              <button disabled={busy || !program.length} onClick={() => run('draft')}>
                <Save size={15} />
                保存草稿
              </button>
              <button className="primary" disabled={!canSim || busy} onClick={() => run('simulate')}>
                <FlaskConical size={15} />
                模拟全部规则
              </button>
            </>
          ))}
      </div>
      {error && (
        <p className="rs-alert" role="alert">
          {error}
        </p>
      )}
      {stale && !edited && <p className="rs-alert">该版本依据已变化。可基于此版修改，再按最新本体模拟。</p>}
      <div className="rs-stage">
        {['模拟验证', '人工审核', '批准发布', '已发布'].map((label, i) => (
          <div key={label} data-active={phase === i} data-done={phase > i}>
            <i>{phase > i || phase === 3 ? <Check size={14} /> : i + 1}</i>
            <span>
              {label}
              <small>
                {i === 0
                  ? report?.total
                    ? language() === 'en'
                      ? `${report.passed} of ${count(report.total, 'test')} passed`
                      : report.passed + ' / ' + report.total + ' 通过'
                    : '待运行'
                  : i === 1
                    ? (v && !edited && v.reviewer) || '资料审核员'
                    : i === 2
                      ? '建模管理员'
                      : state === 'published'
                        ? 'R' + v?.rev
                        : '版本锁定'}
              </small>
            </span>
          </div>
        ))}
      </div>
      {action ? (
        <div className="rs-row rs-review">
          <input
            aria-label={placeholder}
            maxLength={180}
            placeholder={placeholder + '（至少 3 字）'}
            className="rs-fill"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {action === 'review' && (
            <button disabled={busy || note.trim().length < 3} onClick={() => run('review', false)}>
              <X size={15} />
              驳回版本
            </button>
          )}
          <button
            className="primary"
            disabled={busy || note.trim().length < 3}
            onClick={() => run(action, true)}
          >
            {action === 'submit' ? <Send size={15} /> : <ShieldCheck size={15} />}
            {action === 'submit'
              ? '提交人工审核'
              : action === 'review'
                ? language() === 'en'
                  ? 'Approve'
                  : '审核通过'
                : '发布规则'}
          </button>
        </div>
      ) : state === 'pending' ? (
        <p className="rs-info">请切换至资料审核员，核对表达式和模拟结果。</p>
      ) : state === 'approved' ? (
        <p className="rs-info">审核已通过，等待建模管理员发布。</p>
      ) : null}
      {bindings ? (
        <BindingBoard
          d={d}
          catalog={snapshot.catalog}
          program={program}
          cur={cur}
          params={referenced}
          editable={editable && !busy}
          select={select}
          apply={apply}
          edit={toggle}
          report={report?.rows}
        />
      ) : (
        <div className="rs-sheet">
          <div className="rs-index">
            <div className="rs-row">
              <strong className="rs-fill">规则清单 · {program.length}</strong>
              {editable && (
                <button onClick={append} title="新增自定义判断" aria-label="新增自定义判断">
                  <Plus size={15} />
                </button>
              )}
            </div>
            {program.map((t) => {
              const rows = report?.rows.filter((r) => r.step === t.step)
              const ok = rows?.every((r) => r.pass)
              return (
                <button key={t.step} aria-pressed={t === rule} onClick={() => select(t.step)}>
                  <code>{t.step}</code>
                  <span>{ruleName(t)}</span>
                  {!!rows?.length &&
                    (ok ? (
                      <CheckCircle2 className="rs-good" size={16} />
                    ) : (
                      <CircleAlert className="rs-bad" size={16} />
                    ))}
                </button>
              )
            })}
            {!program.length && <p>可按已发布的对象字段新增自定义判断。</p>}
          </div>
          {rule ? (
            <div className="rs-body" key={rule.step}>
              <div className="rs-row">
                <h2 className="rs-fill">{ruleName(rule)}</h2>
                <small>
                  {slot
                    ? effects[slot.effect]
                    : rule.binding
                      ? '已配置 · ' + rule.binding.node
                      : '独立判断 · 未绑定智脉步骤'}
                </small>
                {!slot && snapshot.catalog && <button onClick={toggle}>配置智脉绑定</button>}
                {editable && !slot && (
                  <button onClick={() => apply(program.filter((t) => t !== rule))}>删除此项</button>
                )}
              </div>
              <p>{slot?.description ?? '根据本体字段设置布尔表达式和两组输入，用一组正例和一组反例验证。'}</p>
              {editable && (
                <div className="rs-row">
                  <input
                    className="rs-fill"
                    aria-label="规则名称"
                    maxLength={120}
                    value={slot?.label === rule.label ? caption(rule.label) : rule.label}
                    onChange={(e) => change({ label: e.target.value })}
                  />
                  <select
                    aria-label="关联已发布条款"
                    value={rule.source ?? ''}
                    onChange={(e) => change({ source: e.target.value || undefined })}
                  >
                    <option value="">不关联条款</option>
                    {model.rules?.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {rule.binding && (
                <button className="rt-summary" onClick={toggle}>
                  {rule.binding.entries.map((e) => (e === 'agent' ? 'Agent' : '原生工作流')).join(' / ')} ·{' '}
                  {rule.binding.node} ·{' '}
                  {rule.binding.pass === 'resume'
                    ? '补证续办并重算'
                    : rule.binding.fail === 'block'
                      ? '失败阻止'
                      : '失败记录'}
                  　查看绑定 <ArrowRight size={14} />
                </button>
              )}
              {linked && (
                <p className="rs-link">
                  {linked.statement}{' '}
                  {!edited && <button onClick={() => openModel(linked.key)}>查看条款</button>}
                </p>
              )}
              <div className="rs-editor">
                <div className="rs-row">
                  <strong className="rs-fill">执行表达式</strong>
                  {slot && editable && (
                    <button onClick={() => change({ expression: slot.expression })}>恢复模板</button>
                  )}
                </div>
                <textarea
                  ref={field}
                  aria-label="规则表达式"
                  spellCheck={false}
                  rows={rule.expression.length > 100 ? 4 : 2}
                  readOnly={!editable}
                  value={rule.expression}
                  maxLength={480}
                  onChange={(e) => change({ expression: e.target.value })}
                />
                {editable ? (
                  <div className="rs-row rs-fields">
                    {paths.map((k) => (
                      <button key={k} title={k} onClick={() => insert(k)}>
                        {label(k)} <code>{k}</code>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              {editable && (
                <small>支持整数加减、比较、括号、双引号文本及逻辑运算 &&、||、!。点击字段可插入标识。</small>
              )}
              {slot
                ? owner && <Probe slot={slot} rule={rule} space={d.space.id} label={label} />
                : rule.samples?.map((t, i) => (
                    <div key={i} className="rs-values">
                      <strong>
                        {t.label} · {t.expected ? '应通过' : '应拦截'}
                      </strong>
                      {custom.map((f) => {
                        const k = f.ref
                        const val = sampleValue(f, t.values)
                        return editable ? (
                          <Param
                            key={k}
                            name={k}
                            v={val}
                            label={label(k)}
                            on={(x) =>
                              change({
                                samples: rule.samples!.map((s, j) =>
                                  j === i ? { ...s, values: { ...s.values, [k]: x } } : s,
                                ),
                              })
                            }
                          />
                        ) : (
                          <span key={k}>
                            {label(k)} · {String(val)}
                          </span>
                        )
                      })}
                    </div>
                  ))}
              {results.length > 0 ? (
                <div className="rs-table">
                  <div className="rs-row">
                    <h3 className="rs-fill">模拟结果</h3>
                    <small>
                      {language() === 'en'
                        ? `${results.filter((r) => r.pass).length} of ${count(results.length, 'test')} passed`
                        : `${results.filter((r) => r.pass).length} / ${results.length} 通过`}
                    </small>
                  </div>
                  {results.map((t, i) => (
                    <details key={i} open={t.error ? true : undefined}>
                      <summary>
                        {t.pass ? (
                          <CheckCircle2 className="rs-good" size={15} />
                        ) : (
                          <CircleAlert className="rs-bad" size={15} />
                        )}
                        <strong>{t.label}</strong>
                        <span>预期 {render(t.expected)}</span>
                        <span>实际 {render(t.actual)}</span>
                      </summary>
                      {t.error ? <p className="rs-bad">{t.error}</p> : null}
                      <div className="rs-row">
                        {Object.entries(t.inputs ?? (slot ?? rule).samples?.[i]?.values ?? {}).map(([k, v]) => (
                          <small key={k}>
                            {label(k)} <span translate="no">{String(v)}</span>
                          </small>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              ) : (
                <p className="rs-info">运行模拟后可逐项对比预期和实际结果。全部基准通过后才能送审。</p>
              )}
            </div>
          ) : (
            <Empty>从已发布的模型选择字段，创建第一条规则。</Empty>
          )}
        </div>
      )}
      {v && !edited && (
        <div className="rs-notes">
          {v.submit_note && (
            <p>
              送审 ·{' '}
              <span translate="no">
                {v.author}　{v.submit_note}
              </span>
            </p>
          )}
          {v.review_note && (
            <p>
              复核 ·{' '}
              <span translate="no">
                {v.reviewer}　{v.review_note}
              </span>
            </p>
          )}
          {v.publish_note && (
            <p>
              发布 · R{v.rev}　<span translate="no">{v.publish_note}</span>
            </p>
          )}
        </div>
      )}
    </>
  )
}

export function RuleStudio({
  d,
  refresh,
  openModel,
  bindings,
  toggle,
}: {
  bindings: boolean
  toggle: () => void
  d: Data
  refresh: () => Promise<void>
  openModel: (source?: string) => void
}) {
  const [snapshot, set] = useState<Snapshot>(),
    [error, warn] = useState('')
  const seq = useRef(0)
  const key = 'ruleRev:' + d.space.id
  const load = async (rev?: number) => {
    const i = ++seq.current
    try {
      const response = await fetch(
        '/api/rules/state?' + new URLSearchParams({ space: d.space.id, ...(rev ? { rev: String(rev) } : {}) }),
      )
      if (response.status === 404 && rev) {
        await load()
        return
      }
      const data = await response.json()
      if (!response.ok) throw Error(data.error)
      if (i !== seq.current) return
      warn('')
      set(data)
      if (data.version) sessionStorage.setItem(key, String(data.version.rev))
    } catch (e) {
      warn(readable(e))
    }
  }
  useEffect(() => {
    if (d.space.model_rev) void load(Number(sessionStorage.getItem(key)) || undefined)
    return () => {
      seq.current++
    }
  }, [d.space])
  if (!d.space.model_rev)
    return (
      <div className="panel">
        <Empty>发布首个本体版本后即可配置规则。</Empty>
        <button onClick={() => openModel()}>前往本体模型</button>
      </div>
    )
  return (
    <section className="rs">
      {error && <p role="alert">{error}</p>}
      {snapshot ? (
        <Editor
          key={String(snapshot.version?.rev) + snapshot.version?.state + snapshot.modelRev}
          d={d}
          snapshot={snapshot}
          load={load}
          refresh={refresh}
          openModel={openModel}
          bindings={bindings}
          toggle={toggle}
        />
      ) : (
        !error && <p>正在读取规则…</p>
      )}
    </section>
  )
}
export function CallTrace({ r, open }: { r: Run; open: (step: string) => void }) {
  if (!r.rule_rev || r.invalid) return null
  return (
    <details className="rs-trace" open={r.state === 'need' || r.state === 'blocked'}>
      <summary>
        <FileCheck2 size={16} />
        规则调用 · R{r.rule_rev} · {r.calls.length} 次
      </summary>
      {r.calls.map((t) => (
        <div className="rs-trace-row" key={t.id}>
          <button onClick={() => open(t.rule_key ?? t.step)} title="打开当时使用的规则">
            <code>{t.step}</code> {t.label}
            {t.attempt > 0 ? ' · 续办 ' + t.attempt : ''} <ArrowRight size={14} />
          </button>
          <span className={['pass', 'amount'].includes(t.outcome) ? 'rs-good' : 'rs-bad'}>
            {typeof t.result === 'number'
              ? money(t.result)
              : t.effect === 'record'
                ? '记录未通过'
                : t.effect === 'resume'
                  ? '续办并重算'
                  : resultNames[t.outcome]}
          </span>
          <details className="rs-params">
            <summary>
              {roles[t.role] ?? t.role} ·{' '}
              {t.heartbeat_id ? 'Agent 进程 ' + t.heartbeat_id.slice(0, 8) : '工作流连接器'} · 本体 v
              {t.model_rev} · {t.paths.length} 个输入字段
            </summary>
            <div>
              {t.paths.map((k) => (
                <code key={k}>{k}</code>
              ))}
            </div>
            <small>调用时间　{new Date(t.created_at).toLocaleString(language(), { hour12: false })}</small>
            <small>取证绑定　{t.binding_id}</small>
            {t.field_map &&
              Object.entries(t.field_map).map(([key, source]) => (
                <small key={key}>
                  映射　{source} → {key}
                </small>
              ))}
            <small>规则回执　{t.id}</small>
            {t.heartbeat_id && <small>岗位进程　{t.heartbeat_id}</small>}
          </details>
        </div>
      ))}
      {!r.calls.length && <p>尚未到达执行规则的节点。</p>}
    </details>
  )
}

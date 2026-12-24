import { useEffect, useRef, useState } from 'react'
import { FeedPanel } from './feeds.tsx'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Check,
  FileScan,
  ScanLine,
  Columns3,
  Database,
  ShieldCheck,
  GitCompareArrows,
  Split,
  X,
  Download,
  Plus,
  Trash2,
} from 'lucide-react'
import {
  actions,
  categories,
  formats,
  initialPolicy,
  keyType,
  names,
  operators,
  originals,
  targets,
  fixedHeaders,
  defaultDocs,
  builtinLabel,
  identity,
  type ConfigCatalog,
} from '../examples/verification.ts'
import { capabilities, type Plan } from '../examples/recovery.ts'
import type { Policy } from '../src/verification-schema.ts'
import type { FileReport } from '../examples/proofs.ts'
import { api, roles, type Data } from './data.ts'
import { encode, FileComparison } from './vouchers.tsx'
import './verification.css'

type Props = { d: Data; node: string; plan: Plan; edit: boolean; change: (plan: Plan) => void }
const tabs = ['凭证模板', '字段映射', '原案比对', '验真来源', '异常处理', '试识别']
const icons = [FileScan, Columns3, GitCompareArrows, Database, Split, ScanLine]
type Field = Policy['fields'][number]
type Rule = Policy['comparisons'][number]
type Category = keyof typeof categories
type Trial = {
  entry: string
  scenario: string
  summary: { count: number; digest: string; changes: number; source: string }
}
const defaultScenario: Record<string, string> = {
  O04: 'D1011-L1',
  O09: 'D1010-L1',
  R12: 'D1012-L1',
  O05: 'D1008-L1',
  O06: 'D1008-L1',
  R10: 'D1007-L2',
}
const issueMessage = (e: unknown) => (e instanceof Error ? e.message : '操作失败')
const lines = (text: string) => (text ? text.split(/[，、,]/) : [])
const fieldsOf = (node: string, p: Plan) => names(node, p.documents)

export function VerificationSettings(props: Props) {
  const [open, set] = useState(false)
  const p = props.plan.policy
  return (
    <div className="vs-launch">
      <FileScan size={19} />
      <div>
        <b>{p?.name ?? '标准凭证'}</b>
        <small>
          {p
            ? p.fields.length +
              ' 项映射 · ' +
              p.comparisons.length +
              ' 项原案比对 · ' +
              (p.source === 'demo' ? '内置台账' : '自定义来源')
            : '当前按标准模板核验，可创建自定义模板。'}
        </small>
      </div>
      <button type="button" onClick={() => set(true)}>
        {props.edit ? '配置凭证验真' : '查看验真配置'} <ArrowRight size={14} />
      </button>
      {open && createPortal(<Editor {...props} close={() => set(false)} />, document.body)}
    </div>
  )
}
function Editor({ d, node, plan, edit, change, close }: Props & { close: () => void }) {
  const [stage, move] = useState(0)
  const [connecting, setConnecting] = useState(false)
  const [draft, set] = useState<Plan>(() => ({ ...plan, policy: plan.policy ?? initialPolicy(node, plan) }))
  const policy = draft.policy!,
    labels = fieldsOf(node, draft),
    opts = targets(node, draft),
    origin = originals(node)
  const [catalog, load] = useState<ConfigCatalog>({ templates: [], sources: [] })
  const [error, warn] = useState(''),
    [message, say] = useState(''),
    [busy, spin] = useState(false)
  const [sourceName, title] = useState(''),
    [csv, choose] = useState<File>()
  const [entry, setEntry] = useState('native'),
    [scenario, select] = useState(defaultScenario[node] ?? d.scenarios[0].code)
  const [file, local] = useState<File>()
  const [result, display] = useState<FileReport>()
  const [trial, stamp] = useState<Trial | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const call = (verb: string, payload: object = {}) =>
    api('/api/vouchers/' + verb, d.space.id, { node, ...payload })
  const refresh = async () => load(await call('catalog'))
  const selected = catalog.sources.find((s) => s.id === policy.source)
  const navigate = (n: number) => {
    if (n !== stage) {
      local(undefined)
      choose(undefined)
    }
    move(n)
    warn('')
    say('')
  }
  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    warn('')
    say('')
    spin(true)
    try {
      await fn()
    } catch (e) {
      warn(issueMessage(e))
    } finally {
      spin(false)
    }
  }
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    void run(refresh)
    return () => el.close()
  }, [])
  useEffect(() => {
    stamp(null)
    if (!draft.policy) return
    const timer = setTimeout(
      () =>
        void call('trial-state', { plan: draft })
          .then((v) => {
            if (live) stamp(v.trial)
          })
          .catch(() => {}),
      200,
    )
    let live = true
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [draft])
  const update = (next: Plan) => {
    set(next)
    display(undefined)
    stamp(null)
    warn('')
  }
  const patch = (delta: Partial<Policy>) => update({ ...draft, policy: { ...policy, ...delta } })
  const fields = (index: number, delta: Partial<Field>) => {
    const swapped = delta.target
    patch({
      fields: policy.fields.map((f, i) =>
        i === index
          ? { ...f, ...delta }
          : f.target === swapped
            ? { ...f, target: policy.fields[index].target }
            : f,
      ),
    })
  }
  const compare = (index: number, delta: Partial<Rule>) =>
    patch({ comparisons: policy.comparisons.map((r, i) => (i === index ? { ...r, ...delta } : r)) })
  const addRule = () => {
    const key = draft.fields[0]
    patch({ comparisons: [...policy.comparisons, { field: key, op: 'eq', original: key }] })
  }
  const docs = (documents: string[]) => {
    const next = { ...draft, documents }
    const list = targets(node, next)
    const config = {
      ...policy,
      fields: policy.fields.filter((t) => list.includes(t.target)),
      comparisons: policy.comparisons.filter((t) => list.includes(t.field)),
    }
    for (const t of list)
      if (!config.fields.some((f) => f.target === t))
        config.fields.push({
          target: t,
          label: fieldsOf(node, next)[t],
          aliases: [],
          column: fieldsOf(node, next)[t],
        })
    update({ ...next, policy: config })
  }
  const save = () =>
    void run(async () => {
      await call('template', { plan: draft })
      await refresh()
      say('已另存模板，可在此节点复用。修改后请用新名称另存。')
    })
  const importLedger = () =>
    void run(async () => {
      if (!csv || !sourceName.trim()) throw Error('请命名并选择台账 CSV 文件')
      if (csv.size > 500000) throw Error('台账需小于 500 KB')
      const source = await call('import-ledger', { title: sourceName, csv: await csv.text() })
      await refresh()
      patch({ source: source.id })
      say(source.replay ? '已选中内容相同的已有台账。' : '导入完成。请核对字段映射后试识别。')
    })
  const download = () =>
    void run(async () => {
      const { rows } = await call('sample-ledger')
      const quote = (t: unknown) => {
        const value = String(t ?? '')
        if (/^\s*[=+@-]/.test(value.normalize('NFKC'))) throw Error('请移除台账列开头的公式符号后再下载')
        return '"' + value.replaceAll('"', '""') + '"'
      }
      const table = [
        [...fixedHeaders, ...policy.fields.map((t) => t.column)],
        ...rows.map(
          (r: {
            scenario: string
            entry: string
            issuer: string
            status: string
            sha256: string
            fields: Record<string, unknown>
          }) => [
            r.scenario,
            r.entry,
            r.issuer,
            r.status,
            r.sha256,
            ...policy.fields.map((t) => r.fields[builtinLabel(node, t.target)]),
          ],
        ),
      ]
      const url = URL.createObjectURL(
        new Blob(['\uFEFF' + table.map((a) => a.map(quote).join(',')).join('\r\n')], {
          type: 'text/csv;charset=utf-8',
        }),
      )
      const a = document.createElement('a')
      a.href = url
      a.download = node + '-验真台账样例.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
    })
  const test = () =>
    void run(async () => {
      if (file && file.size < 1) throw Error('样例文件不能为空')
      if (file && file.size > 5242880) throw Error('请选择 5 MB 以内的样例')
      display(undefined)
      const { report, tamperBlocked } = await call('trial', {
        plan: draft,
        scenario,
        entry,
        file: file ? { name: file.name, base64: await encode(file) } : undefined,
      })
      display(report)
      if (report.verified && tamperBlocked) {
        stamp((await call('trial-state', { plan: draft })).trial)
        say('正反例通过，原件匹配，移除签发记录后已拦截。')
      }
    })
  const setFormat = (k: Policy['formats'][number]) =>
    patch({
      formats: policy.formats.includes(k) ? policy.formats.filter((t) => t !== k) : [...policy.formats, k],
    })
  const type = (key: string) => keyType(node, key)
  const kind = (key: string) => (type(key) === 'money' ? '金额' : type(key) === 'boolean' ? '是非' : '文本')
  const option = (key: string) => (
    <option key={key} value={key}>
      {labels[key]} · {kind(key)}
    </option>
  )
  const apply = () => {
    if (
      !policy.name.trim() ||
      !policy.formats.length ||
      policy.fields.some((t) => !t.label.trim() || !t.column.trim())
    ) {
      warn('请填写模板名称、格式、字段和台账列。')
      return
    }
    change(draft)
    close()
  }
  return (
    <dialog
      ref={dialog}
      className="vs"
      aria-label="凭证验真配置"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy && !connecting) close()
      }}
    >
      <header>
        <div className="vs-symbol">
          <FileScan size={24} />
        </div>
        <div>
          <small>
            {node}　{roles[draft.reviewer]}复核　/　{edit ? '编辑配置' : '只读配置'}
          </small>
          <h2>{policy.name || '新建凭证模板'}</h2>
        </div>
        <button aria-label="关闭凭证配置" disabled={busy || connecting} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="vs-body">
        <div className="vs-nav" role="navigation" aria-label="验真设置">
          {tabs.map((t, i) => {
            const Icon = icons[i]
            return (
              <button
                key={t}
                disabled={busy || connecting}
                aria-pressed={stage === i}
                onClick={() => navigate(i)}
              >
                <Icon size={17} />
                {t}
                {i === 5 && trial && <Check size={14} />}
              </button>
            )
          })}
        </div>
        <section className="vs-work" key={stage}>
          <div className="vs-top">
            <h3>{tabs[stage]}</h3>
            <small>
              {stage + 1} / {tabs.length}
            </small>
          </div>
          <fieldset disabled={!edit || busy}>
            {stage === 0 && (
              <>
                {edit && (
                  <div className="vs-line">
                    <label>
                      从模板创建
                      <select
                        aria-label="从模板创建"
                        value=""
                        onChange={(e) => {
                          if (!e.target.value) return
                          const saved = catalog.templates.find((t) => t.id === e.target.value)?.plan
                          const base = {
                            ...draft,
                            documents: defaultDocs(node),
                            fields: Object.keys(capabilities[node].fields),
                          }
                          update(
                            saved
                              ? {
                                  ...draft,
                                  documents: saved.documents,
                                  fields: saved.fields,
                                  policy: saved.policy,
                                }
                              : { ...base, policy: initialPolicy(node, base) },
                          )
                        }}
                      >
                        <option value="">选用已有模板</option>
                        <option value="standard">节点标准模板</option>
                        {catalog.templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      onClick={() => {
                        const p = initialPolicy(node, draft)
                        update({ ...draft, policy: { ...p, name: '', comparisons: [] } })
                      }}
                    >
                      <Plus size={15} />
                      新建模板
                    </button>
                  </div>
                )}
                <div className="vs-pair">
                  <label>
                    模板名称
                    <input
                      aria-label="模板名称"
                      maxLength={40}
                      value={policy.name}
                      onChange={(e) => patch({ name: e.target.value })}
                      placeholder="如 华东仓揽收单"
                    />
                  </label>
                  <label>
                    最低识别置信度 (%)
                    <input
                      aria-label="最低识别置信度"
                      type="number"
                      min={50}
                      max={100}
                      value={policy.confidence}
                      onChange={(e) => patch({ confidence: Number(e.target.value) })}
                    />
                  </label>
                </div>
                <b>接受文件格式</b>
                <div className="vs-row">
                  {(Object.keys(formats) as Policy['formats']).map((k) => (
                    <button
                      key={k}
                      aria-pressed={policy.formats.includes(k)}
                      disabled={policy.formats.length === 1 && policy.formats.includes(k)}
                      onClick={() => setFormat(k)}
                    >
                      {policy.formats.includes(k) && <Check size={14} />}
                      {formats[k]}
                    </button>
                  ))}
                </div>
                <b>材料编号</b>
                <p>一份凭证可包含多个编号。下方名称会用在比对表和复核记录中。</p>
                {draft.documents.map((v, i) => (
                  <div key={i} className="vs-line">
                    <label>
                      材料 {i + 1}
                      <input
                        aria-label={'材料 ' + (i + 1)}
                        value={v}
                        maxLength={32}
                        onChange={(e) => docs(draft.documents.map((d, j) => (i === j ? e.target.value : d)))}
                      />
                    </label>
                    <button
                      disabled={i !== draft.documents.length - 1 || i === 0}
                      aria-label={'移除材料 ' + (i + 1)}
                      onClick={() => docs(draft.documents.slice(0, -1))}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
                <button
                  disabled={draft.documents.length >= 5}
                  onClick={() => docs([...draft.documents, '新增编号' + (draft.documents.length + 1)])}
                >
                  <Plus size={14} />
                  增加材料编号
                </button>
              </>
            )}
            {stage === 1 && (
              <>
                <p>
                  原件上每个字段只对应一个业务目标。更换目标会交换两行的映射，台账列跟随原件字段。金额单位为元。
                </p>
                <div className="vs-map-head">
                  <span>原件字段 / 其他叫法</span>
                  <span>写入位置</span>
                  <span>验真台账列</span>
                </div>
                {policy.fields.map((f, i) => (
                  <div key={i} className="vs-map">
                    <label>
                      <small>原件字段</small>
                      <input
                        aria-label={'原件字段 ' + (i + 1)}
                        value={f.label}
                        maxLength={40}
                        onChange={(e) => fields(i, { label: e.target.value })}
                      />
                      <input
                        aria-label={'字段别名 ' + (i + 1)}
                        value={f.aliases.join('、')}
                        onChange={(e) => fields(i, { aliases: lines(e.target.value) })}
                        placeholder="别名用顿号分开"
                      />
                    </label>
                    <label>
                      <small>业务目标</small>
                      <select
                        aria-label={'映射到 ' + (i + 1)}
                        value={f.target}
                        onChange={(e) => fields(i, { target: e.target.value })}
                      >
                        {opts.map(option)}
                      </select>
                      <em>
                        {identity(node).includes(f.target)
                          ? '关联原案'
                          : f.target.startsWith('doc.')
                            ? '补入编号'
                            : '更正字段'}
                      </em>
                    </label>
                    <label>
                      <small>台账列</small>
                      <input
                        aria-label={'台账列 ' + (i + 1)}
                        value={f.column}
                        maxLength={40}
                        list="vs-columns"
                        onChange={(e) => fields(i, { column: e.target.value })}
                      />
                      <em data-error={!selected?.headers.includes(f.column)}>
                        {selected?.headers.includes(f.column) ? '已匹配' : '待匹配'}
                      </em>
                    </label>
                  </div>
                ))}
                <datalist id="vs-columns">
                  {selected?.headers.map((k) => (
                    <option key={k} value={k} />
                  ))}
                </datalist>
              </>
            )}
            {stage === 2 && (
              <>
                <p>必须满足全部比对项。订单关联、签发记录、金额和节点规则始终生效。</p>
                <div className="vs-required">
                  <ShieldCheck size={17} />
                  {identity(node)
                    .map((k) => labels[k])
                    .join(' · ')}
                  　始终与原案一致
                </div>
                {policy.comparisons.map((r, i) => (
                  <div className="vs-compare" key={i}>
                    <label>
                      凭证字段
                      <select
                        aria-label={'比对字段 ' + (i + 1)}
                        value={r.field}
                        onChange={(e) => {
                          const field = e.target.value
                          compare(i, {
                            field,
                            op: 'eq',
                            tolerance: undefined,
                            original: origin.includes(field)
                              ? field
                              : origin.find((t) => type(t) === type(field))!,
                          })
                        }}
                      >
                        {opts.map(option)}
                      </select>
                    </label>
                    <label>
                      比较方式
                      <select
                        aria-label={'比对方式 ' + (i + 1)}
                        value={r.op}
                        onChange={(e) =>
                          compare(i, {
                            op: e.target.value as Rule['op'],
                            tolerance: e.target.value === 'within' ? 1 : undefined,
                          })
                        }
                      >
                        {Object.entries(operators)
                          .filter(([k]) => type(r.field) === 'money' || ['eq', 'ne'].includes(k))
                          .map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      原案字段
                      <select
                        aria-label={'原案字段 ' + (i + 1)}
                        value={r.original}
                        onChange={(e) => compare(i, { original: e.target.value })}
                      >
                        {origin.filter((t) => type(t) === type(r.field)).map(option)}
                      </select>
                    </label>
                    <button
                      aria-label={'删除比对 ' + (i + 1)}
                      onClick={() => patch({ comparisons: policy.comparisons.filter((_, j) => i !== j) })}
                    >
                      <Trash2 size={15} />
                    </button>
                    {r.op === 'within' && (
                      <label>
                        差额上限（分）
                        <input
                          aria-label={'差额上限 ' + (i + 1)}
                          type="number"
                          min={0}
                          value={r.tolerance}
                          onChange={(e) => compare(i, { tolerance: Number(e.target.value) })}
                        />
                      </label>
                    )}
                  </div>
                ))}
                <button disabled={policy.comparisons.length >= 12} onClick={addRule}>
                  <Plus size={14} />
                  新增比对规则
                </button>
              </>
            )}
            {stage === 3 && (
              <>
                <label>
                  验真数据源
                  <select
                    aria-label="验真数据源"
                    disabled={connecting}
                    value={policy.source}
                    onChange={(e) => patch({ source: e.target.value })}
                  >
                    {catalog.sources.map((t) => (
                      <option value={t.id} key={t.id}>
                        {t.title} · {t.count} 条
                      </option>
                    ))}
                  </select>
                </label>
                {selected && !selected.feed && (
                  <div className="vs-ledger">
                    <b>
                      {selected.title}　·　{selected.count} 条签发记录
                    </b>
                    <p>导入人　{selected.author}</p>
                    <p>可用字段　{selected.headers.join('、') || '暂无样例，请导入台账'}</p>
                    {selected.digest && <small>SHA-256　{selected.digest}</small>}
                  </div>
                )}
                <p>核对订单、入口、签发状态、原件摘要和所有映射值。若使用演练数据，仅验证合成记录。</p>
              </>
            )}
          </fieldset>
          {stage === 3 && (
            <>
              <FeedPanel
                key={policy.source}
                node={node}
                space={d.space.id}
                columns={policy.fields.map((t) => t.column)}
                feed={selected?.feed}
                busy={busy}
                edit={edit}
                manage={d.actor.role === 'owner' && !d.actor.post}
                connecting={setConnecting}
                run={run}
                refresh={refresh}
                use={(source) => patch({ source })}
                message={(v) => {
                  say(v)
                  warn('')
                }}
              />
              <button disabled={busy || connecting} onClick={download}>
                <Download size={15} />
                下载台账样例
              </button>
              {edit && (
                <fieldset disabled={busy || connecting}>
                  <b>导入独立的签发记录</b>
                  <p>
                    选择 UTF-8 CSV，最多 500 条。固定列为{fixedHeaders.join('、')}。入口填 native 或
                    agent，状态填 valid 或 revoked。其他列在「字段映射」中选择。
                  </p>
                  <label>
                    台账名称
                    <input
                      aria-label="台账名称"
                      value={sourceName}
                      maxLength={50}
                      onChange={(e) => title(e.target.value)}
                    />
                  </label>
                  <label>
                    台账文件
                    <input
                      aria-label="台账文件"
                      type="file"
                      accept=".csv"
                      onChange={(e) => choose(e.target.files?.[0])}
                    />
                  </label>
                  <button onClick={importLedger} disabled={!sourceName.trim() || !csv}>
                    导入并选用
                  </button>
                  <p>导入即保存到当前节点，不能覆盖历史数据源。只有规则审核发布后才用于新案件。</p>
                </fieldset>
              )}
            </>
          )}
          {stage === 4 && (
            <fieldset disabled={!edit || busy}>
              <p>
                任何异常都不会放行原件。暂停后必须由{roles[draft.reviewer]}复核员填写意见，退回办理人重新补交。
              </p>
              {(Object.keys(categories) as Category[]).map((k) => {
                const x = policy.exceptions[k]
                const modify = (delta: Partial<typeof x>) =>
                  patch({ exceptions: { ...policy.exceptions, [k]: { ...x, ...delta } } })
                return (
                  <div className="vs-error-row" key={k}>
                    <label>
                      {categories[k]}
                      <select
                        aria-label={categories[k] + '处理'}
                        value={x.action}
                        onChange={(e) => modify({ action: e.target.value as typeof x.action })}
                      >
                        {Object.entries(actions).map(([v, title]) => (
                          <option key={v} value={v}>
                            {title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      办理人提示
                      <input
                        aria-label={categories[k] + '提示'}
                        maxLength={140}
                        value={x.message}
                        onChange={(e) => modify({ message: e.target.value })}
                      />
                    </label>
                  </div>
                )
              })}
            </fieldset>
          )}
          {stage === 5 && (
            <>
              <p>
                选取演练订单，用已发布的原案事实试识别。系统再移除匹配的签发记录，检查异常能否拦截。试识别不会发起业务流程。
              </p>
              {edit && (
                <fieldset disabled={busy}>
                  <div className="vs-pair">
                    <label>
                      样例订单
                      <select
                        aria-label="样例订单"
                        value={scenario}
                        onChange={(e) => {
                          select(e.target.value)
                          display(undefined)
                        }}
                      >
                        {d.scenarios.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.code} · {s.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      试验入口
                      <select
                        aria-label="试验入口"
                        value={entry}
                        onChange={(e) => {
                          setEntry(e.target.value)
                          display(undefined)
                        }}
                      >
                        <option value="native">原生工作流</option>
                        <option value="agent">Agent</option>
                      </select>
                    </label>
                  </div>
                  <label>
                    本地样例（可选）
                    <input
                      type="file"
                      aria-label="试识别文件"
                      accept=".png,.jpg,.jpeg,.pdf,.xlsx"
                      onChange={(e) => {
                        local(e.target.files?.[0])
                        display(undefined)
                      }}
                    />
                  </label>
                  <button onClick={test}>
                    <ScanLine size={15} />
                    {busy ? '试识别中…' : file ? '试识别所选文件' : '试识别内置样例'}
                  </button>
                </fieldset>
              )}
              {trial && (
                <div className="vs-ledger">
                  <b>
                    已通过试识别 · {trial.scenario} · {trial.entry === 'native' ? '原生工作流' : 'Agent'}
                  </b>
                  <p>
                    {trial.summary.source} · {trial.summary.count} 个字段 · {trial.summary.changes} 项更正 ·
                    未登记摘要已拦截
                  </p>
                  <small>SHA-256　{trial.summary.digest}</small>
                </div>
              )}
              {result && <FileComparison proof={result} space={d.space.id} />}
            </>
          )}
        </section>
      </div>
      <footer>
        <div aria-live="polite" data-error={!!error}>
          {error ||
            message ||
            (connecting ? '请先保存连接或取消新建。' : '') ||
            (trial ? '当前配置已通过试识别' : edit ? '应用到节点后，需模拟、审核并发布' : '此处仅查看规则快照')}
        </div>
        {edit ? (
          <>
            <button disabled={busy || connecting} onClick={save}>
              另存为模板
            </button>
            <button className="primary" disabled={busy || connecting} onClick={apply}>
              应用到节点
            </button>
          </>
        ) : (
          <button disabled={busy} onClick={close}>
            关闭
          </button>
        )}
      </footer>
    </dialog>
  )
}

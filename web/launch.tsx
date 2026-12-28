import { language, t as caption, count } from './i18n/locale.ts'
import { Composition } from './composition.tsx'
import { asFile } from './material-file.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Boxes,
  FileUp,
  GitBranch,
  Layers3,
  PackageOpen,
  RefreshCw,
  ScanLine,
  SlidersHorizontal,
  X,
  Database,
  MessageSquareText,
} from 'lucide-react'
import type { Blueprint, Report } from '../modules/contract.ts'
import type { Entry } from '../modules/registry.ts'
import { can, restricted } from '../examples/access.ts'
import { api, type Data } from './data.ts'
import { Constellation } from './constellation.tsx'
import { useUnsaved } from './edit-guard.ts'

type Step = { module: Entry; report?: Report }
type Pack = {
  topology: Blueprint['definition']
  id: string
  title: string
  description: string
  version: string
  types: number
  links: number
  samples: number
}
type Snapshot = {
  pipeline: { revision: number; valid: boolean; pins: Entry[] }
  catalog: Entry[]
  ai: boolean
  blank: boolean
  packs: Pack[]
  record?: {
    id: string
    title: string
    fingerprint: string
    mine: boolean
    state: string
    reason?: string
    stale: boolean
    body?: {
      blueprint?: Blueprint
      steps: Step[]
      package?: { id: string; version: string; samples: boolean }
      materials?: { question: string; files: { name: string }[]; ai: boolean }
    }
  }
}
type Page = 'desk' | 'new' | 'library' | 'modules' | 'check'
function ReportList({ steps }: { steps: Step[] }) {
  return (
    <div className="launch-results">
      {steps.map(({ module: m, report: r }) => (
        <div key={m.alias}>
          <Check size={16} />
          <strong>{m.pin.title}</strong>
          <span>{r?.items.map((i) => caption(i.label) + ' ' + i.value).join(' · ') || '已完成'}</span>
          {r?.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      ))}
    </div>
  )
}
function Preview({ b, imported }: { b: Blueprint; imported: boolean }) {
  const en = language() === 'en'
  const label = (s: string | undefined) => s && (imported ? s : caption(s))
  const [index, set] = useState(0)
  const name = (id: string) => b.definition.types.find((t) => t.key === id)?.label
  return (
    <>
      <details className="launch-details" open>
        <summary>结构明细</summary>
        <div>
          {b.definition.types.map((t) => (
            <p key={t.key}>
              <b translate="no">{label(t.label)}</b>
              {' · '}
              <span translate="no">
                {t.fields
                  .map((f) => {
                    const type = en
                      ? { integer: 'Integer', string: 'Text', boolean: 'Boolean', money: 'CNY cents' }[f.type]
                      : { integer: '整数', string: '文本', boolean: '是非', money: '分' }[f.type]
                    return label(f.label) + (en ? ' (' + type + ')' : '（' + type + '）')
                  })
                  .join(en ? ', ' : '、')}
              </span>
            </p>
          ))}
          {b.definition.links.map((l) => (
            <p key={l.key} translate="no">
              {label(name(l.from))}　<b translate="no">{label(l.label)}</b>　{label(name(l.to))}
            </p>
          ))}
        </div>
      </details>
      {!!b.checks?.length && (
        <details className="launch-details">
          <summary>查看试算规则 · {b.checks.length}</summary>
          {b.checks.map((c) => (
            <p key={c.expression}>
              {c.label}　<code translate="no">{c.expression}</code>
            </p>
          ))}
          <p>仅核对方案包样例，不触发外部业务操作。</p>
        </details>
      )}
      {b.nodes.length > 0 && (
        <details className="launch-details">
          <summary>核对记录、关联和可见范围 · {b.nodes.length}</summary>
          {b.nodes.slice(index, index + 5).map((n) => (
            <div key={n.code}>
              <strong translate="no">
                {n.code}　{n.title}
              </strong>
              　{n.audience === 'finance' ? '财务可见' : '业务可见'}
              <p translate="no">
                {n.locator}　{n.excerpt}
              </p>
              <p translate="no">
                {Object.entries(n.values)
                  .map(
                    ([k, v]) =>
                      (b.definition.types.find((t) => t.key === n.kind)?.fields.find((f) => f.key === k)
                        ?.label ?? k) +
                      ' = ' +
                      String(v),
                  )
                  .join('，')}
              </p>
              {b.edges
                .filter((e) => e.from === n.code)
                .map((e) => (
                  <p key={JSON.stringify(e)} translate="no">
                    {b.definition.links.find((l) => l.key === e.relation)?.label} → {e.to}　{e.basis}
                  </p>
                ))}
            </div>
          ))}
          <div className="launch-line">
            <button disabled={!index} onClick={() => set(index - 5)}>
              上页
            </button>
            {index + 1} – {Math.min(index + 5, b.nodes.length)} / {b.nodes.length}
            <button disabled={index + 5 >= b.nodes.length} onClick={() => set(index + 5)}>
              下页
            </button>
          </div>
        </details>
      )}
    </>
  )
}

export function Launch({
  d,
  children,
  changed,
  quiet,
}: {
  d: Data
  children: ReactNode
  changed: () => void
  quiet: boolean
}) {
  const profile = d.access.current
  const owner = profile.key === 'owner'
  if (
    restricted(profile) ||
    profile.post ||
    !profile.menus.includes('sources') ||
    !profile.menus.includes('model') ||
    !(owner ? can(profile, 'source') : profile.key === 'reviewer' && can(profile, 'review'))
  )
    return <>{children}</>
  return (
    <Workspace d={d} owner={owner} changed={changed} quiet={quiet}>
      {children}
    </Workspace>
  )
}

function Workspace({
  d,
  owner,
  children,
  changed,
  quiet,
}: {
  d: Data
  owner: boolean
  children: ReactNode
  changed: () => void
  quiet: boolean
}) {
  const empty = !d.space.model_rev && !d.space.edit_seq
  const [data, set] = useState<Snapshot>(),
    [page, go] = useState<Page>(empty && owner ? 'new' : 'desk')
  const [message, say] = useState(''),
    [busy, spin] = useState(false),
    [question, edit] = useState(''),
    [files, attach] = useState<File[]>([])
  const [pack, select] = useState(''),
    [samples, seed] = useState(false),
    [ai, model] = useState(false),
    [reason, note] = useState('')
  const [aliases, setAliases] = useState<string[]>([]),
    [results, show] = useState<Step[]>([]),
    [focus, layer] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const r = data?.record,
    b = r?.body?.blueprint
  const open = r?.state === 'pending' || r?.state === 'preview'
  const revision = data?.pipeline.revision ?? 0
  const selected = data?.packs.find((p) => p.id === pack)
  const [notice, notify] = useState('')
  const active = useRef(true)
  const call = (body: object) => api('/api/modules', d.space.id, body)
  const refresh = async (initial = false) => {
    const view: Snapshot = await call({ action: 'status' })
    if (!active.current) return
    set(view)
    setAliases(view.pipeline.pins.map((p) => p.alias))
    if (initial && ['pending', 'preview'].includes(view.record?.state ?? '')) go('check')
    else if (initial && !view.blank) go('desk')
  }
  useEffect(() => {
    active.current = true
    void refresh(true).catch((e) => say(e.message))
    return () => {
      active.current = false
    }
  }, [])
  const dirty = !!(
    question.trim() ||
    files.length ||
    reason.trim() ||
    busy ||
    (data && aliases.join('/') !== data.pipeline.pins.map((p) => p.alias).join('/'))
  )
  useUnsaved(dirty)
  const run = async (action: string, extra: object = {}) => {
    if (busy) return
    spin(true)
    say('')
    notify('')
    try {
      const input =
        action === 'preview' && !selected
          ? { source: { kind: 'materials', question, ai, files: await Promise.all(files.map(asFile)) } }
          : extra
      const value = await call({
        action,
        ...(['configure', 'inspect', 'preview'].includes(action) ? { revision } : {}),
        ...(['withdraw', 'submit', 'review'].includes(action)
          ? { id: r?.id, fingerprint: r?.fingerprint }
          : {}),
        ...input,
      })
      if (!active.current) return
      await refresh()
      if (action === 'inspect') {
        show(value.steps)
        notify('已检查当前模型结构 V' + value.rev + '，未发送业务记录')
      }
      if (action === 'configure') {
        notify('组合已保存')
        show([])
      }
      if (action === 'preview') {
        go('check')
        edit('')
        attach([])
        select('')
        seed(false)
        model(false)
      }
      if (action === 'withdraw' || action === 'review') {
        note('')
        go(value.state === 'installed' ? 'desk' : owner ? 'new' : 'desk')
        notify(
          value.state === 'installed' ? '本体和资料已发布' : value.state === 'withdrawn' ? '已撤回' : '已退回',
        )
        if (value.state === 'installed') changed()
      }
    } catch (e) {
      say((e as Error).message)
    } finally {
      spin(false)
    }
  }
  const change = (p: Page) => {
    if (busy) return
    go(p)
    say('')
    notify('')
    if (p !== 'library') select('')
    seed(false)
  }
  const tab = (key: Page, label: string, icon: ReactNode) => (
    <button disabled={busy} type="button" aria-pressed={page === key} onClick={() => change(key)}>
      {icon}
      {label}
    </button>
  )
  const live = selected?.topology ?? b?.definition ?? d.space.draft
  const counts = selected
    ? [selected.types, selected.links, samples ? selected.samples : 0]
    : [live.types.length, live.links.length, b?.nodes.length ?? d.objects.length]
  const emptyIntro = empty && !open && page === 'new'
  const title =
    page === 'modules'
      ? '组合技术模块'
      : page === 'library'
        ? (selected?.title ?? '行业解决方案')
        : page === 'check'
          ? (r?.title ?? '初始化') + ' · ' + (r?.state === 'pending' ? '待审核' : '预览')
          : emptyIntro
            ? '建立企业本体'
            : '对象与关系'
  const summary = emptyIntro
    ? '描述要管理的对象和关系，或从现有资料开始。'
    : page === 'modules'
      ? '选择模块实现，按依赖关系组合执行。'
      : page === 'library'
        ? '安装到当前空白工作区，演练数据可选。'
        : ''
  const registered = data?.catalog.filter((c) => aliases.includes(c.alias) && c.remote) ?? []
  const pins = aliases.map((a) => data?.catalog.find((c) => c.alias === a)).filter((e): e is Entry => !!e)
  const changedPins = aliases.join('/') !== data?.pipeline.pins.map((x) => x.alias).join('/')
  const hidden = quiet && page === 'desk'
  const remote = data?.pipeline.pins.filter((p) => p.remote) ?? []
  return (
    <>
      {!hidden && (
        <div className={'launch' + (page === 'desk' ? ' compact' : '')} data-page={page}>
          <div className="launch-hero">
            <div className="launch-copy" aria-label={d.space.title}>
              <div className="launch-tag">
                <Layers3 size={16} />
                {empty ? '空白工作区' : '本体工作区'}
                <i />
                {empty ? '初始化' : 'V' + d.space.model_rev}
              </div>
              <h2>{title}</h2>
              {summary ? (
                <p>{summary}</p>
              ) : (
                <div className="launch-counts">
                  {['对象类型', '关系类型', '记录'].map((label, i) => (
                    <button key={i} aria-pressed={focus === i} onClick={() => layer(i)}>
                      <b>{counts[i]}</b>
                      {language() === 'en' && counts[i] === 1
                        ? ['Object type', 'Link type', 'Record'][i]
                        : label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <Constellation key={page + pack + (r?.state ?? '')} model={live} focus={focus} busy={busy} />
          </div>
          <div className="launch-nav">
            {owner && empty && !open && tab('new', '描述需求', <MessageSquareText size={16} />)}
            {owner &&
              empty &&
              !open &&
              !!data?.packs.length &&
              tab('library', '安装方案包', <PackageOpen size={16} />)}
            {open && tab('check', r?.state === 'pending' ? '审核初始化' : '预览初始化', <ScanLine size={16} />)}
            {tab('desk', empty ? '工作台' : '工作对话', <GitBranch size={16} />)}
            <Composition
              profile={d.access.current}
              key={d.space.id + d.access.current.key}
              space={d.space}
              owner={owner}
              disabled={busy || dirty}
              staged={() => {
                void refresh(true).catch((e) => say(e.message))
              }}
            />
            {owner && tab('modules', '技术模块', <SlidersHorizontal size={16} />)}
            <button
              type="button"
              className="launch-reload"
              disabled={busy}
              aria-label="更新初始化状态"
              onClick={() => {
                void refresh(true).catch((e) => say(e.message))
                changed()
              }}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          {message && (
            <p className="launch-error" role="alert">
              {message}
            </p>
          )}
          {notice && (
            <p className="launch-notice" role="status">
              {notice}
            </p>
          )}
          {page !== 'desk' && (
            <fieldset className="launch-main" disabled={busy || !data}>
              {busy && (
                <div role="status" className="launch-progress">
                  正在核验工作区和模块结果…
                </div>
              )}
              {r?.state === 'rejected' && (
                <p>
                  上一份申请已退回 · <span translate="no">{r.reason}</span>
                </p>
              )}
              {page === 'new' && !open && (
                <>
                  {!d.access.choices.some((c) => c.key === 'reviewer') &&
                    ['local_implicit', 'demo'].includes(d.access.mode) && (
                      <p>请先在「身份与数据权限」配置资料审核员，或由已授权的同事复核。</p>
                    )}
                  <label className="launch-label" htmlFor="intent">
                    需要维护哪些数据？
                  </label>
                  <div className="launch-input">
                    <textarea
                      id="intent"
                      value={question}
                      maxLength={1500}
                      onChange={(e) => edit(e.target.value)}
                      placeholder="例如，管理设备和车间。设备包含编号、名称、工时，设备属于车间。"
                    />
                    <input
                      hidden
                      type="file"
                      ref={picker}
                      multiple
                      accept=".csv,.tsv,.xlsx,.xls,.pdf,.md,.txt,.docx,.pptx"
                      onChange={(e) => {
                        const next = [...files, ...Array.from(e.target.files ?? [])]
                        e.target.value = ''
                        if (next.length > 6 || next.reduce((n, f) => n + f.size, 0) > 7000000) {
                          say('最多 6 份资料，总计 7 MB')
                          return
                        }
                        say('')
                        attach(next)
                      }}
                    />
                    {files.map((file, i) => (
                      <button key={i} onClick={() => attach(files.filter((_, j) => j !== i))}>
                        <X size={14} />
                        <span translate="no">{file.name}</span>
                      </button>
                    ))}
                    <div className="launch-line">
                      <button onClick={() => picker.current?.click()}>
                        <FileUp size={16} />
                        导入资料
                      </button>
                      {data?.ai && (
                        <label>
                          <input type="checkbox" checked={ai} onChange={(e) => model(e.target.checked)} />
                          仅将需求发给已配置模型
                        </label>
                      )}
                      <button
                        className="primary"
                        disabled={(!question.trim() && !files.length) || !data?.pipeline.valid}
                        onClick={() => void run('preview')}
                      >
                        生成预览 <ArrowUpRight size={17} />
                      </button>
                    </div>
                  </div>
                  <p>CSV、Excel、文本或文档，最多 6 份、7 MB。表格记录将作为业务可见资料送审。</p>
                  <details className="launch-details">
                    <summary>如何自动关联表格</summary>
                    <p>
                      每张工作表或 CSV
                      文件对应一种对象。用「编号」作唯一标识，缺省使用首列。例如在设备表中添加「车间编号」，匹配车间表的「编号」。文本可写「设备包含编号、名称，设备属于车间」。初始化最多
                      200 条记录。
                    </p>
                  </details>
                </>
              )}
              {page === 'library' && !open && (
                <>
                  <div className="launch-packs">
                    {data?.packs.map((p) => (
                      <button
                        key={p.id}
                        aria-pressed={pack === p.id}
                        onClick={() => {
                          select(p.id)
                          seed(false)
                        }}
                      >
                        <Boxes />
                        <span>
                          <strong>{p.title}</strong> <small>v{p.version}</small>
                          <p>{p.description}</p>
                          <small>
                            {p.types} 类对象　{p.links} 种关系
                          </small>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    ))}
                  </div>
                  {selected && (
                    <div className="launch-line">
                      <label>
                        <input type="checkbox" checked={samples} onChange={(e) => seed(e.target.checked)} />
                        包含 {selected.samples} 条合成记录
                      </label>
                      <button
                        className="primary"
                        disabled={!data?.pipeline.valid}
                        onClick={() =>
                          void run('preview', {
                            source: { kind: 'package', id: selected.id, version: selected.version, samples },
                          })
                        }
                      >
                        预览安装 <ArrowUpRight size={16} />
                      </button>
                    </div>
                  )}
                  <p>仅安装模型和勾选的演练记录。外部连接、用户、历史审批和智脉权限需独立授权。</p>
                </>
              )}
              {page === 'check' && r && (
                <>
                  {r.stale ? (
                    <p role="alert">权限或模块已变化，请管理员撤回并重新生成。</p>
                  ) : (
                    b && (
                      <>
                        <h3>
                          {r.body?.package
                            ? r.body.package.samples
                              ? '包含合成演练数据'
                              : '仅安装模型'
                            : '根据需求和资料建模'}
                        </h3>
                        <p className="launch-summary">
                          {language() === 'en'
                            ? `${r.state === 'pending' ? 'Review' : 'Proposed model'} · ${count(b.definition.types.length, 'object type')}, ${count(b.definition.links.length, 'relationship')} and ${count(b.nodes.length, 'record')}. ${r.state === 'pending' ? 'Check the source data and access before approving.' : 'No changes have been published.'}`
                            : `${r.state === 'pending' ? '待审核' : '建模建议'} · ${b.definition.types.length} 类对象、${b.definition.links.length} 种关系、${b.nodes.length} 条记录。${r.state === 'pending' ? '请核对资料和可见范围后再批准。' : '尚未发布任何变更。'}`}
                        </p>
                        {r.body?.materials && (
                          <p translate="no">
                            {r.body.materials.question}　{r.body.materials.files.map((f) => f.name).join('、')}
                          </p>
                        )}
                        <ReportList steps={r.body!.steps} />
                        <Preview b={b} imported={!!r.body?.materials} />
                      </>
                    )
                  )}
                  {r.state === 'pending' && owner && (
                    <p>
                      已提交。请由另一位资料审核员进入此工作区审核。未配置时，请先撤回并在「身份与数据权限」分配审核人。
                    </p>
                  )}
                  {!owner && r.state === 'pending' && !r.stale && (
                    <>
                      <label htmlFor="launch-reason">审核意见</label>
                      <input
                        id="launch-reason"
                        value={reason}
                        maxLength={120}
                        onChange={(e) => note(e.target.value)}
                      />
                    </>
                  )}
                  <div className="launch-line">
                    {owner && <button onClick={() => void run('withdraw')}>撤回申请</button>}
                    {owner && r.mine && !r.stale && r.state === 'preview' && (
                      <button className="primary" onClick={() => void run('submit')}>
                        提交审核
                      </button>
                    )}
                    {!owner && !r.stale && r.state === 'pending' && (
                      <>
                        <button
                          disabled={!reason.trim() || r.mine}
                          onClick={() => void run('review', { approve: false, reason })}
                        >
                          退回
                        </button>
                        <button
                          className="primary"
                          disabled={!reason.trim() || r.mine}
                          onClick={() => void run('review', { approve: true, reason })}
                        >
                          通过并发布
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}

              {page === 'modules' && data && (
                <>
                  <div className="launch-line">
                    <h3>执行顺序</h3>
                    <small>
                      {revision ? '组合 V' + revision : '默认组合'}　{registered.length} 个独立服务
                    </small>
                  </div>
                  {data.record?.state === 'installed' && (
                    <p>
                      已安装 {data.record.title} {data.record.body?.package?.version}
                    </p>
                  )}
                  {open && <p>处理完当前申请后可以更换组合。</p>}
                  <div className="launch-flow">
                    {['semantic', 'graph', 'quality', 'coverage', 'simulation', 'impact'].map((stage, i) => {
                      const matches = data.catalog.filter((c) => c.pin.stage === stage)
                      const selected = pins.find((c) => c.pin.stage === stage)
                      const replace = (alias: string) => {
                        const current = data.catalog.find((c) => c.alias === alias)
                        const map = new Map(pins.map((p) => [p.pin.stage as string, p.alias]))
                        if (current) map.set(stage, alias)
                        else map.delete(stage)
                        setAliases(
                          ['semantic', 'graph', 'quality', 'coverage', 'simulation', 'impact'].flatMap(
                            (s) => map.get(s) ?? [],
                          ),
                        )
                      }
                      return (
                        <label key={stage}>
                          <span>0{i + 1}</span>
                          <b>{matches[0]?.pin.title}</b>
                          <select
                            aria-label={matches[0]?.pin.title + ' 模块'}
                            disabled={open}
                            value={selected?.alias ?? ''}
                            onChange={(e) => replace(e.target.value)}
                          >
                            {(stage === 'coverage' || stage === 'simulation') && (
                              <option value="">跳过此检查</option>
                            )}
                            {matches.map((c) => (
                              <option key={c.alias} value={c.alias}>
                                {c.remote ? c.alias : '本机内置'} · {c.pin.version}
                              </option>
                            ))}
                          </select>
                        </label>
                      )
                    })}
                  </div>
                  <p>已注册的独立服务由平台管理员为本工作区授权。方案包已含模型和图谱，直接进入校验和评估。</p>
                  {!data.pipeline.valid && <p role="alert">模块版本或授权有变化，请重新选择并注册。</p>}
                  <div className="launch-line">
                    {!!d.space.model_rev && (
                      <button
                        disabled={changedPins || !data.pipeline.valid}
                        onClick={() => void run('inspect')}
                      >
                        <Database size={16} />
                        检查当前结构
                      </button>
                    )}
                    <button
                      className="primary"
                      disabled={open || (!!revision && !changedPins && data.pipeline.valid)}
                      onClick={() => void run('configure', { aliases })}
                    >
                      注册并保存组合
                    </button>
                  </div>
                  {!!results.length && <ReportList steps={results} />}
                </>
              )}
              {!!remote.length && page !== 'check' && (
                <p>
                  此组合将把对应步骤需要的结构或表格记录发送到已授权的独立服务　
                  {remote.map((m) => m.alias).join('、')}
                </p>
              )}
            </fieldset>
          )}
        </div>
      )}
      {page === 'desk' && children}
    </>
  )
}

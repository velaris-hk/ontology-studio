import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BookOpenText,
  Box,
  Check,
  CircleCheck,
  FileSpreadsheet,
  FileText,
  FolderUp,
  GitFork,
  ListFilter,
  Plus,
  RefreshCw,
  Shapes,
  TextCursorInput,
  X,
} from 'lucide-react'
import { language, count } from './i18n/locale.ts'
import { Composition } from './composition.tsx'
import { api, published, stamp, type Data } from './data.ts'
import type { Proposal, Vote } from '../src/proposals.ts'

type FileMeta = { name: string; size: number; sha256: string }
type Batch = {
  id: string
  base_rev: number
  base_seq: number
  state: string
  mode: string
  author: string
  created_at: string
  files: FileMeta[]
  published_rev?: number
  items: Proposal[]
  decisions?: Vote[]
  stats: Record<string, number>
  warnings: string[]
  failure?: string
  reviewer?: string
  review_note?: string
  publish_note?: string
}
type Payload = { jobs: Batch[]; job: Batch | null; engines: { oa: boolean; nv: boolean; deep: boolean } }
const states: Record<string, string> = {
  running: '提取中',
  pending: '待审核',
  approved: '待发布',
  published: '已发布',
  failed: '提取失败',
  unchanged: '无变更',
  rejected: '已驳回',
}
const modes: Record<string, string> = { standard: '标准提取', deep: '本机语义增强' }
const fields = { string: '文本', integer: '整数', money: '金额（分）', boolean: '布尔值' }
const kinds = { object: '对象', property: '属性', relation: '关系', rule: '业务规则' }
const icons = { object: Box, property: TextCursorInput, relation: GitFork, rule: BookOpenText }
const origins = {
  oa: 'Ontology Anything',
  nv: 'NVIDIA 术语模块',
  local: '本机语义增强',
  join: '跨表键匹配',
  doc: '原文解析',
}
const inferred = (t: Proposal) => t.engines.length === 1 && t.engines[0] === 'local'
const safe = (t: Proposal) =>
  t.match === 'new' && t.kind !== 'rule' && !inferred(t) && !t.detail.includes('有差异')
const describe = (f: FileMeta | File) => f.name + ' · ' + Math.ceil(f.size / 1024).toLocaleString() + ' KB'
const extensions = '.xlsx,.xls,.csv,.tsv,.docx,.doc,.pdf,.pptx,.md,.txt'
function serialize(f: File) {
  return new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: f.name, data: String(reader.result).split(',')[1] })
    reader.onerror = () => reject(Error('文件读取失败'))
    reader.readAsDataURL(f)
  })
}
function Lineage({ active = false }) {
  return (
    <svg
      viewBox="0 0 180 78"
      aria-hidden="true"
      className={'bm-lineage' + (active ? ' bm-processing' : '')}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <g className="bm-wires">
        <path d="M29 18H42C66 18 50 39 81 39H104C131 39 116 12 149 12" />
        <path d="M29 60H42C64 60 52 39 81 39H149" />
        <path d="M104 39C131 39 116 66 149 66" />
      </g>
      <FileText x="4" y="6" />
      <FileSpreadsheet x="4" y="48" />
      <path d="m91 19 18 10v20L91 59 73 49V29Z" fill="var(--accent-soft)" />
      <Box x="79" y="27" />
      {[12, 39, 66].map((y) => (
        <g key={y}>
          <rect x="149" y={y - 8} width="26" height="16" rx="4" />
          <path d={`M155 ${y}h14`} />
        </g>
      ))}
    </svg>
  )
}
function Intake({
  pilot,
  engines,
  submit,
  busy,
}: {
  pilot: boolean
  engines: Payload['engines']
  submit: (files: File[] | null, mode: string) => void
  busy: boolean
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [files, set] = useState<File[]>([])
  const [mode, select] = useState('standard')
  const [drag, over] = useState(false)
  const [issue, report] = useState('')
  const add = (extra: File[]) => {
    const next = [...files, ...extra]
    if (next.some((f) => !f.size || !extensions.split(',').some((ext) => f.name.toLowerCase().endsWith(ext))))
      return report('文件为空或格式不支持，请换一份可读资料。')
    if (next.length > 6 || next.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024)
      return report('最多上传 6 份资料，合计不超过 8 MB。')
    report('')
    set(next)
  }
  const disabled = busy || !engines.oa || !engines.nv || (mode === 'deep' && !engines.deep)
  return (
    <div className="bm-intake">
      <div className="bm-stack">
        <input
          type="file"
          hidden
          aria-label="选择建模资料"
          ref={picker}
          accept={extensions}
          multiple
          onChange={(e) => {
            add(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <button
          className={'bm-drop' + (drag ? ' bm-drag' : '')}
          onClick={() => picker.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            over(true)
          }}
          onDragLeave={() => over(false)}
          onDrop={(e) => {
            e.preventDefault()
            over(false)
            add(Array.from(e.dataTransfer.files))
          }}
        >
          <Lineage />
          <strong>拖入业务资料，或点击选择文件</strong>
          <span>Excel, CSV, TSV, Word, PDF, PPTX, Markdown, TXT</span>
          <span>最多 6 份，合计 8 MB。扫描件请先识别文字。</span>
        </button>
        {issue && <p role="alert">{issue}</p>}
        {files.map((f, i) => (
          <div className="bm-row" key={i}>
            <FileText size={15} />
            <span className="bm-fill">{describe(f)}</span>
            <button
              aria-label={'移除 ' + f.name}
              onClick={() => {
                set(files.filter((_, k) => k !== i))
                report('')
              }}
            >
              <X size={15} />
            </button>
          </div>
        ))}
        <small>文件在本机解析，结束后清除临时原件。批次保留文件名、摘要、证据片段和审核记录。</small>
      </div>
      <div className="bm-stack">
        <h2>提取方式</h2>
        {Object.entries(modes).map(([k, v]) => (
          <button
            className="bm-mode"
            key={k}
            aria-pressed={mode === k}
            disabled={k === 'deep' && !engines.deep}
            onClick={() => select(k)}
          >
            <strong>
              {v}
              {mode === k && <CircleCheck size={16} />}
            </strong>
            <span>
              {k === 'standard'
                ? '用表头、跨表键与原文条款建模，无需大模型。'
                : engines.deep
                  ? '增加 Qwen3 术语归纳和段落分析，推断结果需单独复核。'
                  : '需先安装本地模型与 MLX。'}
            </span>
          </button>
        ))}
        {!engines.nv || !engines.oa ? (
          <p role="alert">本机引擎未就绪。请运行 python3 scripts/modeling/setup.py</p>
        ) : null}
        <div className="bm-row">
          <button className="primary" disabled={disabled || !files.length} onClick={() => submit(files, mode)}>
            <FolderUp size={16} />
            开始提取
          </button>
          {pilot && (
            <button disabled={disabled} onClick={() => submit(null, mode)}>
              使用皓湖样例
            </button>
          )}
        </div>
        {pilot && <small>样例含退款与经营贡献规范、六张工作表，均为合成资料。</small>}
      </div>
    </div>
  )
}
type Change = NonNullable<Vote['edit']>
function Candidates({
  d,
  batch,
  save,
  busy,
  go,
}: {
  d: Data
  batch: Batch
  save: (body: object, action: string) => void
  busy: boolean
  go: () => void
}) {
  const all = batch.items
  const owner = d.actor.role === 'owner'
  const review = batch.state === 'pending' && !owner
  const publish = batch.state === 'approved' && owner
  const outdated =
    (batch.base_rev !== d.space.model_rev || batch.base_seq !== d.space.edit_seq) &&
    ['pending', 'approved'].includes(batch.state)
  const changes = all.filter((t) => t.match !== 'same')
  const [kind, filter] = useState('')
  const [only, restrict] = useState(false)
  const [focus, pick] = useState(() => sessionStorage.getItem('trace:' + batch.id) ?? (changes[0] ?? all[0]).id)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    sessionStorage.removeItem('trace:' + batch.id)
    const wrap = list.current,
      active = wrap?.querySelector<HTMLElement>('button[aria-pressed=true]')
    if (wrap && active) {
      const delta = active.getBoundingClientRect().top - wrap.getBoundingClientRect().top
      if (delta < 0 || delta + active.offsetHeight > wrap.clientHeight) wrap.scrollTop += delta - 60
    }
  }, [focus, kind, only])
  const [note, write] = useState('')
  const [votes, record] = useState<Record<string, Vote>>(
    Object.fromEntries((batch.decisions ?? []).map((t) => [t.id, t])),
  )
  const [edits, edit] = useState<Record<string, Change>>(
    Object.fromEntries((batch.decisions ?? []).map((t) => [t.id, t.edit ?? {}])),
  )
  const accepted = Object.values(votes).filter((v) => v.accept).length
  const remaining = changes.length - Object.keys(votes).length
  const visible = all.filter(
    (t) => (!kind || kind === t.kind) && (!only || (t.match !== 'same' && !votes[t.id])),
  )
  const current = visible.find((t) => t.id === focus) ?? visible[0]
  const value = (t: Proposal) => ({ ...t, ...edits[t.id] })
  const types = new Map(published(d).types.map((t) => [t.key, t.label]))
  all.filter((t) => t.kind === 'object' && t.match !== 'same').forEach((t) => types.set(t.key, value(t).label))
  const name = (id: string) => types.get(id) ?? (id || '全局')
  const unit = (t: Proposal) =>
    t.kind === 'relation'
      ? name(t.parent) + ' → ' + name(t.target)
      : t.kind === 'object'
        ? t.key
        : name(t.parent) + (t.kind === 'property' ? ' · ' + fields[t.type] : '')
  const editable = review && current?.match !== 'same' && !outdated
  const v = current && value(current)
  const unknownScope =
    current?.kind === 'rule' &&
    current.match === 'conflict' &&
    !current.parent &&
    edits[current.id]?.parent === undefined
  const patch = (delta: Change) => {
    edit({ ...edits, [current.id]: { ...edits[current.id], ...delta } })
    const next = { ...votes }
    delete next[current.id]
    record(next)
  }
  const decision = (accept: boolean) =>
    record({ ...votes, [current.id]: { id: current.id, accept, edit: accept ? edits[current.id] : undefined } })
  const choose = (s: string) => {
    filter(s)
    pick('')
  }
  const noteTitle = review ? '审核意见' : '发布说明'
  const en = language() === 'en'
  const acceptedLabel = en
    ? `${accepted} accepted · ${changes.length - remaining - accepted} rejected`
    : '接受 ' + accepted + ' 项 · 驳回 ' + (changes.length - remaining - accepted) + ' 项'
  const s = batch.stats
  return (
    <>
      <div className="bm-overview">
        <Lineage />
        <div className="bm-fill">
          <h2>
            {en ? count(all.length, 'suggestion') : all.length + ' 项候选'}{' '}
            <span>
              {' '}
              /{' '}
              {en
                ? `${count(changes.length, 'change')}, ${all.length - changes.length} already matched`
                : `${changes.length} 项变更，${all.length - changes.length} 项已匹配`}
            </span>
          </h2>
          <p>
            {en
              ? [
                  count(s.tables, 'table'),
                  count(s.segments, 'passage'),
                  count(s.verified, 'entity with evidence', 'entities with evidence'),
                  count(s.terms, 'table term'),
                ].join(' · ')
              : `${s.tables} 张表 · ${s.segments} 个文本段落 · ${s.verified} 个可溯源图实体 · ${s.terms} 个表术语`}
          </p>
          <details className="bm-trace">
            <summary>本批提取记录</summary>
            {s.oaDocuments == null || s.nvMapped == null ? (
              <p>旧批次未记录组件明细。请查看各候选的原始依据。</p>
            ) : (
              <>
                {(s.oaDocuments > 0 || s.tables > 0) && (
                  <p>
                    Ontology Anything ·{' '}
                    {en
                      ? `Converted ${count(s.oaDocuments, 'document')} and extracted ${count(s.tables, 'table')} locally. Created ${count(s.entities, 'entity', 'entities')} and ${count(s.edges, 'relationship')}.`
                      : `转换 ${s.oaDocuments} 份文档，离线提取 ${s.tables} 张表，生成 ${s.entities} 个图实体、${s.edges} 条图关系。`}
                  </p>
                )}
                {s.nvMapped + s.llm > 0 && (
                  <p>
                    NVIDIA Auto Ontology ·{' '}
                    {en
                      ? `${count(s.llm, 'table')} processed by the language model, ${s.nvMapped} mapped using rules.`
                      : batch.mode === 'deep'
                        ? `语义提取 ${s.llm} 张表，回退至确定性映射 ${s.nvMapped} 张表。`
                        : `确定性映射 ${s.nvMapped} 张表。`}
                  </p>
                )}
                {!s.oaDocuments && !s.tables && <p>纯文本由本机直接读取。</p>}
              </>
            )}
            <p>
              {batch.mode === 'deep'
                ? en
                  ? `Local Qwen3 processed ${count(s.llm, 'table')} and ${count(s.prose, 'passage group')}.`
                  : `本机 Qwen3 · ${s.llm} 张表、${s.prose} 组段落通过语义增强。`
                : '标准提取未调用大模型。'}
            </p>
          </details>
        </div>
        {review ? (
          <div className="bm-row">
            <button
              disabled={!changes.some((t) => safe(t) && !votes[t.id] && !edits[t.id]) || outdated}
              onClick={() => {
                const next = { ...votes }
                for (const t of changes)
                  if (safe(t) && !next[t.id] && !edits[t.id]) next[t.id] = { id: t.id, accept: true }
                record(next)
                const first = changes.find((t) => !next[t.id])
                if (first) {
                  filter('')
                  pick(first.id)
                }
              }}
            >
              接受无冲突的结构项
            </button>
            <button
              onClick={() => {
                record({})
                edit({})
              }}
            >
              重置
            </button>
          </div>
        ) : null}
      </div>
      {batch.warnings.map((msg, i) => (
        <p className="bm-warn" key={i}>
          {msg}
        </p>
      ))}
      {outdated && <p role="alert">模型已变更。请重新上传并按当前版本提取。</p>}
      <div className="bm-row bm-tabs">
        {Object.entries({ '': '全部', ...kinds }).map(([k, title]) => (
          <button key={k} aria-pressed={kind === k} onClick={() => choose(k)}>
            {title} <b>{all.filter((t) => !k || k === t.kind).length}</b>
          </button>
        ))}
        {review && (
          <button className="bm-only" aria-pressed={only} onClick={() => restrict(!only)}>
            <ListFilter size={14} />
            待判断 {remaining}
          </button>
        )}
      </div>
      <div className="bm-split">
        <div ref={list} className="bm-list" key={kind + only} aria-label="候选列表">
          {visible.map((t) => {
            const Icon = icons[t.kind],
              a = votes[t.id],
              item = value(t)
            return (
              <button
                key={t.id}
                aria-pressed={t === current}
                data-state={
                  a ? (a.accept ? 'yes' : 'no') : t.match === 'conflict' || inferred(t) ? 'warn' : t.match
                }
                onClick={() => pick(t.id)}
              >
                <Icon size={17} />
                <span>
                  <strong translate="no">{item.label}</strong>
                  <small>
                    {kinds[t.kind]} · {unit(item)}
                  </small>
                </span>
                <em>
                  {a
                    ? a.accept
                      ? '已接受'
                      : '已驳回'
                    : t.match === 'same'
                      ? '已匹配'
                      : t.match === 'conflict'
                        ? '冲突'
                        : inferred(t)
                          ? '推断'
                          : edits[t.id]
                            ? '已修改'
                            : '新增'}
                </em>
              </button>
            )
          })}
          {!visible.length && <p>此分类下没有{only ? '待判断的' : ''}候选。</p>}
        </div>
        {v && (
          <div className="bm-detail" key={v.id}>
            <div className="bm-row">
              <strong className="bm-fill">
                {kinds[v.kind]} · <span translate="no">{v.label}</span>
              </strong>
              <small>
                {v.kind === 'object' ? (v.match === 'same' ? '沿用现有类型' : '新增类型') : unit(v)}
              </small>
            </div>
            <p>
              {v.detail}
              {inferred(v) && ' 仅根据上下文推断，请单独核对归属。'}
            </p>
            {v.kind === 'rule' && <p className="bm-rule">{v.rule}</p>}
            {editable ? (
              <div className="bm-edit">
                <label>
                  显示名称
                  <input value={v.label} maxLength={120} onChange={(e) => patch({ label: e.target.value })} />
                </label>
                <label>
                  模型标识
                  <input value={v.key} maxLength={63} onChange={(e) => patch({ key: e.target.value })} />
                </label>
                {v.kind !== 'object' &&
                  ((v.kind === 'relation' ? ['parent', 'target'] : ['parent']) as ('parent' | 'target')[]).map(
                    (k) => (
                      <label key={k}>
                        {v.kind === 'relation' ? (k === 'parent' ? '起点' : '终点') : '归属对象'}
                        <select
                          value={unknownScope ? '?' : v[k]}
                          onChange={(e) => patch({ [k]: e.target.value })}
                        >
                          {unknownScope && (
                            <option disabled value="?">
                              请选择适用范围
                            </option>
                          )}
                          <option value="" disabled={v.kind !== 'rule'}>
                            {v.kind === 'rule' ? '全局' : '请选择对象'}
                          </option>
                          {Array.from(types, ([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ),
                  )}
                {v.kind === 'property' && (
                  <label>
                    属性类型
                    <select
                      value={v.type}
                      onChange={(e) => patch({ type: e.target.value as Proposal['type'] })}
                    >
                      {Object.entries(fields).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {v.kind === 'rule' && (
                  <label className="bm-full">
                    条款正文
                    <textarea
                      rows={2}
                      maxLength={520}
                      value={v.rule}
                      onChange={(e) => patch({ rule: e.target.value })}
                    />
                  </label>
                )}
              </div>
            ) : (
              <code>{v.key}</code>
            )}
            {v.kind === 'object' && (
              <div className="bm-children">
                {all
                  .filter((t) => t.parent === current.key || t.target === current.key)
                  .map((t) => {
                    const I = icons[t.kind]
                    return (
                      <button
                        key={t.id}
                        onClick={() => {
                          choose('')
                          restrict(false)
                          pick(t.id)
                        }}
                      >
                        <I size={13} />
                        {t.target === current.key ? name(t.parent) + ' → ' : ''}
                        {value(t).label}
                      </button>
                    )
                  })}
              </div>
            )}
            <div className="bm-row bm-sources">
              <strong>原始依据</strong>
              <small>{v.engines.map((t) => origins[t]).join(' · ')}</small>
            </div>
            {v.evidence.map((e, i) => (
              <div className="bm-quote" key={i}>
                <small>
                  <span translate="no">
                    {batch.files[e.file].name} · {e.at}
                  </span>
                </small>
                <p translate="no">{e.text}</p>
              </div>
            ))}
            {editable && (
              <div className="bm-row">
                <button
                  className="primary"
                  disabled={
                    unknownScope ||
                    !v.label.trim() ||
                    !/^[a-zA-Z][a-zA-Z_0-9]{0,62}$/.test(v.key) ||
                    (v.kind === 'rule' && v.rule.trim().length < 3)
                  }
                  onClick={() => decision(true)}
                >
                  <Check size={15} />
                  接受此项
                </button>
                <button onClick={() => decision(false)}>
                  <X size={15} />
                  驳回此项
                </button>
                {edits[v.id] && (
                  <button
                    onClick={() => {
                      const next = { ...edits }
                      delete next[v.id]
                      edit(next)
                      const copy = { ...votes }
                      delete copy[v.id]
                      record(copy)
                    }}
                  >
                    还原
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="bm-foot">
        {batch.review_note && (
          <p>
            <span translate="no">{batch.reviewer}</span> · {acceptedLabel}　
            <span translate="no">{batch.review_note}</span>
          </p>
        )}
        {batch.publish_note && (
          <p>
            发布说明　<span translate="no">{batch.publish_note}</span>
          </p>
        )}
        {(review || publish) && !outdated ? (
          <div className="bm-row">
            {review && <span>{acceptedLabel}</span>}
            <input
              className="bm-fill"
              aria-label={noteTitle}
              placeholder={noteTitle + '（至少 3 个字）'}
              maxLength={120}
              value={note}
              onChange={(e) => write(e.target.value)}
            />
            <button
              className="primary"
              disabled={busy || note.trim().length < 3 || (review && !!remaining)}
              onClick={() =>
                save(
                  { id: batch.id, note, ...(review ? { votes: Object.values(votes) } : {}) },
                  review ? 'review' : 'publish',
                )
              }
            >
              {review ? '提交审核结论' : '发布为 v' + (batch.base_rev + 1)}
              <ArrowRight size={15} />
            </button>
          </div>
        ) : null}
        {batch.state === 'published' && (
          <button onClick={go}>
            查看本体模型
            <ArrowRight size={14} />
          </button>
        )}
        <small>
          业务规则作为可追溯条款存入模型，实际执行需要单独配置并审核。
          {review ? ' 规则、推断和冲突项请逐项复核，离开前请提交。' : ''}
        </small>
      </div>
    </>
  )
}
export function Modeling({ d, refresh, go }: { d: Data; refresh: () => Promise<void>; go: () => void }) {
  const space = d.space.id,
    key = 'modeling:' + space
  const [data, set] = useState<Payload>()
  const [show, open] = useState(false)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const [notice, tell] = useState('')
  const sequence = useRef(0)
  const owner = d.actor.role === 'owner'
  const job = data?.job
  const load = async (id?: string) => {
    const i = ++sequence.current
    try {
      const raw = await fetch('/api/modeling/state?' + new URLSearchParams({ space, ...(id ? { id } : {}) }))
      if (raw.status === 404 && id) {
        sessionStorage.removeItem(key)
        await load()
        return
      }
      const payload = await raw.json()
      if (!raw.ok) throw Error(payload.error)
      if (i !== sequence.current) return
      if (payload.job) sessionStorage.setItem(key, payload.job.id)
      set(payload)
      warn('')
    } catch (e) {
      warn(e instanceof Error ? e.message : '无法读取建模批次')
    }
  }
  useEffect(() => {
    void load(sessionStorage.getItem(key) ?? undefined)
    return () => {
      sequence.current++
    }
  }, [key, d.space.edit_seq])
  useEffect(() => {
    if (job?.state !== 'running' || error) return
    const timer = setTimeout(() => void load(job.id), 1400)
    return () => clearTimeout(timer)
  }, [data, error])
  const run = async (action: string, getBody: () => Promise<object>) => {
    if (busy) return
    lock(true)
    warn('')
    tell('')
    try {
      const result = await api('/api/modeling/' + action, space, await getBody())
      if (result.replay) tell('相同资料已提取，已打开原批次。')
      open(false)
      await load(result.id ?? job?.id)
      if (action !== 'extract') await refresh()
    } catch (e) {
      warn(e instanceof Error ? e.message : '操作失败')
    } finally {
      lock(false)
    }
  }
  const upload = (files: File[] | null, mode: string) =>
    void run('extract', async () =>
      files ? { mode, files: await Promise.all(files.map(serialize)) } : { mode, demo: true },
    )
  const intake = owner && (!job || show)
  const status = job && states[job.state] + (job.published_rev ? ' v' + job.published_rev : '')
  return (
    <section className="bm">
      <div className="bm-tools bm-row">
        <span className="bm-row bm-fill">
          <Shapes size={17} />
          从资料提取本体候选
        </span>
        <Composition
          key={space + d.access.current.key}
          profile={d.access.current}
          space={d.space}
          owner={owner}
          disabled={busy}
          staged={() => {
            location.hash = 'center'
          }}
        />
        {!!data?.jobs.length && (
          <select
            value={job?.id}
            aria-label="选择建模批次"
            disabled={busy}
            onChange={(e) => {
              open(false)
              tell('')
              void load(e.target.value)
            }}
          >
            {data.jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {stamp(j.created_at)} · {states[j.state]} · {j.id.slice(0, 8)}
              </option>
            ))}
          </select>
        )}
        <button
          aria-label="刷新建模批次"
          title="刷新建模批次"
          disabled={busy}
          onClick={() => {
            void load(job?.id)
            void refresh()
          }}
        >
          <RefreshCw size={15} />
        </button>
        {owner && job && (
          <button
            className={show ? '' : 'primary'}
            disabled={busy || job.state === 'running'}
            onClick={() => {
              warn('')
              tell('')
              open(!show)
            }}
          >
            {show ? (
              <>
                <X size={15} />
                返回批次
              </>
            ) : (
              <>
                <Plus size={15} />
                上传新资料
              </>
            )}
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {data && (
        <div className="bm-shell">
          {intake ? (
            <Intake pilot={d.pilot} engines={data.engines} submit={upload} busy={busy} />
          ) : job ? (
            <>
              <div className="bm-top">
                <div className="bm-row">
                  <strong>{status}</strong>
                  <span>
                    基于 v{job.base_rev}　·　{modes[job.mode]}　·　{job.author}
                  </span>
                  {job.state === 'pending' && owner && <span className="bm-tip">切换至「资料审核员」复核</span>}
                  {job.state === 'approved' && !owner && <span className="bm-tip">等待建模管理员发布</span>}
                </div>
                <div className="bm-row">
                  {job.files.map((f) => (
                    <span key={f.sha256} title={f.sha256}>
                      {/\.(xlsx?|csv|tsv)$/i.test(f.name) ? (
                        <FileSpreadsheet size={14} />
                      ) : (
                        <FileText size={14} />
                      )}
                      {describe(f)}
                    </span>
                  ))}
                </div>
              </div>
              {job.state === 'running' && (
                <div className="bm-wait" role="status">
                  <Lineage active />
                  <h2>正在解析资料与核对术语</h2>
                  <p>你可以离开此页，完成后在建模批次中查看结果。</p>
                </div>
              )}
              {job.failure && <p role="alert">{job.failure}</p>}
              {!!job.items.length && (
                <Candidates
                  key={job.id + job.state}
                  batch={job}
                  d={d}
                  busy={busy}
                  go={go}
                  save={(body, action) => void run(action, async () => body)}
                />
              )}
            </>
          ) : (
            <p className="bm-wait">等待建模管理员提交资料。</p>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">正在读取建模批次…</p>}
    </section>
  )
}

import { count, language, t } from './i18n/locale.ts'
import { useRef, useState } from 'react'
import { feedKinds } from '../examples/feeds.ts'
import { FolderUp, ScanSearch, History, Search, ChevronRight, X } from 'lucide-react'
import type { Discovery } from '../src/implementation.ts'
import type { Replay } from '../src/history-replay.ts'
import './implementation.css'

const labels: Record<string, string> = { O04: '退货物流', O09: '退款到账', R12: '成本分摊' }
const read = (file: File) =>
  new Promise<{ name: string; data: string }>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve({ name: file.name, data: String(r.result).split(',')[1] })
    r.onerror = () => reject(new Error('无法读取所选文件'))
    r.readAsDataURL(file)
  })

export function Materials({
  busy,
  run,
  sample,
}: {
  busy: boolean
  sample: boolean
  run: (params: object) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [limit, set] = useState('48'),
    [error, warn] = useState(''),
    [reading, start] = useState(false)
  const invalid = !/^\d+$/.test(limit) || +limit < 1 || +limit > 200
  const disabled = busy || reading || invalid
  async function upload(files: File[]) {
    if (!files.length) return
    start(true)
    warn('')
    try {
      if (files.length > 6 || files.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024)
        throw new Error('最多 6 个文件，合计 8 MB')
      run({ limit: +limit, files: await Promise.all(files.map(read)) })
    } catch (e) {
      warn((e as Error).message)
    } finally {
      start(false)
    }
  }
  return (
    <div className="impl-tools">
      <input
        hidden
        ref={input}
        aria-label="选择实施资料"
        type="file"
        multiple
        accept=".md,.txt,.docx,.pdf,.xlsx,.xls,.csv,.tsv"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? [])
          e.currentTarget.value = ''
          void upload(files)
        }}
      />

      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        title="Word、PDF、文本和 Excel，最多 6 个文件，合计 8 MB"
      >
        <FolderUp size={16} />
        上传资料
      </button>
      {sample && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            warn('')
            run({ demo: true, limit: +limit })
          }}
        >
          载入皓湖示例
        </button>
      )}
      <details>
        <summary>更多选项</summary>
        <div className="impl-options">
          <label>
            回放最近{' '}
            <input
              type="number"
              min={1}
              max={200}
              value={limit}
              disabled={busy}
              aria-label="回放案卷数"
              onChange={(e) => set(e.target.value)}
            />{' '}
            份案卷
          </label>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              warn('')
              run({ limit: +limit })
            }}
          >
            仅读取目录
          </button>
          <small>
            支持 Word、PDF、文本和 Excel，最多 6 个文件，合计 8
            MB。优先匹配现有本体。新增对象、字段和关系可直接写在需求里。
          </small>
        </div>
      </details>
      {(invalid || error) && <p role="alert">{invalid ? '请选择 1 至 200 份案卷' : error}</p>}
    </div>
  )
}
type Feed = Discovery['feeds'][number]
const kind = (f: Feed) => feedKinds[f.kind as keyof typeof feedKinds] ?? f.kind
const size = 5
function Connections({ feeds }: { feeds: Feed[] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [node, pick] = useState(''),
    [term, search] = useState(''),
    [page, go] = useState(0)
  if (!feeds.length) return null
  const groups = [...new Set(feeds.map((f) => f.node))]
  const matching = feeds
    .filter(
      (f) =>
        (!node || node === f.node) &&
        (!term.trim() ||
          [f.title, kind(f), f.node, labels[f.node], ...f.columns.flatMap((c) => [c.from, c.column, c.target])]
            .join(' ')
            .toLowerCase()
            .includes(term.trim().toLowerCase())),
    )
    .sort((a, b) => Number(b.linked) - Number(a.linked))
  const count = Math.ceil(matching.length / size)
  const open = (code: string) => {
    pick(code)
    search('')
    go(0)
    dialog.current?.showModal()
    dialog.current?.querySelector('input')?.focus()
  }
  return (
    <div className="impl-connections">
      <div className="cc-line">
        <h3>验真来源</h3>
        <button type="button" className="impl-link" onClick={() => open('')}>
          <Search size={14} />
          查找连接
        </button>
      </div>
      {groups.map((code) => {
        const all = feeds.filter((f) => f.node === code)
        const linked = all.filter((f) => f.linked)
        const active = linked.length === 1 ? linked[0] : all.length === 1 ? all[0] : null
        return (
          <button
            key={code}
            type="button"
            className="impl-group"
            onClick={() => open(code)}
            aria-haspopup="dialog"
          >
            <b>{labels[code] ?? code}</b>
            <span title={active?.title}>
              {active
                ? (active.linked ? '已绑定 · ' : '') + kind(active) + (active.demo ? '（演练）' : '')
                : '多条可用，待确认'}
            </span>
            <small>{all.length > 1 ? all.length + ' 条' : active?.columns.length + ' 列'}</small>
            <ChevronRight size={15} />
          </button>
        )
      })}
      <dialog className="impl-browser" ref={dialog} aria-label="查找验真连接">
        <div className="cc-line">
          <h2>验真连接</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="关闭连接窗口">
            <X size={17} />
          </button>
        </div>
        <div className="impl-find">
          <select
            aria-label="按场景查找"
            value={node}
            onChange={(e) => {
              pick(e.target.value)
              go(0)
            }}
          >
            <option value="">全部场景</option>
            {groups.map((code) => (
              <option key={code} value={code}>
                {labels[code] ?? code}
              </option>
            ))}
          </select>
          <input
            type="search"
            value={term}
            placeholder="搜索名称、字段或节点"
            aria-label="搜索连接"
            onChange={(e) => {
              search(e.target.value)
              go(0)
            }}
          />
        </div>
        <div className="impl-hits" key={node + '|' + term + '|' + page}>
          {matching.slice(page * size, (page + 1) * size).map((f, i) => (
            <details key={i} name="source" open={!!node && matching.length === 1}>
              <summary>
                <b>{f.title}</b>
                <small>
                  {f.linked ? '已绑定 · ' : ''}
                  {labels[f.node] ?? f.node} · {kind(f)} · {f.columns.length} 列{f.demo ? ' · 演练' : ''}
                </small>
              </summary>
              {f.columns.map((c, j) => (
                <p key={j}>
                  {c.from} → {c.column}
                  {c.target && ' → ' + c.target}
                </p>
              ))}
            </details>
          ))}
          {!matching.length && <p>未找到匹配的连接，试试其他字段或场景。</p>}
        </div>
        <div className="cc-line">
          <small role="status">
            共 {matching.length} 条{count > 1 ? ' · 第 ' + (page + 1) + ' / ' + count + ' 页' : ''}
          </small>
          {count > 1 && (
            <div className="cc-actions">
              <button disabled={!page} onClick={() => go(page - 1)}>
                上一页
              </button>
              <button disabled={page + 1 >= count} onClick={() => go(page + 1)}>
                下一页
              </button>
            </div>
          )}
        </div>
      </dialog>
    </div>
  )
}
export function Evidence({ data: x, compact = false }: { data: Discovery; compact?: boolean }) {
  const mapped = x.tables.flatMap((t) => t.columns).filter((c) => c.key).length
  return (
    <div className={compact ? 'impl-evidence impl-compact' : 'impl-evidence'}>
      {!compact && (
        <div className="cc-line">
          <h3>
            <ScanSearch size={17} />
            实施依据
          </h3>
          <small>最近 {x.limit} 份案卷</small>
        </div>
      )}
      <div className="impl-stat">
        {[
          [x.clauses.length, '条依据'],
          [mapped, '列匹配'],
          [x.flow?.steps.length ?? 0, '个节点'],
          [x.feeds.length, '条连接'],
        ].map(([n, l]) => (
          <div key={l}>
            <strong>{n}</strong>
            <small>{l}</small>
          </div>
        ))}
      </div>
      {x.files.length > 0 && (
        <details>
          <summary>资料出处 · {x.files.length} 个文件</summary>
          {x.files.map((f, i) => (
            <div key={f.name}>
              <b translate="no">
                {i + 1}　{f.name}
              </b>
              {x.clauses
                .filter((t) => t.file === i)
                .map((t, j) => (
                  <p key={j}>
                    <strong translate="no">{t.at}</strong>　<span translate="no">{t.text}</span>
                  </p>
                ))}
            </div>
          ))}
        </details>
      )}
      {x.tables.map((t, i) => (
        <details key={i}>
          <summary>
            {t.name} · {t.count} 行 · {t.history ? '仅本地回放' : '表头与规则'}
          </summary>
          <small>
            {x.files[t.file].name} · 第 {t.row} 行表头
          </small>
          {t.columns.map((c) => (
            <p key={c.name}>
              {c.name} →{' '}
              {c.key ||
                (['入口', 'entry'].includes(c.name)
                  ? '入口标识'
                  : c.ambiguous
                    ? '有歧义，未采用'
                    : '未映射')}{' '}
              <small>{c.nodes.join(' / ')}</small>
            </p>
          ))}
        </details>
      ))}
      {x.flow ? (
        <details>
          <summary>
            {x.flow.name} · 版本 {x.flow.revision}
          </summary>
          <p>{x.flow.version}</p>
          {x.flow.steps.map((n) => (
            <div key={n.code}>
              <b>
                {n.code} · {n.name}
              </b>
              <p>
                {n.role} · {n.supported ? '可配置补证' : '流程参考'}
              </p>
              {!!n.fields.length && <small>{n.fields.join(' / ')}</small>}
            </div>
          ))}
        </details>
      ) : (
        <p>当前组织未连接智脉，仅可分析资料与本体。</p>
      )}
      <Connections key={x.id} feeds={x.feeds} />
    </div>
  )
}

function Batch({ batch: b, title, reference }: { batch: Replay['history']; title: string; reference: string }) {
  const [filter, set] = useState('changed')
  const rows = b.results.filter(
    (t) =>
      filter === 'all' || (filter === 'skipped' ? !!t.issue : !t.issue && t.before.join() !== t.after.join()),
  )
  const en = language() === 'en'
  const max = Math.max(1, ...b.byNode.flatMap((t) => [t.before, t.after]))
  return (
    <details className="impl-batch" name="history-batch">
      <summary>
        <span>
          {title} · {en ? count(b.total, 'case') : b.total + ' 份'}
        </span>
        <b>
          {b.before} → {b.after}
          {en ? '' : ' 次'}
        </b>
        <strong>{en ? `${b.changed} changed` : `${b.changed} 份变化`}</strong>
        {!!b.skipped && (
          <span className="impl-skip">{en ? `${b.skipped} skipped` : `${b.skipped} 份跳过`}</span>
        )}
      </summary>
      <small>
        {en
          ? `Comparable cases ${b.compared} / ${b.total} · Native workflow ${b.native} · Agent ${b.agent} · Skipped ${b.skipped}`
          : `可比 ${b.compared} / ${b.total} · 原生 ${b.native} · Agent ${b.agent} · 跳过 ${b.skipped}`}
      </small>
      <p>
        {reference}
        {en ? ' · Evidence requests ' : '，补证触发共 '}
        <strong>
          {b.before} → {b.after}
          {en ? '' : ' 次'}
        </strong>
      </p>
      {b.byNode.map((t) => (
        <div key={t.node} className="impl-node">
          <span>{labels[t.node] ?? t.node}</span>
          <div aria-hidden="true">
            <i style={{ width: (t.before / max) * 100 + '%' }} />
            <i style={{ width: (t.after / max) * 100 + '%' }} />
          </div>
          <b>
            {t.before} → {t.after}
          </b>
          <span>{t.added || t.removed ? '+' + t.added + ' / −' + t.removed : '无变化'}</span>
        </div>
      ))}
      <div>
        <h3>逐单对照</h3>
        <select
          aria-label={en ? 'Filter ' + t(title) : title + '筛选'}
          value={filter}
          onChange={(e) => set(e.target.value)}
        >
          <option value="changed">有变化 ({b.changed})</option>
          <option value="skipped">跳过 ({b.skipped})</option>
          <option value="all">全部 ({b.total})</option>
        </select>
        <div className="impl-list">
          {rows.length ? (
            rows.map((t, i) => (
              <div key={i}>
                <small>
                  {t.label} · {t.entry === 'native' ? '原生' : 'Agent'}
                  {t.rev ? ' · R' + t.rev : ''}
                </small>
                <p>{t.issue || (t.before.join(' + ') || '无') + ' → ' + (t.after.join(' + ') || '无')}</p>
              </div>
            ))
          ) : (
            <p>此项没有记录</p>
          )}
        </div>
      </div>
    </details>
  )
}
export function ReplayPanel({ data }: { data: Replay }) {
  const a = data.history,
    b = data.uploaded
  if (!a.total && !b.total) return null
  return (
    <div className="impl-replay">
      <div className="cc-line">
        <h2>
          <History size={18} />
          历史影响回放
        </h2>
        <small>补证次数 · 分组统计</small>
      </div>
      {a.total > 0 && <Batch title="智脉已办案卷" reference="实际记录与提案对照" batch={a} />}
      {b.total > 0 && <Batch title="上传历史订单" reference="现行规则与提案对照" batch={b} />}
    </div>
  )
}

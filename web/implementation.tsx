import { useRef, useState } from 'react'
import { FolderUp, ScanSearch, History } from 'lucide-react'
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

export function Materials({ busy, run }: { busy: boolean; run: (params: object) => void }) {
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
    <div className="impl-start">
      <div className="cc-line">
        <h3>自主实施</h3>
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
      </div>
      <p>上传制度和工作簿，自动匹配流程节点与授权字段。</p>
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
      <div className="cc-actions">
        <button disabled={disabled} onClick={() => input.current?.click()}>
          <FolderUp size={16} />
          上传资料
        </button>
        <button
          disabled={disabled}
          onClick={() => {
            warn('')
            run({ demo: true, limit: +limit })
          }}
        >
          载入皓湖示例
        </button>
        <button
          disabled={disabled}
          onClick={() => {
            warn('')
            run({ limit: +limit })
          }}
        >
          仅读取目录
        </button>
      </div>
      {invalid || error ? (
        <p role="alert">{invalid ? '请选择 1 至 200 份案卷' : error}</p>
      ) : (
        <small>本地解析 · 支持 Word、PDF、文本和 Excel · 合计 8 MB</small>
      )}
    </div>
  )
}

export function Evidence({ data: x }: { data: Discovery }) {
  const mapped = x.tables.flatMap((t) => t.columns).filter((c) => c.key).length
  return (
    <div className="impl-evidence">
      <div className="cc-line">
        <h3>
          <ScanSearch size={17} />
          实施依据
        </h3>
        <small>最近 {x.limit} 份案卷</small>
      </div>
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
          <summary>资料出处 · {x.files.map((t) => t.name).join('、')}</summary>
          {x.files.map((f, i) => (
            <div key={f.name}>
              <b>
                {i + 1}　{f.name}
              </b>
              {x.clauses
                .filter((t) => t.file === i)
                .map((t, j) => (
                  <p key={j}>
                    <strong>{t.at}</strong>　{t.text}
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
      <div className="impl-connections">
        {x.feeds.map((f, i) => (
          <details key={i}>
            <summary>
              {f.node} · {f.title} · {f.columns.length} 列{f.demo ? '（演练）' : ''}
            </summary>
            {f.columns.map((c) => (
              <p key={c.from + c.column}>
                {c.from} → {c.column}
                {c.target && ' → ' + c.target}
              </p>
            ))}
          </details>
        ))}
      </div>
    </div>
  )
}

function Batch({ batch: b, title, reference }: { batch: Replay['history']; title: string; reference: string }) {
  const [filter, set] = useState('changed')
  const rows = b.results.filter(
    (t) =>
      filter === 'all' || (filter === 'skipped' ? !!t.issue : !t.issue && t.before.join() !== t.after.join()),
  )
  const max = Math.max(1, ...b.byNode.flatMap((t) => [t.before, t.after]))
  return (
    <div className="impl-batch">
      <div className="cc-line">
        <h3>{title}</h3>
        <b>{b.changed} 份有变化</b>
      </div>
      <small>
        可比 {b.compared} / {b.total} · 原生 {b.native} · Agent {b.agent} · 跳过 {b.skipped}
      </small>
      <p>
        {reference}，补证触发共{' '}
        <strong>
          {b.before} → {b.after} 次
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
      <details>
        <summary>逐单对照 · 新增与减少的补证节点</summary>
        <select aria-label={title + '筛选'} value={filter} onChange={(e) => set(e.target.value)}>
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
      </details>
    </div>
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
        <small>只读评估 · 不改原案</small>
      </div>
      {a.total > 0 && <Batch title="智脉已办案卷" reference="实际记录与提案对照" batch={a} />}
      {b.total > 0 && <Batch title="上传历史订单" reference="现行规则与提案对照" batch={b} />}
      <small>两组样本独立统计。每份订单可能经过多个节点，补证次数按节点累计。</small>
    </div>
  )
}

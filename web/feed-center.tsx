import { useState, useEffect, useRef } from 'react'
import { Activity, ArrowRight, ChevronRight, RefreshCw, ShieldCheck } from 'lucide-react'
import { FeedPanel } from './feeds.tsx'
import { api, type Data } from './data.ts'
import { defaultDocs, defaultNames, initialPolicy, type ConfigCatalog } from '../examples/verification.ts'
import { capabilities } from '../examples/recovery.ts'
import { useUnsaved } from './edit-guard.ts'
import type { FeedInfo } from '../examples/feeds.ts'
import './feed-center.css'

const nodes = ['O04', 'O09', 'R12', 'O05', 'O06', 'R10']
export function FeedCenter({ d, bindings, monitor }: { d: Data; bindings: () => void; monitor: () => void }) {
  const [node, pick] = useState('O04')
  const [id, choose] = useState('')
  const [all, load] = useState<Record<string, FeedInfo[]>>({})
  const [busy, spin] = useState(false),
    [writing, markWrite] = useState(false),
    [editing, edit] = useState(false)
  const [message, say] = useState(''),
    [error, warn] = useState('')
  const seq = useRef(0)
  const items = all[node] ?? []
  const [search, query] = useState('')
  const matches = items.filter((t) => t.title.toLowerCase().includes(search.trim().toLowerCase()))
  const selected = items.find((f) => f.id === id) ?? items[0]
  const owner = d.actor.role === 'owner'
  const locked = busy || editing
  useUnsaved(editing || writing)
  const refresh = async () => {
    const rev = ++seq.current
    const next = await Promise.all(
      nodes.map(async (n) => {
        const result: ConfigCatalog = await api('/api/vouchers/catalog', d.space.id, { node: n })
        return [n, result.sources.flatMap((s) => (s.feed ? [s.feed] : []))] as const
      }),
    )
    if (seq.current === rev) load(Object.fromEntries(next))
  }
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    warn('')
    say('')
    markWrite(action !== refresh)
    spin(true)
    try {
      await action()
    } catch (e) {
      warn(e instanceof Error ? e.message : '请求未完成')
    } finally {
      spin(false)
      markWrite(false)
    }
  }
  useEffect(() => {
    void run(refresh)
    return () => {
      seq.current++
    }
  }, [])
  const list = Object.values(all).flat()
  const exceptions = list.filter((x) => x.fault || !x.enabled || x.stale)
  const fields = initialPolicy(node, {
    documents: defaultDocs(node),
    fields: Object.keys(capabilities[node].fields),
  }).fields
  return (
    <div className="fs-center">
      <div className="fs-title">
        <div>
          <h1>验真数据源</h1>
          <p>
            皓湖电商 · {list.length} 个连接　{exceptions.length} 个需处理
          </p>
        </div>
        <div>
          <button onClick={() => void run(refresh)} disabled={locked}>
            <RefreshCw size={15} />
            刷新连接
          </button>
          <button onClick={monitor} disabled={locked}>
            <Activity size={15} />
            同步运维
          </button>
          {d.integration && (
            <button className="primary" onClick={bindings} disabled={locked}>
              规则绑定
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      </div>
      <div className="fs-layout">
        <aside aria-label="选择验真节点">
          {nodes.map((n) => {
            const current = all[n] ?? []
            const issues = current.some((t) => t.fault || !t.enabled || t.stale)
            return (
              <button
                type="button"
                key={n}
                aria-pressed={node === n}
                disabled={locked}
                onClick={() => {
                  query('')
                  pick(n)
                  choose('')
                  say('')
                  warn('')
                }}
              >
                <span>{n}</span>
                <div>
                  {defaultNames[n]}
                  <small data-alert={issues}>
                    {issues ? '需处理' : current.length ? current.length + ' 个连接' : '未配置'}
                  </small>
                </div>
                <ChevronRight size={15} />
              </button>
            )
          })}
        </aside>
        <div className="vs fs-tools">
          <div className="vs-work">
            <div className="fd-bar">
              <ShieldCheck size={19} />
              <strong>{defaultNames[node]}</strong>
              <span>{owner ? '管理连接' : '只读'}</span>
            </div>
            <p>
              {d.integration
                ? '保存后立即同步。到「规则绑定」选用连接，完成试识别和审核发布后，新案件即可使用。'
                : '独立模式可试查和同步签发记录。接入智脉后，可在「规则绑定」中为案件选用连接。'}
            </p>
            {items.length > 8 && (
              <div className="list-page">
                <input
                  type="search"
                  aria-label="搜索当前节点的连接"
                  placeholder="按连接名称搜索"
                  disabled={locked}
                  value={search}
                  onChange={(e) => query(e.target.value)}
                />
                <span role="status">{matches.length ? matches.length + ' 个匹配' : '没有匹配的连接'}</span>
              </div>
            )}
            {items.length > 0 && (
              <label>
                当前连接
                <select
                  aria-label="当前连接"
                  disabled={locked}
                  value={selected.id}
                  onChange={(e) => {
                    query('')
                    choose(e.target.value)
                    say('')
                    warn('')
                  }}
                >
                  {search && !matches.includes(selected) && (
                    <option value={selected.id}>当前 · {selected.title}</option>
                  )}
                  {matches.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(message || error || busy) && (
              <div className="fs-status" role="status" data-error={!!error}>
                {error || message || '正在读取连接…'}
              </div>
            )}
            <FeedPanel
              key={node + (selected?.id ?? '')}
              node={node}
              space={d.space.id}
              feed={selected}
              columns={fields.map((t) => t.column)}
              edit={owner}
              manage={owner}
              connecting={edit}
              busy={busy}
              run={run}
              refresh={refresh}
              use={choose}
              message={(m) => {
                say(m)
                warn('')
              }}
            />
            {!items.length && !owner && <p>此节点还没有连接。</p>}
          </div>
        </div>
      </div>
    </div>
  )
}

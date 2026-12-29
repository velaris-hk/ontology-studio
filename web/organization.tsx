import { useState, useEffect } from 'react'
import { RefreshCw, Network, History, ArrowRight, Save } from 'lucide-react'
import { type Directory, type Organization, routeProblems } from '../examples/organization.ts'
import { api, type Data } from './data.ts'
import { useUnsaved, confirmDiscard } from './edit-guard.ts'
import { Structure, Users, Assignments } from './organization-editor.tsx'
import { stamp } from './dispatch-data.ts'
import './organization.css'
export type OrgBoard = {
  managed?: string
  live?: Directory
  connected: boolean
  version: number
  config: Organization | null
  directory: {
    snapshot: Directory
    revision: number
    synced_at: string
    minutes: number
    next_at: string | null
    last_error: string | null
  } | null
  history: { actor: string; success: boolean; note: string; created_at: string }[]
  versions: { author: string; version: number; directory_rev: number; reason: string; created_at: string }[]
  stats: { node: string; policies: number }[]
}
const tabs = ['组织与岗位', '用户权限', '场景职责', '同步与版本']
export function OrganizationCenter({
  d,
  changed,
  dispatch,
}: {
  d: Data
  changed: () => void
  dispatch: () => void
}) {
  const [tab, pick] = useState(0),
    [board, set] = useState<OrgBoard>(),
    [draft, edit] = useState<Organization | null>(null),
    [note, reason] = useState('')
  const [error, warn] = useState(''),
    [busy, lock] = useState(false),
    [info, say] = useState('')
  const row = board?.directory,
    source = row?.snapshot,
    cfg = draft ?? board?.config
  const dirty = !!draft || !!note
  useUnsaved(dirty || (busy && !!board))
  const call = (verb: string, data: object = {}) => api('/api/org/' + verb, d.space.id, data)
  const run = async (verb: string, data: object = {}, msg = '') => {
    if (busy || (dirty && verb !== 'publish' && !confirmDiscard())) return
    lock(true)
    warn('')
    say('')
    try {
      if (verb !== 'overview') await call(verb, data)
      const next: OrgBoard = await call('overview')
      set(next)
      edit(null)
      reason('')
      say(msg)
      if (verb === 'publish' || verb === 'sync') changed()
    } catch (e) {
      warn((e as Error).message)
    } finally {
      lock(false)
    }
  }
  useEffect(() => {
    void run('overview')
  }, [])
  const issues =
    source && cfg
      ? cfg.routes.flatMap((r) => routeProblems(source, cfg, r).map((text) => r.node + ' · ' + text))
      : []
  const editor = source && cfg ? { directory: source, cfg, change: edit } : null
  const publish = () =>
    run(
      'publish',
      { config: cfg, previous: board?.version, revision: row?.revision, reason: note },
      '方案已发布。新案件和新工单采用此次分派，权限限制立即生效。',
    )
  if (board?.managed && board.live) {
    const { members, name, tree } = board.live
    const names = new Map(tree.map((unit) => [unit.key, unit.name]))
    return (
      <div className="og">
        <div className="og-between">
          <h1>{name}</h1>
          <a href={board.managed} target="_blank" rel="noreferrer">在 JeecgBoot 管理组织</a>
        </div>
        <p>部门和成员由组织管理端维护。工作区权限在访问策略中分配。</p>
        <div className="og-card">
          <h2>部门</h2>
          <ul>{tree.map((unit) => <li key={unit.key}>
            {unit.parent && names.get(unit.parent) + ' / '}{unit.name}
          </li>)}</ul>
          <h2>成员</h2>
          <ul>{members.map((m) => <li key={m.key}>
            {m.name} {m.departments?.map((key) => names.get(key)).join(' / ')}
          </li>)}</ul>
        </div>
      </div>
    )
  }
  const sync = board?.connected ? '从智脉同步' : '载入示例组织'
  return (
    <div className="og">
      <div className="og-between">
        <div>
          <h1>组织与权限</h1>
          <p>
            {source?.name ?? d.space.title}{' · '}
            {row ? '目录 V' + row.revision + ' · 同步于 ' + stamp(row.synced_at) : '尚未同步'}
          </p>
        </div>
        <div className="og-row">
          {d.pilot && (
            <button onClick={dispatch}>
              通知与工单 <ArrowRight size={15} />
            </button>
          )}
          {board && (
            <button
              className={source ? '' : 'primary'}
              disabled={busy}
              onClick={() => void run('sync', {}, '目录已更新，请核对岗位授权。')}
            >
              <RefreshCw size={15} />
              {sync}
            </button>
          )}
        </div>
      </div>
      {board && !source && (
        <div className="og-card og-empty">
          <Network size={34} />
          <h2>{board.connected ? '读取智脉组织目录' : '独立演练'}</h2>
          <p>
            {board.connected
              ? '导入汇报关系、成员、岗位和权限。同步只读，工作台设置不会写回智脉。'
              : '使用本机示例配置部门、成员和岗位。智脉联调需另行连接宿主。'}
          </p>
        </div>
      )}
      {editor && row && source && board && (
        <>
          <div className="og-summary">
            <span>
              <Network size={18} /> {source.tree.length} 个上游节点
            </span>
            <span>{source.members.length} 位用户</span>
            <span>{source.positions.length} 个岗位</span>
            <span>{cfg?.routes.length} 条场景配置</span>
            <strong>
              {board.version ? '已发布 V' + board.version : '尚未发布'}
              {dirty ? ' · 有修改' : ''}
            </strong>
          </div>
          <div className="og-tabs">
            {tabs.map((title, i) => (
              <button
                key={title}
                aria-pressed={i === tab}
                onClick={() => {
                  pick(i)
                  say('')
                }}
              >
                {title}
              </button>
            ))}
          </div>
          {row.last_error && <p role="alert">{row.last_error}</p>}
          <div inert={busy}>
            {tab === 0 ? (
              <Structure {...editor} />
            ) : tab === 1 ? (
              <Users {...editor} />
            ) : tab === 2 ? (
              <Assignments {...editor} stats={board.stats} />
            ) : (
              <div className="og-cols">
                <div className="og-card">
                  <h2>同步设置</h2>
                  <label>
                    同步频率
                    <select
                      aria-label="同步频率"
                      disabled={!board.connected || busy || dirty}
                      value={row.minutes}
                      onChange={(e) =>
                        void run('schedule', { minutes: Number(e.target.value) }, '已更新同步频率')
                      }
                    >
                      {[0, 15, 60, 360, 1440].map((v) => (
                        <option key={v} value={v}>
                          {v ? '每 ' + v + ' 分钟' : '手动同步'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p>
                    {row.next_at ? '下次同步 ' + stamp(row.next_at) : '当前未开启自动同步。'}{' '}
                    服务运行期间按计划更新目录，办理时仍会核对实时授权。
                  </p>
                  <p>同步不覆盖工作台的部门、岗位别名与场景设置。新增岗位默认停用，核对后再发布。</p>
                </div>
                <div className="og-stack">
                  {[true, false].map((history) => (
                    <div key={String(history)} className="og-card">
                      <h2>
                        <History size={17} />
                        {history ? '同步记录' : '方案版本'}
                      </h2>
                      {history
                        ? board.history.map((x, i) => (
                            <div key={i}>
                              <strong>
                                {x.success ? '同步成功' : '未同步'} · {x.actor}
                              </strong>
                              <p>
                                {stamp(x.created_at)}　{x.note}
                              </p>
                            </div>
                          ))
                        : board.versions.map((v) => (
                            <div key={v.version}>
                              <strong>
                                V{v.version} · {v.author} · 目录 V{v.directory_rev}
                              </strong>
                              <p>
                                {stamp(v.created_at)}　{v.reason}
                              </p>
                            </div>
                          ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
      <div className="og-footer">
        {(error || info || busy || issues.length > 0) && (
          <p role={error || issues.length ? 'alert' : 'status'}>
            {error || (busy ? '正在核对…' : (issues[0] ?? info))}
          </p>
        )}
        {row && (
          <div className="og-row">
            <input
              disabled={busy}
              aria-label="发布说明"
              value={note}
              maxLength={180}
              placeholder="发布说明 · 记录本次岗位或权限变更"
              onChange={(e) => reason(e.target.value)}
            />
            <button disabled={busy} onClick={() => void run('overview')}>
              重新载入
            </button>
            <button
              className="primary"
              disabled={busy || note.trim().length < 3 || !!issues.length}
              onClick={() => void publish()}
            >
              <Save size={15} />
              发布方案
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

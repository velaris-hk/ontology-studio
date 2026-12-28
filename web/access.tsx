import { searchText } from './i18n/locale.ts'
import { useEffect, useState } from 'react'
import {
  Check,
  ChevronRight,
  KeyRound,
  Network,
  Plus,
  ShieldCheck,
  Save,
  Undo2,
  UsersRound,
} from 'lucide-react'
import {
  availableAction,
  actions,
  businessMenus as menus,
  restricted,
  templates,
  type AccessBoard,
  type AccessPolicy,
  type Profile,
} from '../examples/access.ts'
import { capabilities, toolsFor, toolNames } from '../examples/workspace.ts'
import { api, type Data } from './data.ts'
import { stamp } from './dispatch-data.ts'
import { useUnsaved, confirmDiscard } from './edit-guard.ts'
import { AccessAssistant, type Proposal } from './access-assistant.tsx'
import './access.css'

const pages = ['登录与组织', '成员映射', '菜单与操作', '数据范围', '访问记录', '自动配置']
const modes = {
  demo: '独立演练',
  local_implicit: '智脉 · 本机受信会话',
  session: '智脉 · 用户会话',
  cloud_tenant: '智脉 · 租户会话',
}
const flip = <T,>(values: T[], item: T) =>
  values.includes(item) ? values.filter((t) => t !== item) : [...values, item]
type Props = { d: Data; changed: () => void; switchSpace: (id: string) => void }
export function AccessCenter({ d, changed, switchSpace }: Props) {
  const [tab, pick] = useState(5),
    [board, set] = useState<AccessBoard>(),
    [draft, setDraft] = useState<AccessPolicy>(),
    [proposal, setProposal] = useState<Proposal>()
  const edit = (next?: AccessPolicy) => {
    setProposal(undefined)
    setDraft(next)
  }
  const [name, setName] = useState(''),
    [key, setKey] = useState(''),
    [note, reason] = useState(''),
    [message, say] = useState(''),
    [error, warn] = useState(''),
    [busy, lock] = useState(false)
  const [member, select] = useState(d.access.subject),
    [profile, choose] = useState('operator'),
    [query, search] = useState('')
  const cfg = draft ?? board?.policy
  const dirty = !!draft || !!note || !!key || !!name
  useUnsaved(dirty)
  const call = (path: string, x: object = {}) => api('/api/' + path, d.space.id, x)
  const load = async (publish = false) => {
    if (busy || (!publish && dirty && !confirmDiscard())) return
    lock(true)
    warn('')
    say('')
    try {
      if (publish) await call('access/publish', { previous: board?.version, policy: cfg, reason: note })
      const next: AccessBoard = await call('access/overview')
      set(next)
      edit(undefined)
      reason('')
      setName('')
      setKey('')
      if (publish) {
        say('访问策略已发布，后续请求使用新权限。')
        changed()
      }
    } catch (e) {
      warn((e as Error).message)
    } finally {
      lock(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  const create = async () => {
    lock(true)
    warn('')
    try {
      const x = await call('workspaces', { id: key.trim(), title: name.trim() })
      setName('')
      setKey('')
      switchSpace(x.id)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      lock(false)
    }
  }
  if (!board || !cfg)
    return (
      <div className="ac">
        <p role="alert">{error || '正在核对身份授权…'}</p>
        {error && <button onClick={() => void load()}>重新加载</button>}
      </div>
    )
  const { directory } = board,
    user = directory.members.find((m) => m.key === member) ?? directory.members[0]
  const mapping = cfg.mappings.find((x) => x.member === user.key)!
  const selected = cfg.profiles.find((t) => t.key === profile) ?? cfg.profiles[0]
  const cap = templates(directory).find((t) => t.key === selected.key)!
  const patch = (x: Partial<Profile>) => {
    edit({ ...cfg, profiles: cfg.profiles.map((t) => (t === selected ? { ...t, ...x } : t)) })
    say('')
  }
  const scope = (x: Partial<Profile>) => {
    const next = { ...selected, ...x }
    patch({
      ...x,
      menus: restricted(next)
        ? next.menus.filter((k) => ['graph', 'runs', 'dispatch'].includes(k))
        : next.menus,
    })
  }
  const locked = selected.key === 'owner'
  const status = cfg.profiles.find(
    (t) => !t.menus.length || !t.entries.length || (t.scope === 'orders' && !t.orders.length),
  )
  const filtered = directory.members.filter((m) => searchText(m.name).includes(query.toLowerCase()))
  const title = (key: string) => cfg.profiles.find((t) => t.key === key)?.label ?? key
  const preview = (p: Profile) => (
    <div className="ac-preview">
      <strong>{p.label}</strong>
      <ChevronRight size={14} />
      <span>{p.menus.length} 个菜单</span>
      <ChevronRight size={14} />
      <span>{p.actions.filter((a) => availableAction(p, a)).length} 项操作</span>
      <ChevronRight size={14} />
      <span>
        {p.scope === 'all' ? '组织内全部订单' : p.orders.length + ' 笔订单'} ·{' '}
        {p.entries.length === 2 ? '双入口' : p.entries[0] === 'agent' ? 'Agent' : '原生工作流'}
      </span>
    </div>
  )
  return (
    <div className="ac">
      <div className="ac-line">
        <div>
          <h1>身份与数据权限</h1>
          <p>
            {d.space.title}　{modes[board.mode]}　{board.version ? '策略 V' + board.version : '初始策略'}
          </p>
        </div>
        <span className="ac-tag">
          <ShieldCheck size={16} />
          {d.access.label} · {d.access.current.label}
        </span>
      </div>
      <div className="ac-tabs">
        {[5, 0, 1, 2, 3, 4].map((i) => (
          <button key={i} aria-pressed={tab === i} onClick={() => pick(i)}>
            {pages[i]}
          </button>
        ))}
      </div>
      <div inert={busy} key={tab} className="ac-view">
        {tab === 5 && (
          <AccessAssistant
            d={d}
            board={board}
            manual={!!((draft || note || name || key) && !proposal)}
            proposal={proposal}
            prepare={(value) => {
              warn('')
              say('')
              setProposal(value)
              setDraft(value?.diff.length ? value.policy : undefined)
              reason(
                value?.diff.length
                  ? '自动配置 · ' + value.diff.length + ' 项调整，影响 ' + value.affected + ' 名成员'
                  : '',
              )
            }}
          />
        )}
        {tab === 0 && (
          <div className="ac-columns ac-home">
            <div className="ac-stack">
              <section>
                <h2>
                  <KeyRound size={18} />
                  登录方式
                </h2>
                <div className="ac-chain">
                  {[
                    [
                      board.mode === 'demo' ? '示例身份' : '智脉单点登录',
                      board.mode === 'local_implicit' ? '本机隐式身份' : '当前会话',
                    ],
                    [user.key === board.self ? user.name : d.access.label, '核验成员状态'],
                    [d.space.title, '应用组织策略'],
                  ].map(([label, desc], i) => (
                    <div key={i}>
                      <Check size={16} />
                      <b>{label}</b>
                      <small>{desc}</small>
                    </div>
                  ))}
                </div>
                <p>
                  {board.mode === 'demo'
                    ? '独立版仅使用示例账号。连接智脉后由宿主验证身份。'
                    : '使用当前智脉会话和组织成员资格。每次请求都会重新核对，失效后需重新登录。'}
                </p>
                <label>
                  进入方式
                  <select
                    aria-label="进入方式"
                    value={cfg.login ?? 'automatic'}
                    onChange={(e) => edit({ ...cfg, login: e.target.value as AccessPolicy['login'] })}
                  >
                    <option value="automatic">自动使用当前身份</option>
                    <option value="confirm">首次进入时手动确认身份</option>
                  </select>
                </label>
                <label>
                  会话空闲时限
                  <select
                    aria-label="会话空闲时限"
                    value={cfg.minutes}
                    onChange={(e) => edit({ ...cfg, minutes: Number(e.target.value) })}
                  >
                    {[15, 30, 60, 240, 480].map((m) => (
                      <option value={m} key={m}>
                        {m} 分钟
                      </option>
                    ))}
                  </select>
                </label>
              </section>
              <section>
                <h2>
                  <Network size={18} />
                  可访问的组织
                </h2>
                <p>每个组织有独立的工作区、成员映射和权限版本。切换后重新核验。</p>
                {d.workspaces.map((t) => (
                  <button
                    key={t.id}
                    className="ac-item"
                    aria-label={'进入 ' + t.title}
                    disabled={t.id === d.space.id || dirty}
                    onClick={() => switchSpace(t.id)}
                  >
                    <span>
                      {t.title}
                      <small>{t.id}</small>
                    </span>
                    {t.id === d.space.id ? '当前组织' : <ChevronRight size={16} />}
                  </button>
                ))}
              </section>
            </div>
            <div className="ac-stack">
              <section>
                <h2>
                  <UsersRound size={18} />
                  当前授权
                </h2>
                <p>
                  {directory.name} · {directory.members.length} 位目录成员
                </p>
                <strong>{cfg.mappings.filter((x) => x.profiles.length).length} 位已分配身份</strong>
                <button onClick={() => pick(1)}>
                  管理成员映射 <ChevronRight size={16} />
                </button>
              </section>
              <section>
                <h2>
                  <Plus size={17} />
                  新建组织空间
                </h2>
                <p>创建空工作区。默认只有创建人可进入，沿用当前身份来源。新空间不会复制皓湖数据或流程连接。</p>
                <label>
                  组织名称
                  <input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>
                  组织标识
                  <input
                    placeholder="例如 east-team"
                    maxLength={51}
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                  />
                </label>
                <button
                  disabled={!name.trim() || !/^[a-z0-9][a-z0-9_-]{1,50}$/.test(key) || !!draft || !!note}
                  onClick={() => void create()}
                >
                  创建并进入
                </button>
              </section>
            </div>
          </div>
        )}
        {tab === 1 && (
          <div className="ac-columns">
            <section>
              <h2>智脉成员 · {directory.members.length}</h2>
              <input
                aria-label="查找成员"
                placeholder="查找成员"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {filtered.map((m) => (
                <button
                  key={m.key}
                  className="ac-item"
                  aria-pressed={m.key === user.key}
                  onClick={() => select(m.key)}
                >
                  <span>
                    {m.name}
                    <small>
                      {m.status === 'active' ? '在用' : '停用'} · {m.roles.length} 个岗位
                    </small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
              {!filtered.length && <p>没有匹配的成员</p>}
            </section>
            <section>
              <h2>{user.name} · 可用身份</h2>
              <p>
                只允许切换到已勾选的身份。岗位同时受智脉授权和工作台职责约束。取消所有映射后该成员无法进入本组织。
              </p>
              <div className="ac-checks">
                {cfg.profiles.map((p) => {
                  const enabled =
                    user.status === 'active' &&
                    (p.key !== 'owner' ||
                      (['admin', 'owner'].includes(user.level) && user.key !== board.self)) &&
                    (!p.post ||
                      (user.roles.includes(p.post) &&
                        directory.positions.some((t) => t.key === p.post && t.active)))
                  return (
                    <label key={p.key}>
                      <input
                        aria-label={'映射 ' + p.key}
                        type="checkbox"
                        disabled={!enabled}
                        checked={mapping.profiles.includes(p.key)}
                        onChange={() =>
                          edit({
                            ...cfg,
                            mappings: cfg.mappings.map((m) =>
                              m === mapping ? { ...m, profiles: flip(m.profiles, p.key) } : m,
                            ),
                          })
                        }
                      />
                      <span>
                        {p.label}
                        <small>
                          {p.post
                            ? '智脉岗位 · ' + p.post
                            : p.key === 'owner'
                              ? '管理组织与策略'
                              : '工作台身份'}
                        </small>
                      </span>
                    </label>
                  )
                })}
              </div>
              <h3>权限预览</h3>
              {mapping.profiles.map((k) => (
                <div key={k}>{preview(cfg.profiles.find((t) => t.key === k)!)}</div>
              ))}
            </section>
          </div>
        )}
        {(tab === 2 || tab === 3) && (
          <div className="ac-columns">
            <section>
              <h2>身份与岗位</h2>
              {cfg.profiles.map((p) => (
                <button
                  className="ac-item"
                  aria-label={'编辑身份 ' + p.key}
                  key={p.key}
                  aria-pressed={selected.key === p.key}
                  onClick={() => choose(p.key)}
                >
                  <span>
                    {p.label}
                    <small>{cfg.mappings.filter((m) => m.profiles.includes(p.key)).length} 人使用</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </section>
            <div className="ac-stack">
              {preview(selected)}
              {locked && <p>建模管理员保留完整的权限管理入口。为日常使用分配业务经办或岗位身份。</p>}
              {tab === 2 ? (
                <>
                  <section>
                    <h2>可见菜单</h2>
                    <p>取消菜单后，对应的接口也将停用。限定数据的身份只能访问图谱、案件与工单。</p>
                    <div className="ac-checks">
                      {cap.menus.map((m) => (
                        <label key={m}>
                          <input
                            type="checkbox"
                            aria-label={'菜单 ' + m}
                            checked={selected.menus.includes(m)}
                            disabled={
                              locked || (restricted(selected) && !['graph', 'runs', 'dispatch'].includes(m))
                            }
                            onChange={() => patch({ menus: flip(selected.menus, m) })}
                          />
                          {menus[m]}
                        </label>
                      ))}
                    </div>
                  </section>
                  {!!capabilities(selected.key).length && (
                    <section>
                      <h2>业务助手能做什么</h2>
                      <p>
                        只在当前企业生效。关闭「记录与关联」会同时关闭以下工具。查企业知识需要开通查记录与查资料。限定记录范围后只能复用对应案件的经验，不能共享知识、送审或发布关联。
                      </p>
                      <div className="ac-checks">
                        {capabilities(selected.key).map((t) => {
                          const enabled = selected.tools ?? toolsFor({ ...cap, tools: selected.tools })
                          return (
                            <label key={t}>
                              <input
                                type="checkbox"
                                aria-label={'助手权限 ' + toolNames[t]}
                                checked={toolsFor(selected).includes(t)}
                                disabled={!toolsFor({ ...selected, tools: [...enabled, t] }).includes(t)}
                                onChange={() => patch({ tools: flip(enabled, t) })}
                              />
                              {toolNames[t]}
                            </label>
                          )
                        })}
                      </div>
                    </section>
                  )}
                  <section>
                    <h2>允许操作</h2>
                    {cap.actions.length ? (
                      <div className="ac-checks">
                        {cap.actions.map((a) => {
                          const showing = availableAction(selected, a)
                          return (
                            <label key={a}>
                              <input
                                type="checkbox"
                                aria-label={'操作 ' + a}
                                checked={showing && selected.actions.includes(a)}
                                disabled={locked || !showing}
                                onChange={() => patch({ actions: flip(selected.actions, a) })}
                              />
                              {actions[a]}
                            </label>
                          )
                        })}
                      </div>
                    ) : (
                      <p>没有其他可配置的操作。</p>
                    )}
                  </section>
                </>
              ) : (
                <>
                  <section>
                    <h2>业务入口</h2>
                    <div className="ac-checks">
                      {['native', 'agent'].map((e) => (
                        <label key={e}>
                          <input
                            type="checkbox"
                            aria-label={'入口 ' + e}
                            checked={selected.entries.includes(e)}
                            disabled={locked}
                            onChange={() => scope({ entries: flip(selected.entries, e) })}
                          />
                          {e === 'agent' ? 'Agent' : '智脉原生工作流'}
                        </label>
                      ))}
                    </div>
                    <p>至少保留一个入口。限制入口后，工作台也会关闭无法按记录隔离的管理菜单。</p>
                  </section>
                  <section>
                    <h2>可访问订单</h2>
                    <label>
                      数据范围
                      <select
                        aria-label="订单范围"
                        value={selected.scope}
                        disabled={locked || !d.scenarios.length}
                        onChange={(e) => scope({ scope: e.target.value as Profile['scope'], orders: [] })}
                      >
                        <option value="all">当前组织内全部订单</option>
                        <option value="orders">指定订单</option>
                      </select>
                    </label>
                    {selected.scope === 'orders' && (
                      <div className="ac-checks">
                        {d.scenarios.map((t) => (
                          <label key={t.code}>
                            <input
                              type="checkbox"
                              aria-label={'订单 ' + t.code}
                              checked={selected.orders.includes(t.code)}
                              onChange={() => patch({ orders: flip(selected.orders, t.code) })}
                            />
                            <span>
                              {t.code}
                              <small>{t.label}</small>
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                    <p>
                      图谱对象、关系、凭证与关联案件随订单一起过滤。工单涉及范围外的订单时，整张工单不可见。
                    </p>
                  </section>
                </>
              )}
            </div>
          </div>
        )}
        {tab === 4 && (
          <div className="ac-columns">
            <section>
              <h2>策略版本</h2>
              {board.history.map((v) => (
                <div key={v.version}>
                  <strong>
                    V{v.version} · {v.author}
                  </strong>
                  <p>
                    {v.reason}　{stamp(v.created_at)}
                  </p>
                </div>
              ))}
              {!board.history.length && <p>尚未发布自定义策略。</p>}
            </section>
            <section>
              <h2>最近访问记录</h2>
              {board.events.map((v, i) => (
                <div key={i} className="ac-line">
                  <span>
                    {directory.members.find((m) => m.key === v.principal)?.name ?? '历史成员'} ·{' '}
                    {title(v.profile)}
                  </span>
                  <b>{v.event}</b>
                  <small>{stamp(v.at)}</small>
                </div>
              ))}
            </section>
          </div>
        )}
      </div>
      <section className="ac-save">
        {(status || error || message || busy) && (
          <p role={error || status ? 'alert' : 'status'}>
            {error || (status ? status.label + ' · 请补齐菜单、入口与订单范围' : busy ? '正在核验…' : message)}
          </p>
        )}
        <div className="ac-line">
          <input
            placeholder="说明本次配置的用途与影响"
            aria-label="策略说明"
            disabled={busy}
            maxLength={128}
            value={note}
            onChange={(e) => reason(e.target.value)}
          />
          <button disabled={busy} onClick={() => void load()}>
            <Undo2 size={15} />
            重新载入
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              !!status ||
              note.trim().length < 3 ||
              !!name ||
              !!key ||
              (!!proposal && !proposal.diff.length)
            }
            onClick={() => void load(true)}
          >
            <Save size={15} />
            发布访问策略
          </button>
        </div>
      </section>
    </div>
  )
}

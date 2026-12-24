import { useState } from 'react'
import { ArrowRight, Building2, UserRound, Plus, Trash2, FolderTree, ShieldCheck } from 'lucide-react'
import {
  duties,
  eligible,
  orgEntries,
  positionName,
  routeProblems,
  scenes,
  type Directory,
  type Organization,
  type OrgEntry,
  type Post,
  type Duty,
  type Assignment,
} from '../examples/organization.ts'

export type Editor = { directory: Directory; cfg: Organization; change: (cfg: Organization) => void }
function unitOptions(cfg: Organization, exclude = '') {
  return (
    <>
      <option value="">组织根目录</option>
      {cfg.units
        .filter((u) => u.id !== exclude)
        .map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
    </>
  )
}
export function Structure({ directory: d, cfg, change }: Editor) {
  const [unit, pick] = useState(''),
    [name, rename] = useState(''),
    [role, select] = useState('')
  const selected = cfg.units.find((u) => u.id === unit)
  const posts = cfg.posts.filter((p) => !unit || p.unit === unit)
  const post = posts.find((p) => p.key === role) ?? posts[0]
  const source = d.positions.find((p) => p.key === post?.key)
  const edit = (v: Partial<Post>) =>
    change({ ...cfg, posts: cfg.posts.map((t) => (t.key === post.key ? { ...t, ...v } : t)) })
  const unitPatch = (v: { name?: string; parent?: string }) =>
    change({ ...cfg, units: cfg.units.map((u) => (u.id === unit ? { ...u, ...v } : u)) })
  const below = (id: string): boolean => {
    let p = cfg.units.find((t) => t.id === id)
    while (p) {
      if (p.id === unit) return true
      p = cfg.units.find((t) => t.id === p!.parent)
    }
    return false
  }
  const toggle = (key: Duty, on: boolean) => {
    const set = new Set(post.duties)
    if (on) {
      set.add(key)
      if (key === 'escalate' || key === 'transfer') set.add('handle')
    } else {
      set.delete(key)
      if (key === 'handle') {
        set.delete('escalate')
        set.delete('transfer')
      }
    }
    edit({ duties: [...set] })
  }
  const tree = (parent: string, level = 0): React.ReactNode =>
    cfg.units
      .filter((t) => t.parent === parent)
      .map((t) => (
        <div key={t.id}>
          <button
            className="og-unit"
            aria-pressed={t.id === unit}
            style={{ paddingLeft: 12 + Math.min(level, 5) * 14 }}
            onClick={() => pick(t.id)}
          >
            <FolderTree size={15} />
            {t.name}
            <small>{cfg.posts.filter((p) => p.unit === t.id).length}</small>
          </button>
          {tree(t.id, level + 1)}
        </div>
      ))
  const upstream = (parent: string | null): React.ReactNode =>
    d.tree
      .filter((n) => n.parent === parent)
      .map((n) => (
        <li key={n.key}>
          {n.name}
          <small>{['idle', 'active', 'running'].includes(n.status) ? '可用' : n.status}</small>
          {d.tree.some((t) => t.parent === n.key) && <ul>{upstream(n.key)}</ul>}
        </li>
      ))
  return (
    <div className="og-cols">
      <div className="og-stack">
        <div className="og-card">
          <h2>
            <Building2 size={18} />
            工作台部门
          </h2>
          <div>
            <button className="og-unit" aria-pressed={!unit} onClick={() => pick('')}>
              全部岗位<small>{cfg.posts.length}</small>
            </button>
            {tree('')}
          </div>
          <form
            className="og-row"
            onSubmit={(e) => {
              e.preventDefault()
              if (!name.trim()) return
              const id = crypto.randomUUID()
              change({ ...cfg, units: [...cfg.units, { name: name.trim(), id, parent: unit }] })
              pick(id)
              rename('')
            }}
          >
            <input
              aria-label="新部门名称"
              value={name}
              required
              maxLength={48}
              placeholder={unit ? '下级部门名称' : '部门名称'}
              onChange={(e) => rename(e.target.value)}
            />
            <button disabled={!name.trim()} aria-label="添加部门">
              <Plus size={16} />
            </button>
          </form>
          {selected && (
            <>
              <label>
                部门名称
                <input
                  maxLength={48}
                  value={selected.name}
                  onChange={(e) => unitPatch({ name: e.target.value })}
                />
              </label>
              <label>
                上级部门
                <select
                  aria-label="上级部门"
                  value={selected.parent}
                  onChange={(e) => unitPatch({ parent: e.target.value })}
                >
                  <option value="">组织根目录</option>
                  {cfg.units
                    .filter((t) => !below(t.id))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
              <button
                disabled={
                  !!(
                    posts.length ||
                    cfg.people.some((p) => p.unit === unit) ||
                    cfg.units.some((u) => u.parent === unit)
                  )
                }
                onClick={() => {
                  change({ ...cfg, units: cfg.units.filter((t) => t.id !== unit) })
                  pick('')
                }}
              >
                删除空部门
              </button>
            </>
          )}
          <p>仅在工作台分组。先选「全部岗位」，再为岗位指定部门。</p>
        </div>
        <div className="og-card">
          <h2>上游汇报关系</h2>
          <p>
            {d.name} · {d.tree.length} 个节点
          </p>
          <ul className="og-tree">{upstream(null)}</ul>
        </div>
      </div>
      <div className="og-stack">
        <div className="og-card">
          <div className="og-between">
            <h2>{selected?.name ?? '岗位目录'}</h2>
            <p>共 {posts.length} 个岗位</p>
          </div>
          <div className="og-posts">
            {posts.map((p) => {
              const m = d.positions.find((x) => x.key === p.key)!
              return (
                <button
                  key={p.key}
                  className="og-pick"
                  aria-label={'编辑岗位 ' + p.key}
                  aria-pressed={p.key === post?.key}
                  onClick={() => select(p.key)}
                >
                  <strong>{p.title}</strong>
                  <small>
                    {p.key} · {cfg.units.find((u) => u.id === p.unit)?.name ?? '组织根目录'}
                  </small>
                  <span>
                    {!p.enabled
                      ? '本地已停用'
                      : !m.active
                        ? '上游已停用'
                        : [m.board ? '原生工作流' : '', m.agent ? 'Agent' : ''].filter(Boolean).join(' / ') ||
                          '未绑定当前入口'}
                  </span>
                </button>
              )
            })}
          </div>
          {!posts.length && <p>当前部门没有直属岗位。</p>}
        </div>
        {source && post && (
          <div className="og-card" key={post.key}>
            <div className="og-between">
              <h2>
                <ShieldCheck size={18} />
                岗位权限
              </h2>
              <label className="og-check">
                <input
                  type="checkbox"
                  checked={post.enabled}
                  disabled={!source.active}
                  onChange={(e) => edit({ enabled: e.target.checked })}
                />
                启用岗位
              </label>
            </div>
            <p>
              上游岗位 · {source.title}　
              {d.members.filter((m) => m.roles.includes(post.key) && m.status === 'active').length} 位用户获授权
            </p>
            <div className="og-fields">
              <label>
                岗位显示名
                <input value={post.title} maxLength={64} onChange={(e) => edit({ title: e.target.value })} />
              </label>
              <label>
                所属部门
                <select
                  aria-label="所属部门"
                  value={post.unit}
                  onChange={(e) => edit({ unit: e.target.value })}
                >
                  {unitOptions(cfg)}
                </select>
              </label>
            </div>
            <div className="og-checks">
              {(Object.keys(duties) as Duty[]).map((k) => (
                <label className="og-check" key={k}>
                  <input
                    type="checkbox"
                    disabled={!post.enabled || !source.active}
                    checked={post.duties.includes(k)}
                    onChange={(e) => toggle(k, e.target.checked)}
                  />
                  {duties[k]}
                </label>
              ))}
            </div>
            <p>审核由用户完成。转派和承接升级均需工单处理权限。取消权限也会限制在办案件。</p>
          </div>
        )}
      </div>
    </div>
  )
}
export function Users({ directory: d, cfg, change }: Editor) {
  const [search, filter] = useState(''),
    [key, pick] = useState('')
  const items = d.members.filter((m) =>
    [m.name, m.level, ...m.roles.map((k) => positionName(cfg, k))]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )
  const user = items.find((m) => m.key === key) ?? items[0]
  const access = cfg.people.find((x) => x.key === user?.key)
  const patch = (v: Partial<Organization['people'][number]>) =>
    change({ ...cfg, people: cfg.people.map((m) => (m.key === user.key ? { ...m, ...v } : m)) })
  return (
    <div className="og-cols">
      <div className="og-card">
        <h2>成员 · {items.length}</h2>
        <input
          aria-label="查找成员"
          placeholder="搜索姓名或岗位"
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
        {items.map((m) => (
          <button key={m.key} className="og-pick" aria-pressed={m.key === user.key} onClick={() => pick(m.key)}>
            <strong>{m.name}</strong>
            <small>
              {m.status === 'active' ? '正常' : '已暂停'} · {m.roles.length} 个岗位
            </small>
          </button>
        ))}
      </div>
      {user && access ? (
        <div className="og-card">
          <div className="og-between">
            <h2>
              <UserRound size={18} />
              {user.name}
            </h2>
            <small>
              {user.level} · {user.local ? '当前本机用户' : '目录成员'}
            </small>
          </div>
          <label>
            成员部门
            <select aria-label="成员部门" value={access.unit} onChange={(e) => patch({ unit: e.target.value })}>
              {unitOptions(cfg)}
            </select>
          </label>
          <h3>允许使用的岗位</h3>
          <p>仅列出智脉已授予的岗位。取消勾选会在本工作台收回该成员对应岗位的权限。</p>
          {user.roles.map((k) => {
            const enabled =
              !!cfg.posts.find((p) => p.key === k)?.enabled &&
              user.status === 'active' &&
              d.positions.some((p) => p.key === k && p.active)
            return (
              <label className="og-check" key={k}>
                <input
                  type="checkbox"
                  disabled={!enabled}
                  checked={enabled && !access.denied.includes(k)}
                  onChange={(e) =>
                    patch({
                      denied: e.target.checked ? access.denied.filter((v) => v !== k) : [...access.denied, k],
                    })
                  }
                />
                {positionName(cfg, k)} <small>{k}</small>
              </label>
            )
          })}
          {!user.roles.length && <p>没有可用岗位。</p>}
          <h3>智脉成员权限 · {user.permissions.length}</h3>
          <p>原始授权只读，仅用于核对。工作台不会修改智脉的账号和权限。</p>
          <div className="og-perms">
            {user.permissions.map((p, i) => (
              <code key={p + i}>{p}</code>
            ))}
          </div>
        </div>
      ) : (
        <div className="og-card">没有符合条件的成员</div>
      )}
    </div>
  )
}

export function Assignments({
  directory: d,
  cfg,
  change,
  stats,
}: Editor & { stats: { node: string; policies: number }[] }) {
  const [node, pick] = useState('O04'),
    [entry, select] = useState<OrgEntry>('all')
  const scene = scenes.find((f) => f.node === node)!
  const chosen = cfg.routes.find((r) => r.node === node && r.entry === entry)
  const inherited = cfg.routes.find((r) => r.node === node && r.entry === 'all')
  const value: Assignment = chosen ?? {
    node,
    entry,
    reviewer: inherited?.reviewer ?? scene.reviewer,
    handler: inherited?.handler ?? '',
    escalation: inherited?.escalation ?? '',
  }
  const set = (v: Partial<Assignment>) =>
    change({ ...cfg, routes: [...cfg.routes.filter((r) => r !== chosen), { ...value, ...v }] })
  const problems = routeProblems(d, cfg, value)
  const covered = !!stats.find((t) => t.node === node)
  return (
    <div className="og-cols">
      <div className="og-card">
        <h2>业务节点</h2>
        <div>
          {scenes.map((n) => (
            <button
              key={n.node}
              aria-label={'配置 ' + n.node}
              className="og-unit"
              aria-pressed={n.node === node}
              onClick={() => pick(n.node)}
            >
              {n.node}　{n.title}
              <small>{cfg.routes.filter((r) => r.node === n.node).length || '默认'}</small>
            </button>
          ))}
        </div>
        <p>同一节点可以对两个入口统一设置，单独配置时优先使用入口专属方案。</p>
      </div>
      <div className="og-stack">
        <div className="og-card">
          <div className="og-between">
            <h2>
              {node} · {scene.title}
            </h2>
            <small>{chosen ? '已配置' : inherited ? '沿用两个入口' : '沿用原规则与分派策略'}</small>
          </div>
          <div className="og-tabs">
            {(Object.keys(orgEntries) as OrgEntry[]).map((e) => (
              <button key={e} aria-pressed={e === entry} onClick={() => select(e)}>
                {orgEntries[e]}
              </button>
            ))}
          </div>
          <div className="og-flow">
            {(['review', 'handle', 'escalate'] as const).map((duty, i) => {
              const name = ['审核岗位', '处理岗位', '升级岗位'][i]
              const prop = (['reviewer', 'handler', 'escalation'] as const)[i]
              return (
                <label key={prop}>
                  <strong>{name}</strong>
                  <select
                    aria-label={name}
                    value={value[prop]}
                    onChange={(e) => set({ [prop]: e.target.value })}
                  >
                    <option value="">选择岗位</option>
                    {cfg.posts.map((p) => {
                      const allowed =
                        eligible(d, cfg, p.key, duty, entry) &&
                        (duty !== 'review' || scene.reviewers.includes(p.key)) &&
                        (duty !== 'escalate' || value.handler !== p.key)
                      return (
                        <option key={p.key} value={p.key} disabled={!allowed}>
                          {p.title}
                          {allowed ? '' : ' · 不可用'}
                        </option>
                      )
                    })}
                  </select>
                  <small>{['审核补证材料', '接收异常工单', '承接首级超时升级'][i]}</small>
                </label>
              )
            })}
          </div>
          <p>
            审核岗需符合节点的可复核范围。处理和升级岗需在选定入口获授权。升级时限、后续级别和通知渠道由分派策略控制。
          </p>
          {!covered && <p className="og-warn">此节点尚无启用的通知策略。请在「通知与工单」配置渠道与计时。</p>}
          {chosen && problems.length > 0 && <p role="alert">{problems.join('，')}</p>}
          <div className="og-between">
            <button
              disabled={!chosen}
              onClick={() => change({ ...cfg, routes: cfg.routes.filter((x) => x !== chosen) })}
            >
              <Trash2 size={15} />
              恢复默认
            </button>
            {!chosen && (
              <button disabled={problems.length > 0} onClick={() => set({})}>
                使用当前组合
              </button>
            )}
          </div>
        </div>
        <div className="og-card">
          <h2>职责预览 · {cfg.routes.length}</h2>
          {cfg.routes.map((r) => (
            <button
              className="og-preview"
              key={r.node + r.entry}
              onClick={() => {
                pick(r.node)
                select(r.entry)
              }}
            >
              <strong>
                {r.node} · {orgEntries[r.entry]}
              </strong>
              <span>{positionName(cfg, r.reviewer)}　审核</span>
              <ArrowRight size={14} />
              <span>{positionName(cfg, r.handler)}　处理</span>
              <ArrowRight size={14} />
              <span>{positionName(cfg, r.escalation)}　升级</span>
            </button>
          ))}
          {!cfg.routes.length && <p>选择业务节点后调整岗位，发布时保存全部变更。</p>}
        </div>
      </div>
    </div>
  )
}

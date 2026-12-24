import { ConfigurationCenter } from './config-center.tsx'
import { Orbit } from 'lucide-react'
import { AccessCenter } from './access.tsx'
import { KeyRound, LogOut } from 'lucide-react'
import type { Menu as AccessMenu } from '../examples/access.ts'
import { OrganizationCenter } from './organization.tsx'
import { DispatchCenter } from './dispatch.tsx'
import { useEffect, useRef, useState } from 'react'
import { OpsCenter, OpsBadge } from './ops-center.tsx'
import { FeedCenter } from './feed-center.tsx'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  BellRing,
  Activity,
  ShieldCheck as FeedIcon,
  Waypoints,
  Cable,
  ScanText,
  Braces,
  Network,
  Database,
  Box,
  ClipboardCheck,
  History,
  Layers,
  Workflow,
  RefreshCw,
  ChevronsUpDown,
  Plus,
  Menu,
  List,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  Monitor,
  ChevronDown,
  Building2,
  ChevronRight,
  X,
} from 'lucide-react'
import { api, type Data, type Obj, type Write } from './data.ts'
import { Empty } from './ui.tsx'
import { Forms, Editor } from './forms.tsx'
import { Review, History as Events } from './review.tsx'
import { Graph, ObjectList, Inspector } from './graph.tsx'
import { Journey } from './journey.tsx'
import { RunPrompt, Sources } from './entry.tsx'
import { Platform } from './platform.tsx'
import { Start, Footer, Runs } from './runs.tsx'
import './main.css'
import './studio.css'
import './motion.css'
import { Modeling } from './modeling.tsx'
import './modeling.css'
import { RuleStudio } from './rules.tsx'
import './rules.css'
import { Unsaved, confirmDiscard } from './edit-guard.ts'
import { CanvasEditor } from './canvas-editor.tsx'
import './canvas-editor.css'
const firstPage = [
  '#center',
  '#access',
  '#organization',
  '#dispatch',
  '#ops',
  '#feeds',
  '#modeling',
  '#rules',
  '#bindings',
  '#canvas',
  '#runs',
].includes(location.hash)
  ? location.hash.slice(1)
  : 'graph'

const pages = [
  { key: 'center', label: 'AI 配置中心', icon: Orbit },
  { key: 'graph', label: '对象图谱', icon: Network },
  { key: 'model', label: '本体模型', icon: Box },
  { key: 'canvas', label: '图谱编辑', icon: Waypoints },
  { key: 'modeling', label: '自动建模', icon: ScanText },
  { key: 'rules', label: '规则中心', icon: Braces },
  { key: 'review', label: '资料审核', icon: ClipboardCheck },
  { key: 'sources', label: '数据接入', icon: Database },
  { key: 'feeds', label: '验真数据源', icon: FeedIcon },
  { key: 'ops', label: '同步运维', icon: Activity },
  { key: 'access', label: '身份与数据权限', icon: KeyRound },
  { key: 'organization', label: '组织与权限', icon: Building2 },
  { key: 'dispatch', label: '通知与工单', icon: BellRing },
  { key: 'audit', label: '变更记录', icon: History },
  { key: 'platform', label: '平台能力', icon: Layers },
  { key: 'bindings', label: '规则绑定', icon: Cable },
  { key: 'runs', label: '智脉联调', icon: Workflow },
]
function App() {
  const [loginUrl, showLogin] = useState('')
  const [linkedAlert, linkAlert] = useState('')
  const [d, set] = useState<Data>(),
    [requested, setPage] = useState(firstPage),
    [cur, select] = useState(''),
    [code, order] = useState('')
  const [modal, open] = useState(''),
    [error, problem] = useState(''),
    [busy, working] = useState(false),
    [runId, pick] = useState('')
  const [side, toggle] = useState(false),
    [drawer, expand] = useState(false),
    [query, search] = useState('')
  const [clause, setClause] = useState('')
  const [mode, change] = useState('graph')
  const firstCase = useRef(firstPage === 'runs' ? new URLSearchParams(location.search).get('case') : null)
  const unsaved = useRef(false)
  const leave = () => !unsaved.current || confirmDiscard()
  const pending = useRef(false),
    seq = useRef(0),
    runKey = useRef('')
  const space = d?.space.id ?? 'haohu'
  const permitted = (key: string) => !!d?.access.current.menus.includes(key as AccessMenu)
  const page = d && !permitted(requested) ? d.access.current.menus[0] : requested
  const lockSession = () => {
    seq.current++
    set(undefined)
    open('')
    problem('请重新登录工作台')
  }
  useEffect(() => {
    void fetch('/api/health')
      .then((r) => r.json())
      .then((v) => {
        if (/^http:\/\/127\.0\.0\.1:\d+$/.test(v.login)) showLogin(v.login)
      })
      .catch(() => {})
    window.addEventListener('studio-lock', lockSession)
    return () => window.removeEventListener('studio-lock', lockSession)
  }, [])
  const signin = async () => {
    try {
      const { spaces } = await api('/api/access/signin', 'haohu', {})
      await reload(spaces[0].id)
    } catch (e) {
      problem((e as Error).message)
    }
  }
  useEffect(() => {
    const onHash = () => {
      const target = location.hash.slice(1)
      if (!['center', 'access', 'organization', 'dispatch', 'ops', 'feeds'].includes(target) || target === page)
        return
      if (
        !d ||
        !permitted(target) ||
        (['organization', 'access'].includes(target)
          ? d.actor.role !== 'owner'
          : target !== 'center' && space !== 'haohu') ||
        (d.actor.post && target !== 'dispatch') ||
        d.actor.role === 'viewer' ||
        pending.current ||
        !leave()
      ) {
        history.replaceState(null, '', location.pathname + '#' + page)
        return
      }
      setPage(target)
      expand(false)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [page, d, space])
  const reload = async (s = space) => {
    const id = ++seq.current
    try {
      const next: Data = await api('/api/state', s)
      if (seq.current === id) {
        set(next)
        let missing = false
        if (firstCase.current && next.actor.role !== 'viewer') {
          const found = next.runs.find((r) => r.case_id === firstCase.current)
          if (found) {
            order(found.scenario)
            pick(found.id)
          } else missing = true
          firstCase.current = null
        }
        if (next.actor.role !== 'owner') setPage((p) => (p === 'organization' ? 'graph' : p))
        if (next.actor.post) setPage((p) => (p === 'dispatch' ? p : 'runs'))
        if (next.space.id !== 'haohu') setPage((p) => (['dispatch', 'ops', 'feeds'].includes(p) ? 'graph' : p))
        if (next.actor.role === 'viewer')
          setPage((p) =>
            ['dispatch', 'ops', 'feeds', 'modeling', 'rules', 'bindings', 'canvas', 'runs'].includes(p)
              ? 'graph'
              : p,
          )
        sessionStorage.setItem('workspace', s)
        problem(missing ? '未在当前工作区找到指定案件，请核对案号。' : '')
      }
    } catch (e) {
      if (seq.current === id) {
        set(undefined)
        open('')
        problem(e instanceof Error ? e.message : '无法加载数据')
      }
    }
  }
  useEffect(() => {
    if (firstPage === 'bindings') sessionStorage.removeItem('ruleRev:haohu')
    void reload(
      !['graph', 'access', 'center'].includes(firstPage)
        ? 'haohu'
        : sessionStorage.getItem('workspace') || 'haohu',
    )
  }, [])
  useEffect(() => {
    const listener = () => {
      if (
        document.visibilityState === 'visible' &&
        !pending.current &&
        !unsaved.current &&
        !document.querySelector('dialog')
      )
        void reload()
    }
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  }, [space])
  // Recheck open tabs even when there is no active case or operations badge.
  useEffect(() => {
    if (!d) return
    let disposed = false
    const check = async () => {
      if (document.hidden || pending.current) return
      try {
        const status = await api('/api/access/session', space)
        if (disposed || pending.current) return
        if (
          status.subject !== d.access.subject ||
          status.profile !== d.access.current.key ||
          status.version !== d.access.version
        ) {
          set(undefined)
          open('')
          await reload(space)
        }
      } catch {
        if (!disposed) lockSession()
      }
    }
    const timer = setInterval(check, 30000)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [space, d?.access.subject, d?.access.current.key, d?.access.version])
  const activeFlow = d?.runs.some((r) => r.state === 'running')
  useEffect(() => {
    if (!busy && !activeFlow) return
    let disposed = false
    const update = async () => {
      try {
        const next = await api('/api/state', space)
        if (!disposed) set((prev) => (prev?.space.id === space ? { ...prev, runs: next.runs } : prev))
      } catch {
        /* A failed progress read never authorizes another operation. */
      }
    }
    const timer = setInterval(update, 2000)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [busy, activeFlow, space])
  const write: Write = async (path, body, done) => {
    if (pending.current) return false
    pending.current = true
    working(true)
    problem('')
    try {
      const result = await api(path, space, body)
      await reload()
      done?.(result)
      return true
    } catch (e) {
      problem(e instanceof Error ? e.message : '操作失败')
      return false
    } finally {
      pending.current = false
      working(false)
    }
  }
  if (!d)
    return (
      <div className="loading">
        <img width="38" src="/icon.svg" />
        {error || '正在打开本体工作台…'}
        {error && loginUrl && (
          <a href={loginUrl} target="_blank" rel="noreferrer">
            在智脉登录
          </a>
        )}
        {error && (
          <button className="primary" onClick={() => void signin()}>
            <KeyRound size={16} />
            重新登录工作台
          </button>
        )}
      </div>
    )
  const { integration, actor, scenarios } = d,
    owner = d.access.current.key === 'owner',
    visitor = actor.role === 'viewer'
  const sc = scenarios.find((s) => s.code === code) ?? scenarios[0]
  const example = !!sc && mode === 'graph' && !query
  const items = d.objects.filter((o) =>
    example
      ? Object.values(sc.object_ids).includes(o.id)
      : [o.code, o.title, o.kind, o.namespace].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const current =
    items.find((o) => o.id === cur) ?? items.find((o) => o.id === sc?.object_ids.OrderLine) ?? items[0]
  const latest = d.runs.find((r) => r.scenario === sc?.code)
  const count = d.sources.filter((s) => s.state === 'pending').length
  const go = (to: string, source = '') => {
    setClause(source)
    if (location.hash && to !== location.hash.slice(1)) history.replaceState(null, '', location.pathname)
    if (['center', 'ops', 'dispatch', 'organization', 'access'].includes(to))
      history.replaceState(null, '', location.pathname + '#' + to)
    setPage(to)
    expand(false)
    problem('')
    window.scrollTo(0, 0)
  }
  const reset = (id: string) => {
    go('graph')
    change('graph')
    select('')
    order('')
    search('')
    pick('')
    void reload(id)
  }
  const choose = (key: string) => {
    order(key)
    pick('')
    select('')
    change('graph')
    search('')
  }
  const showObject = (id: string) => {
    const root = scenarios.find((s) => Object.values(s.object_ids).includes(id))
    if (root) choose(root.code)
    else {
      search('')
      change(sc ? 'list' : 'graph')
    }
    select(id)
    go('graph')
  }
  const view = (o: Obj) => {
    if (!items.some((item) => item.id === o.id)) {
      showObject(o.id)
      return
    }
    select(o.id)
    if (window.innerWidth < 940)
      setTimeout(() => document.querySelector('.inspector')?.scrollIntoView({ block: 'start' }), 40)
  }
  const ask = (name: string) => {
    if (name === 'run') runKey.current = crypto.randomUUID()
    problem('')
    open(name)
  }
  const close = () => {
    if (!busy) {
      open('')
      problem('')
    }
  }
  const start = () => {
    if (latest && ['running', 'waiting'].includes(latest.state)) {
      pick(latest.id)
      go('runs')
    } else ask('run')
  }
  const needsAction = (r: Data['runs'][number]) => r.state === 'waiting' || (r.state === 'need' && r.resumable)
  const openPage = (key: string, alert = '') => {
    if (
      key !== page &&
      !(['rules', 'bindings'].includes(page) && ['rules', 'bindings'].includes(key)) &&
      !leave()
    )
      return
    linkAlert(alert)
    if (key === 'runs') {
      const task = d.runs.find((r) => needsAction(r) && r.scenario === sc?.code) ?? d.runs.find(needsAction)
      if (task) {
        choose(task.scenario)
        pick(task.id)
      }
    }
    go(key)
  }
  const send = (entry: string, ticket?: string) => {
    void write('/api/runs', { scenario: sc.code, requestKey: runKey.current, entry, ticket }, (result) => {
      sessionStorage.removeItem('ticket.' + sc.code)
      open('')
      pick(result.id)
      go('runs')
    })
  }
  const linked = integration?.online,
    screen = pages.find((p) => p.key === page)!
  const alert = error && (
    <div role="alert" className="notice">
      {error}
      <button className="icon" onClick={() => problem('')}>
        <X size={16} />
      </button>
    </div>
  )
  return (
    <div aria-busy={busy} className={'app' + (side ? ' narrow' : '') + (drawer ? ' drawer' : '')}>
      <header className="top">
        <button className="icon mobile" aria-label="导航菜单" onClick={() => expand(!drawer)}>
          <Menu size={20} />
        </button>
        <div className="brand">
          <img width="32" height="32" alt="" src="/icon.svg" />
          <strong>本体工作台</strong>
        </div>
        <div className="ws">
          <Building2 size={16} />
          <strong>{d.space.title}</strong>
          <ChevronsUpDown size={15} />
          <select
            aria-label="切换工作区"
            value={space}
            onChange={(e) => {
              if (leave()) e.target.value === '+' ? ask('workspace') : reset(e.target.value)
            }}
          >
            {d.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.title}
              </option>
            ))}
            {owner && <option value="+">＋ 新建工作区</option>}
          </select>
        </div>
        <div className="spacer" />
        <span className={'connected' + (linked ? ' online' : '')}>
          {linked ? '智脉已连接' : integration ? '智脉连接待核对' : visitor ? '只读浏览' : '独立模式'}
        </span>
        <button
          disabled={busy}
          className="icon"
          title="刷新数据"
          aria-label="刷新数据"
          onClick={() => {
            if (unsaved.current) problem('请先保存草稿，再刷新数据')
            else void reload()
          }}
        >
          <RefreshCw size={16} />
        </button>
        <div className="identity" title="本地演练身份">
          <span className="avatar">{d.access.current.label[0]}</span>
          <strong>{d.access.current.label}</strong>
          <ChevronDown size={14} />
          <select
            aria-label="切换演练身份"
            value={d.access.current.key}
            onChange={(e) => {
              if (!leave()) return
              const next = d.access.choices.find((p) => p.key === e.target.value)!
              void write('/api/identity', { role: next.role, post: next.post, profile: next.key }, () => {
                if (next.post) go(page === 'dispatch' ? 'dispatch' : 'runs')
                else
                  go(
                    [
                      'center',
                      'dispatch',
                      'ops',
                      'feeds',
                      'modeling',
                      'rules',
                      'bindings',
                      'runs',
                      'canvas',
                    ].includes(page) && next.role !== 'viewer'
                      ? page
                      : 'graph',
                  )
              })
            }}
          >
            {d.access.choices
              .filter((t) => !t.post || d.integration)
              .map((t) => {
                const post = d.integration?.roster.find((r) => r.role === t.post)
                return (
                  <option
                    key={t.key}
                    value={t.key}
                    disabled={!!t.post && (!post?.board || (!post.review && !post.handle))}
                  >
                    {t.label}
                    {post?.alias && post.alias !== post.title ? ' · ' + post.alias : ''}
                  </option>
                )
              })}
          </select>
        </div>
        <button
          className="icon"
          title="退出工作台"
          aria-label="退出工作台"
          onClick={async () => {
            if (!leave() || busy) return
            await api('/api/access/signout', space, {})
            sessionStorage.clear()
            lockSession()
          }}
        >
          <LogOut size={16} />
        </button>
      </header>
      {drawer && <button className="scrim" aria-label="关闭导航" onClick={() => expand(false)} />}
      <nav>
        {pages.map(({ key, label, icon: Icon }, i) => {
          if (!permitted(key)) return null
          if (key === 'organization' && !owner) return null
          if (actor.post && key !== 'runs' && key !== 'dispatch') return null
          if (visitor && !['graph', 'model', 'platform'].includes(key)) return null
          if (['feeds', 'ops', 'dispatch'].includes(key) && space !== 'haohu') return null
          if (key === 'bindings' && !d.integration) return null
          if (key === 'runs' && !sc) return null
          return (
            <div key={key}>
              {i === 0 && <small>本体基座</small>}
              {(key === 'bindings' || (key === 'runs' && !d.integration)) && <small>业务连接</small>}
              <button
                aria-current={page === key ? 'page' : undefined}
                onClick={() => openPage(key)}
                title={label}
              >
                <Icon size={18} />
                <span>{label}</span>
                {key === 'ops' && <OpsBadge key={actor.id} />}
                {key === 'review' && count > 0 && <b>{count}</b>}
                {key === 'runs' && d.runs.some(needsAction) && <b>{d.runs.filter(needsAction).length}</b>}
              </button>
            </div>
          )
        })}
        <div className="spacer" />
        {owner && (
          <button
            title="新建工作区"
            onClick={() => {
              if (!leave()) return
              expand(false)
              ask('workspace')
            }}
          >
            <Plus size={17} />
            <span>新建工作区</span>
          </button>
        )}
        <div className="env">
          <Monitor size={16} />
          <span>本机开发版</span>
          <button title="折叠导航" aria-label="折叠导航" onClick={() => toggle(!side)}>
            {side ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
      </nav>
      <main key={page === 'bindings' ? 'rules' : page} className={page === 'graph' ? 'explore' : ''}>
        {page !== 'center' &&
          page !== 'access' &&
          page !== 'organization' &&
          page !== 'dispatch' &&
          page !== 'feeds' &&
          page !== 'ops' && (
            <div className="heading">
              <div>
                <h1>{page === 'graph' && sc ? '退款与经营贡献' : screen.label}</h1>
                <div className="sub">
                  {page === 'graph' && sc ? (
                    <>
                      <span>对象图谱</span>
                      <ChevronRight size={13} />
                      <span>{items.length} 个对象</span>
                    </>
                  ) : (
                    <span>{d.space.title}</span>
                  )}
                  <i />
                  模型 v{d.space.model_rev}
                  {sc ? (
                    <>
                      <i />
                      合成数据
                    </>
                  ) : (
                    <>
                      <i />
                      独立基座模式
                    </>
                  )}
                </div>
              </div>
              {page === 'model' && owner && (
                <button onClick={() => go('canvas')}>
                  <Waypoints size={15} />
                  打开图谱编辑
                </button>
              )}
              {page === 'graph' && sc && <Start d={d} sc={sc} choose={choose} start={start} />}
              {page === 'graph' && !sc && owner && (
                <button className="primary" onClick={() => ask('object')}>
                  <Plus size={16} />
                  新建对象
                </button>
              )}
            </div>
          )}
        {page === 'graph' && (
          <>
            {example && !visitor && (
              <Journey
                d={d}
                r={latest}
                key={sc.code + latest?.id}
                onStep={(_, id) => {
                  if (id) select(id)
                }}
                onFocus={(k) => {
                  const target = sc.object_ids[k]
                  if (target) select(target)
                }}
              />
            )}
            <div className="workspace">
              <section className="mapPanel">
                <div className="toolbar">
                  <div className="segments">
                    {[
                      ['graph', '图谱'],
                      ['list', '列表'],
                    ].map(([k, v]) => (
                      <button
                        aria-pressed={!query && mode === k}
                        key={k}
                        onClick={() => {
                          change(k)
                          search('')
                        }}
                      >
                        {k === 'graph' ? <Network size={15} /> : <List size={16} />}
                        {v}
                      </button>
                    ))}
                  </div>
                  {owner && (
                    <button
                      title="编辑当前对象的本体类型"
                      className="cv-launch"
                      onClick={() => {
                        if (current) sessionStorage.setItem('canvas-focus:' + space, current.kind)
                        go('canvas')
                      }}
                    >
                      <Waypoints size={15} />
                      编辑本体
                    </button>
                  )}
                  {example && (
                    <div className="legend" aria-hidden="true">
                      <span>
                        <i className="dot-indigo" />
                        交易与规则
                      </span>
                      <span>
                        <i className="dot-amber" />
                        售后与核准
                      </span>
                      <span>
                        <i className="dot-violet" />
                        财务与核算
                      </span>
                    </div>
                  )}
                  <div className="spacer" />
                  <div className="search">
                    <Search size={15} />
                    <input
                      type="search"
                      aria-label="搜索全部对象"
                      placeholder="搜索全部对象"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </div>
                  {owner && sc && (
                    <button className="add" onClick={() => ask('object')} title="新建对象">
                      <Plus size={15} />
                      <span>新建对象</span>
                    </button>
                  )}
                </div>
                {d.objects.length ? (
                  mode === 'graph' && !query ? (
                    <Graph d={d} items={items} example={example} selected={current} select={view} />
                  ) : (
                    <ObjectList d={d} items={items} example={false} selected={current} select={view} />
                  )
                ) : (
                  <Empty>
                    暂时没有业务对象
                    {owner && (
                      <button onClick={() => (d.space.model_rev ? ask('object') : go('model'))}>
                        {d.space.model_rev ? '新建对象' : '定义本体模型'}
                      </button>
                    )}
                  </Empty>
                )}
              </section>
              {current && <Inspector key={current.id} d={d} o={current} select={view} modal={ask} />}
            </div>
            {sc && !visitor && (
              <Footer
                run={latest}
                onOpen={() => {
                  pick(latest?.id ?? '')
                  go('runs')
                }}
              />
            )}
          </>
        )}
        {page === 'center' && (
          <Unsaved value={unsaved}>
            <ConfigurationCenter key={space + d.access.current.key} d={d} changed={() => void reload()} />
          </Unsaved>
        )}
        {page === 'access' && owner && (
          <Unsaved value={unsaved}>
            <AccessCenter key={space} d={d} changed={() => void reload()} switchSpace={reset} />
          </Unsaved>
        )}
        {page === 'organization' && owner && (
          <Unsaved value={unsaved}>
            <OrganizationCenter
              key={space}
              d={d}
              changed={() => void reload()}
              dispatch={() => openPage('dispatch')}
            />
          </Unsaved>
        )}
        {page === 'dispatch' && !visitor && space === 'haohu' && (
          <Unsaved value={unsaved}>
            <DispatchCenter key={actor.id} d={d} operations={(alert) => openPage('ops', alert)} />
          </Unsaved>
        )}
        {page === 'ops' && !visitor && !actor.post && space === 'haohu' && (
          <Unsaved value={unsaved}>
            <OpsCenter
              initialAlert={linkedAlert}
              key={actor.id}
              d={d}
              manage={() => go('feeds')}
              dispatch={() => openPage('dispatch')}
            />
          </Unsaved>
        )}
        {page === 'feeds' && !visitor && !actor.post && space === 'haohu' && (
          <Unsaved value={unsaved}>
            <FeedCenter
              key={actor.role}
              d={d}
              monitor={() => openPage('ops')}
              bindings={() => go('bindings')}
            />
          </Unsaved>
        )}
        {page === 'sources' && !visitor && (
          <Sources d={d} write={write} busy={busy} review={() => go('review')} />
        )}
        {page === 'platform' && (
          <Platform
            d={d}
            write={write}
            busy={busy}
            go={go}
            openWorkspace={() => ask('workspace')}
            switchSpace={reset}
          />
        )}
        {page === 'canvas' && !visitor && (
          <Unsaved value={unsaved}>
            <CanvasEditor
              key={space + '-' + d.space.edit_seq + '-' + actor.role}
              initial={sessionStorage.getItem('canvas-focus:' + space) ?? ''}
              d={d}
              write={write}
              busy={busy}
              rulePage={() => {
                if (leave()) go('rules')
              }}
            />
          </Unsaved>
        )}
        {page === 'model' && (
          <Editor
            key={space + '-' + d.space.edit_seq}
            d={d}
            write={write}
            clause={clause}
            rules={() => go('rules')}
            trace={(id, item) => {
              sessionStorage.setItem('modeling:' + space, id)
              sessionStorage.setItem('trace:' + id, item)
              go('modeling')
            }}
          />
        )}
        {page === 'modeling' && !visitor && (
          <Modeling key={space + '-' + d.actor.role} d={d} refresh={() => reload()} go={() => go('model')} />
        )}
        {['rules', 'bindings'].includes(page) && !visitor && (
          <Unsaved value={unsaved}>
            <RuleStudio
              bindings={page === 'bindings'}
              toggle={() => go(page === 'bindings' ? 'rules' : 'bindings')}
              key={space + actor.role}
              d={d}
              refresh={() => reload()}
              openModel={(source) => {
                if (leave()) go('model', source)
              }}
            />
          </Unsaved>
        )}
        {page === 'review' && !visitor && <Review d={d} write={write} />}
        {page === 'audit' && !visitor && <Events d={d} />}
        {page === 'runs' && !visitor && (
          <Runs
            busy={busy}
            write={write}
            d={d}
            sc={sc}
            choose={choose}
            start={start}
            selected={runId}
            pick={pick}
            jump={showObject}
            rule={(rev, step) => {
              sessionStorage.setItem('ruleRev:' + space, String(rev))
              sessionStorage.setItem('rulefocus:' + space, step)
              go('rules')
            }}
          />
        )}
      </main>
      {modal === 'run' ? (
        <RunPrompt sc={sc} d={d} close={close} submit={send} busy={busy} />
      ) : (
        modal && (
          <Forms
            name={modal}
            o={current}
            navigate={showObject}
            d={d}
            write={write}
            close={close}
            changeSpace={reset}
          />
        )
      )}
      {error &&
        (document.querySelector('dialog') ? createPortal(alert, document.querySelector('dialog')!) : alert)}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

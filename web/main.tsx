import { initializeLanguage, language, searchText, subscribe, t } from './i18n/locale.ts'
import { PostTasks } from './objective-tasks.tsx'
import { JobBell } from './jobs.tsx'
import { workspaceOnly } from '../examples/workspace.ts'
import { BusinessHome } from './workspace.tsx'
import { ConfigurationCenter } from './config-center.tsx'
import { WorkspaceNav, Inbox, accessible, known, label, needsAction, resolvePage } from './navigation.tsx'
import { AccessCenter } from './access.tsx'
import { KeyRound, LogOut } from 'lucide-react'
import { OrganizationCenter } from './organization.tsx'
import { DispatchCenter } from './dispatch.tsx'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { OpsCenter } from './ops-center.tsx'
import { FeedCenter } from './feed-center.tsx'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  Waypoints,
  Network,
  RefreshCw,
  ChevronsUpDown,
  Plus,
  Menu,
  List,
  Search,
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
import './atelier.css'
import './workspace-theme.css'
import './composition.css'
import './automate.css'
import './operations-hub.css'
import './i18n/language.css'
import { StudioLogin } from './studio-login.tsx'
import { LanguageSwitch } from './i18n/language-switch.tsx'

initializeLanguage()
const firstPage = known(location.hash.slice(1)) ? location.hash.slice(1) : 'center'
function App() {
  useSyncExternalStore(subscribe, language)
  const [focusPlan, focus] = useState('')
  const [loginUrl, showLogin] = useState('')
  const [loginMode, setLoginMode] = useState<'pending' | 'direct' | 'other' | 'failed'>('pending')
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
  const space = d?.space.id ?? ''
  const page = d ? resolvePage(d, requested) : requested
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
        if (v.local === false && v.passwordLogin) {
          setLoginMode('direct')
          return
        }
        if (v.local !== true) throw Error()
        if (/^http:\/\/127\.0\.0\.1:\d+$/.test(v.login)) showLogin(v.login)
        setLoginMode('other')
      })
      .catch(() => setLoginMode('failed'))
    window.addEventListener('studio-lock', lockSession)
    return () => window.removeEventListener('studio-lock', lockSession)
  }, [])
  const signin = async () => {
    try {
      const { spaces } = await api('/api/access/signin', '', {})
      await reload(spaces[0].id)
    } catch (e) {
      problem((e as Error).message)
    }
  }
  useEffect(() => {
    const onHash = () => {
      const target = location.hash.slice(1) || 'center'
      if (!d || target === page) return
      if (!known(target) || !accessible(d, target) || pending.current || !leave()) {
        history.replaceState(null, '', location.pathname + location.search + '#' + page)
        return
      }
      focus('')
      setPage(target)
      expand(false)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [page, d, space])
  useEffect(() => {
    if (!drawer) return
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        expand(false)
        document.querySelector<HTMLButtonElement>('.top .mobile')?.focus()
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [drawer])
  const reload = async (s = space) => {
    const id = ++seq.current
    try {
      const next: Data = await api('/api/state', s)
      if (seq.current === id) {
        if (firstPage === 'bindings' && !d) sessionStorage.removeItem('ruleRev:' + next.space.id)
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
        setPage((p) => resolvePage(next, p))
        sessionStorage.setItem('workspace', next.space.id)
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
    // A fresh organization exchange can belong to a different user in the same tab.
    if (new URLSearchParams(location.search).get('org-entry') === '1') {
      sessionStorage.removeItem('workspace')
      history.replaceState(null, '', location.pathname + location.hash)
    }
    void reload(
      ['runs', 'bindings', 'ops', 'dispatch', 'feeds'].includes(firstPage)
        ? ''
        : sessionStorage.getItem('workspace') || '',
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
  if (!d && error && loginMode === 'direct') return <StudioLogin />
  if (!d)
    return (
      <div className="loading">
        <LanguageSwitch />
        <img width="38" src="/icon.svg" />
        {loginMode === 'failed' ? '无法连接工作台' : loginMode === 'other' && error ? error : '正在打开业务工作台…'}
        {loginMode === 'failed' && <button onClick={() => location.reload()}>重试</button>}
        {error && loginUrl && (
          <a href={loginUrl} target="_blank" rel="noreferrer">
            在智脉登录
          </a>
        )}
        {error && loginMode === 'other' && (
          <button className="primary" onClick={() => void signin()}>
            <KeyRound size={16} />
            重新登录工作台
          </button>
        )}
      </div>
    )
  const { integration, actor } = d,
    scenarios = d.pilot ? d.scenarios : [],
    owner = d.access.current.key === 'owner',
    visitor = actor.role === 'viewer'
  const sc = scenarios.find((s) => s.code === code) ?? scenarios[0]
  const example = !!sc && mode === 'graph' && !query
  const termKinds = new Set<string>()
  const needle = query.trim().toLowerCase()
  if (needle)
    for (const [id, label] of Object.entries(d.terms?.labels ?? {})) {
      if (!label.forms.some((s) => s.includes(needle))) continue
      if (id.startsWith('field:') || id.startsWith('type:')) termKinds.add(id.split(':')[1].split('.')[0])
      if (id.startsWith('link:')) {
        const link = d.releases[0]?.definition.links.find((l) => l.key === id.slice(5))
        if (link) {
          termKinds.add(link.from)
          termKinds.add(link.to)
        }
      }
    }
  const items = d.objects.filter((o) =>
    example
      ? Object.values(sc.object_ids).includes(o.id)
      : termKinds.has(o.kind) || searchText(o.code, o.title, o.kind, o.namespace).includes(needle),
  )
  const current =
    items.find((o) => o.id === cur) ?? items.find((o) => o.id === sc?.object_ids.OrderLine) ?? items[0]
  const latest = d.runs.find((r) => r.scenario === sc?.code)
  const go = (to: string, source = '') => {
    setClause(source)
    focus('')
    history.replaceState(null, '', location.pathname + location.search + '#' + to)
    setPage(to)
    expand(false)
    problem('')
    window.scrollTo(0, 0)
  }
  const reset = (id: string) => {
    go('center')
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
  const openPage = (key: string, alert = '') => {
    if (
      (key !== page || (key === 'center' && !!focusPlan)) &&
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
    screen = { label: label(page) }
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
        <button
          className="icon mobile"
          aria-label="导航菜单"
          aria-expanded={drawer}
          onClick={() => expand(!drawer)}
        >
          <Menu size={20} />
        </button>
        <div className="brand">
          <img width="32" height="32" alt="" src="/icon.svg" />
          <strong>Velaris</strong>
        </div>
        <div className="ws">
          <Building2 size={16} />
          <strong translate={d.space.id === 'studio' || d.pilot ? 'yes' : 'no'}>{d.space.title}</strong>
          <ChevronsUpDown size={15} />
          <select
            aria-label="切换工作区"
            value={space}
            onChange={(e) => {
              if (leave()) e.target.value === '+' ? ask('workspace') : reset(e.target.value)
            }}
          >
            {d.workspaces.map((w) => (
              <option key={w.id} value={w.id} translate={w.id === 'studio' || w.id === 'haohu' ? 'yes' : 'no'}>
                {w.title}
              </option>
            ))}
            {owner && <option value="+">＋ 新建工作区</option>}
          </select>
        </div>
        <div className="spacer" />
        <LanguageSwitch />
        {owner && d.access.current.menus.includes('center') && (
          <JobBell
            key={space + d.access.subject}
            space={space}
            open={(job) => {
              if (busy || !leave()) return false
              go('center')
              focus('job:' + job + ':' + Date.now())
              return true
            }}
          />
        )}
        <span className={'connected' + (linked ? ' online' : '')}>
          {linked
            ? '智脉已连接'
            : d.access.mode === 'cloud_tenant' || d.access.mode === 'session'
              ? '智脉云端登录'
              : integration
                ? '智脉连接待核对'
                : visitor
                  ? '只读浏览'
                  : '独立模式'}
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
        <div className="identity" title={d.access.mode === 'demo' ? '本地演练身份' : d.access.label}>
          <span className="avatar">{t(d.access.current.label)[0]}</span>
          <strong>
            {d.access.mode === 'session' && `${d.access.label} · `}
            {d.access.current.label}
          </strong>
          {d.access.choices.length > 1 && <ChevronDown size={14} />}
          <select
            disabled={d.access.choices.length <= 1}
            aria-label={d.access.mode === 'demo' ? '切换演练身份' : d.access.label}
            value={d.access.current.key}
            onChange={(e) => {
              if (!leave()) return
              const next = d.access.choices.find((p) => p.key === e.target.value)!
              void write('/api/identity', { role: next.role, post: next.post, profile: next.key }, () => {
                if (next.post) go(page === 'dispatch' ? 'dispatch' : 'runs')
                else if (['manager', 'operator'].includes(next.key) || (visitor && next.role !== 'viewer'))
                  go('center')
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
      <WorkspaceNav
        key={space + d.access.current.key}
        d={d}
        page={page}
        openPage={openPage}
        narrow={side}
        toggle={() => toggle(!side)}
        busy={busy}
      />
      <main key={page === 'bindings' ? 'rules' : page} className={page === 'graph' ? 'explore' : ''}>
        {page !== 'inbox' &&
          page !== 'unavailable' &&
          page !== 'center' &&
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
                      <span>记录与关联</span>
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
                  打开关系设计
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
                      title="编辑这类记录的字段和关联方式"
                      className="cv-launch"
                      onClick={() => {
                        if (current) sessionStorage.setItem('canvas-focus:' + space, current.kind)
                        go('canvas')
                      }}
                    >
                      <Waypoints size={15} />
                      编辑对象与字段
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
                        {d.space.model_rev ? '新建对象' : '定义对象与字段'}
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
        {d.access.current.post && (page === 'runs' || page === 'dispatch') && (
          <PostTasks d={d} key={[space, d.access.current.key, d.access.version, d.access.subject].join('/')} />
        )}
        {page === 'inbox' && (
          <Inbox
            key={space + d.access.current.key}
            d={d}
            jump={openPage}
            inspect={(id) => {
              go('center')
              focus(id)
            }}
          />
        )}
        {page === 'unavailable' && <p role="alert">当前工作区没有可用的功能，请切换身份或工作区。</p>}
        {page === 'center' && (
          <Unsaved value={unsaved}>
            {workspaceOnly(d.access.current) ? (
              <BusinessHome
                key={JSON.stringify([space, d.access.subject, d.access.current.key, d.access.version])}
                d={d}
                changed={() => void reload()}
              />
            ) : (
              <ConfigurationCenter
                key={JSON.stringify([
                  space,
                  d.access.subject,
                  d.access.current.key,
                  d.access.version,
                  focusPlan,
                ])}
                write={write}
                initialPlan={focusPlan}
                d={d}
                changed={() => void reload()}
              />
            )}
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
        {page === 'dispatch' && !visitor && d.pilot && (
          <Unsaved value={unsaved}>
            <DispatchCenter key={actor.id} d={d} operations={(alert) => openPage('ops', alert)} />
          </Unsaved>
        )}
        {page === 'ops' && !visitor && !actor.post && d.pilot && (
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
        {page === 'feeds' && !visitor && !actor.post && d.pilot && (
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

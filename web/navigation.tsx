import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Orbit,
  Network,
  Search,
  X,
  ChevronRight,
  Database,
  PanelLeftClose,
  PanelLeftOpen,
  Monitor,
  Settings2,
  BriefcaseBusiness,
  type LucideIcon,
} from 'lucide-react'
import { businessMenus, menus, can, restricted, type Menu } from '../examples/access.ts'
import { workspaceOnly } from '../examples/workspace.ts'
import { OpsBadge } from './ops-center.tsx'
import { api, type Data, type Run } from './data.ts'
import { usePage } from './page-list.tsx'
import './navigation.css'

type Destination = Menu | 'inbox'
const groups: { title: string; icon: LucideIcon; pages: Destination[] }[] = [
  { title: '日常工作', icon: BriefcaseBusiness, pages: ['inbox', 'runs', 'review'] },
  { title: '数据与规则', icon: Network, pages: ['graph', 'model', 'canvas', 'modeling', 'rules', 'bindings'] },
  { title: '数据与运维', icon: Database, pages: ['sources', 'feeds', 'ops', 'dispatch'] },
  { title: '组织与平台', icon: Settings2, pages: ['organization', 'access', 'audit', 'platform'] },
]
export const label = (key: string) =>
  key === 'inbox' ? '待办审核' : key === 'runs' ? '业务办理' : businessMenus[key as Menu]
export const known = (key: string) => key === 'inbox' || Object.hasOwn(menus, key)
export const needsAction = (r: Run) => r.state === 'waiting' || (r.state === 'need' && r.resumable)
const reviewCount = (d: Data) =>
  d.sources.filter((s) => s.state === 'pending' && s.submitted_by !== d.actor.id).length
export function accessible(d: Data, key: string): boolean {
  const p = d.access.current
  if (workspaceOnly(p) && key === 'center') return true
  if (key === 'inbox') return !workspaceOnly(p) && ['center', 'review'].some((k) => accessible(d, k))
  if (!p.menus.includes(key as Menu)) return false
  if (p.post && key !== 'runs' && key !== 'dispatch') return false
  if (p.role === 'viewer' && !['graph', 'platform', 'model'].includes(key)) return false
  if (key === 'center')
    return (
      !restricted(p) &&
      (p.key === 'reviewer'
        ? can(p, 'check')
        : p.key === 'owner' &&
          (['model', 'rule', 'feed', 'access', 'publish'] as const).every((k) => can(p, k)))
    )
  if (['access', 'organization'].includes(key) && p.key !== 'owner') return false
  if (['feeds', 'ops', 'dispatch'].includes(key) && !d.pilot) return false
  if (key === 'bindings' && !d.integration) return false
  if (key === 'runs' && (!d.pilot||!d.scenarios.length)) return false
  return true
}

export function resolvePage(d: Data, key: string) {
  if (accessible(d, key)) return key
  return ['center', 'runs', 'graph', ...d.access.current.menus].find((k) => accessible(d, k)) ?? 'unavailable'
}
type Move = (key: string) => void
type NavProps = { d: Data; page: string; openPage: Move; narrow: boolean; toggle: () => void; busy: boolean }
export function WorkspaceNav({ d, page, openPage, narrow, toggle, busy }: NavProps) {
  const browser = useRef<HTMLDialogElement>(null)
  const [term, search] = useState('')

  const allowed = (key: string) => accessible(d, key)
  const sections = groups.map((g) => ({ ...g, pages: g.pages.filter(allowed) })).filter((g) => g.pages.length)
  const active = sections.find((g) => g.pages.some((k) => k === page))?.title
  const initial = active ?? (page === 'center' ? '日常工作' : '')
  const [opened, expand] = useState(initial)
  const [peek, preview] = useState(false)
  useLayoutEffect(() => {
    expand(initial)
    preview(false)
  }, [initial, page])
  const home = allowed('center')
  const catalog = home ? [{ title: '工作台', pages: ['center'] }, ...sections] : sections
  const needle = term.trim().toLowerCase()
  const results = catalog
    .map((g) => ({
      title: g.title,
      pages: g.pages.filter((k) =>
        (
          g.title +
          label(k) +
          (k === 'inbox' ? '' : menus[k as Menu]) +
          (k === 'center' ? 'AI 配置中心' : '') +
          (k === 'runs' ? menus.runs : '') +
          k
        )
          .toLowerCase()
          .includes(needle),
      ),
    }))
    .filter((g) => g.pages.length)
  const [searching, setSearching] = useState(false)
  const show = () => {
    if (busy || !catalog.length) return
    search('')
    setSearching(true)
  }
  useLayoutEffect(() => {
    if (searching) {
      browser.current?.showModal()
      browser.current?.querySelector('input')?.focus()
    }
  }, [searching])
  const choose = (k: string) => {
    browser.current?.close()
    preview(false)
    openPage(k)
  }
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && catalog.length) {
        e.preventDefault()
        show()
      }
      if (e.key === 'Escape') preview(false)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })
  const tasks = d.runs.filter(needsAction).length
  const reviews = allowed('review') ? reviewCount(d) : 0
  return (
    <>
      {peek && <button className="nav-backdrop" aria-label="收起分组" onClick={() => preview(false)} />}
      <nav aria-label="工作台" className={peek ? 'peek' : ''}>
        {home && (
          <button
            className="nav-home"
            title={businessMenus.center}
            aria-label={businessMenus.center}
            aria-current={page === 'center' ? 'page' : undefined}
            onClick={() => choose('center')}
          >
            <Orbit size={18} />
            <span>{businessMenus.center}</span>
          </button>
        )}
        {sections.map(({ icon: Icon, title, pages }) => {
          const visible = opened === title
          const hasTask = pages.includes('runs') && tasks > 0
          const pending = (pages.includes('review') ? reviews : 0) + (hasTask ? tasks : 0)
          return (
            <div key={title} className="nav-group">
              <button
                className="nav-parent"
                aria-label={title}
                title={title}
                aria-expanded={visible}
                aria-controls={'menu-' + pages[0]}
                data-active={active === title}
                onClick={(e) => {
                  const compact = e.currentTarget.querySelector('span')!.getClientRects().length === 0
                  expand(visible && !compact ? '' : title)
                  if (compact) preview(true)
                }}
              >
                <Icon size={18} />
                <span>{title}</span>
                {pages.includes('ops') && <OpsBadge space={d.space.id} key={d.actor.id} />}
                {pending > 0 && !visible && <b>{pending}</b>}
                <ChevronRight size={14} />
              </button>
              <div id={'menu-' + pages[0]} className="nav-children" hidden={!visible}>
                {pages.map((k) => (
                  <button
                    key={k}
                    title={label(k)}
                    aria-label={label(k)}
                    aria-current={page === k ? 'page' : undefined}
                    onClick={() => choose(k)}
                  >
                    <span>{label(k)}</span>
                    {k === 'runs' && hasTask && <b>{tasks}</b>}
                    {k === 'review' && reviews > 0 && <b>{reviews}</b>}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
        <div className="spacer" />
        {catalog.length > 0 && (
          <button
            className="nav-search"
            aria-label="搜索功能"
            title="搜索功能"
            aria-haspopup="dialog"
            onClick={show}
          >
            <Search size={16} />
            <span>搜索功能</span>
            <kbd>{/Mac/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
        )}
        <div className="env">
          <Monitor size={16} />
          <span>本机开发版</span>
          <button
            title={narrow ? '展开导航' : '折叠导航'}
            aria-label={narrow ? '展开导航' : '折叠导航'}
            onClick={() => {
              preview(false)
              toggle()
            }}
          >
            {narrow ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
      </nav>
      {searching && (
        <dialog
          ref={browser}
          onClose={() => setSearching(false)}
          aria-label="搜索功能"
          className="tool-browser"
          onClick={(e) => {
            if (e.target === browser.current) browser.current.close()
          }}
        >
          <div className="tool-inner">
            <div className="tool-title">
              <h2>搜索功能</h2>
              <button aria-label="关闭搜索" className="icon" onClick={() => browser.current?.close()}>
                <X size={18} />
              </button>
            </div>
            <div className="tool-find">
              <Search size={16} />
              <input
                aria-label="搜索功能"
                placeholder="输入功能名，如规则、权限、数据源"
                value={term}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && results.length)
                    choose(results[0].pages[0])
                }}
              />
            </div>
            <div className="tool-results">
              {results.map((g) => (
                <section key={g.title}>
                  <h3>{g.title}</h3>
                  {g.pages.map((k) => (
                    <button
                      key={k}
                      title={label(k)}
                      aria-current={page === k ? 'page' : undefined}
                      onClick={() => choose(k)}
                    >
                      {label(k)}
                      <ChevronRight size={14} />
                    </button>
                  ))}
                </section>
              ))}
              {!results.length && <p role="status">没有匹配的功能</p>}
            </div>
          </div>
        </dialog>
      )}
    </>
  )
}

type Task = { id: string; title: string; stage: string }
export function Inbox({ d, jump, inspect }: { d: Data; jump: Move; inspect: (id: string) => void }) {
  const [list, setList] = useState<Task[]>([])
  const [error, warn] = useState('')
  const [ready, setReady] = useState(false)
  const ai = accessible(d, 'center')
  useEffect(() => {
    if (!ai) return
    let stale = false
    warn('')
    api('/api/center/tasks', d.space.id, {})
      .then((rows) => {
        if (!stale) setList(rows)
      })
      .catch((e) => {
        if (!stale) warn(e.message)
      })
      .finally(() => {
        if (!stale) setReady(true)
      })
    return () => {
      stale = true
    }
  }, [d, ai])
  const tasks = usePage(list, '待办方案', (t) => t.title, 6)
  const pending = reviewCount(d)
  const actions: Record<string, string> = {
    pending: '审核方案',
    approved: '确认发布',
    rejected: '修改方案',
    draft: '确认方案',
    clarifying: '补充需求',
  }
  return (
    <div className="inbox">
      <h1>待办审核</h1>
      {ai && (
        <section>
          <h2>配置方案</h2>
          {tasks.controls}
          {error ? (
            <p role="alert">{error}</p>
          ) : !ready ? (
            <p>正在读取…</p>
          ) : !list.length ? (
            <p>没有需要你处理的方案</p>
          ) : (
            tasks.rows.map((t) => (
              <button key={t.id} onClick={() => inspect(t.id)}>
                <span>{t.title}</span>
                <strong>{actions[t.stage]}</strong>
                <ChevronRight size={15} />
              </button>
            ))
          )}
        </section>
      )}
      {accessible(d, 'review') && (
        <section>
          <h2>业务资料</h2>
          <button onClick={() => jump('review')}>
            <span>资料审核</span>
            <strong>{pending ? pending + ' 份待审核' : '查看记录'}</strong>
            <ChevronRight size={15} />
          </button>
        </section>
      )}
      {accessible(d, 'runs') && d.runs.some(needsAction) && (
        <section>
          <h2>业务办理</h2>
          <button onClick={() => jump('runs')}>
            <span>待确认或补证的案件</span>
            <strong>{d.runs.filter(needsAction).length} 份</strong>
            <ChevronRight size={15} />
          </button>
        </section>
      )}
    </div>
  )
}

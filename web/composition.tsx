import { askForConfirmation, language, searchText, t } from './i18n/locale.ts'
import { LanguageSwitch } from './i18n/language-switch.tsx'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  BadgeCheck,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  Download,
  FileUp,
  GitBranch,
  Layers3,
  LoaderCircle,
  PackagePlus,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Unlink,
  Upload,
  Workflow,
  X,
} from 'lucide-react'
import { Automate, Impact, type Mode } from './automate.tsx'
import { Activity } from 'lucide-react'
import { ReleaseDesk } from './release-desk.tsx'
import { Operations, Developer } from './operations-hub.tsx'
import { Market } from './market.tsx'
import { Workflow as RouteMark, Store, WandSparkles } from 'lucide-react'
import { api } from './data.ts'
import { can, restricted, type Profile } from '../examples/access.ts'
import { asFile } from './material-file.ts'
import { confirmDiscard, useUnsaved } from './edit-guard.ts'
import { Board, iconFor } from './flow-board.tsx'
import {
  ports,
  recipe,
  organize,
  wireError,
  type Block,
  type Diagram,
  type Directory,
  type Edition,
  type Trace,
  type Edge,
} from '../modules/flow.ts'

type Props = {
  profile: Profile
  space: { id: string; title: string }
  owner: boolean
  disabled: boolean
  staged: () => void
}
const states = {
  draft: '草稿',
  pending: '待审核',
  published: '已发布',
  rejected: '已退回',
  archived: '历史版本',
}
const starters = ['pack', 'upload', 'workspace', 'pair'] as const
const identity = (r: Edition) => r.id + '-' + r.version
function download(g: Diagram) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(g, null, 2)], { type: 'application/json' }))
  a.download = 'studio-flow.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function PendingQuestion({ space, go }: { space: string; go: () => void }) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let active = true
    const refresh = async () => {
      if (document.hidden) return
      try {
        const value = await api('/api/flow-tasks', space, { action: 'status' })
        if (active) setCount(value.tasks.filter((t: { state: string }) => t.state === 'question').length)
      } catch {
        if (active) setCount(0)
      }
    }
    void refresh()
    const timer = setInterval(refresh, 15000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [space])
  return count ? (
    <button type="button" onClick={go}>
      <CircleAlert size={15} />
      {count} 项待回答
    </button>
  ) : null
}
export function Composition(props: Props) {
  const [open, show] = useState<Mode | null>(null)
  const p = props.profile
  if (
    restricted(p) ||
    p.post ||
    !p.menus.includes('center') ||
    !p.menus.includes('model') ||
    !p.menus.includes('sources') ||
    !(p.key === 'owner'
      ? can(p, 'source') && can(p, 'model') && can(p, 'publish') && can(p, 'access')
      : p.key === 'reviewer' && can(p, 'check') && can(p, 'review'))
  )
    return null
  return (
    <>
      {props.owner && (
        <button type="button" className="au-launch" disabled={props.disabled} onClick={() => show('auto')}>
          <WandSparkles size={16} />
          智能编排
        </button>
      )}
      <button type="button" disabled={props.disabled} onClick={() => show('board')}>
        <Workflow size={16} />
        能力编排
      </button>
      {!props.owner && (
        <button type="button" disabled={props.disabled} onClick={() => show('market')}>
          <Store size={16} />
          能力市场
        </button>
      )}
      {!open && props.owner && !props.disabled && (
        <PendingQuestion key={props.space.id} space={props.space.id} go={() => show('operations')} />
      )}
      {open &&
        createPortal(
          <Designer key={props.space.id} {...props} initial={open} close={() => show(null)} />,
          document.body,
        )}
    </>
  )
}

function Designer({ space, owner, close, staged, initial }: Props & { close: () => void; initial: Mode }) {
  const [ticket, track] = useState('')
  const [mode, change] = useState<Mode>(initial)
  const [offer, setOffer] = useState('')
  const dialog = useRef<HTMLDialogElement>(null),
    importer = useRef<HTMLInputElement>(null)
  const [directory, set] = useState<Directory>()
  const [graph, edit] = useState<Diagram>(() => recipe('upload'))
  const [version, choose] = useState(''),
    [focus, select] = useState('n1'),
    [source, arm] = useState('')
  const [search, filter] = useState(''),
    [dirty, mark] = useState(false),
    [busy, spin] = useState(false),
    [message, say] = useState('')
  const [note, reason] = useState(''),
    [files, attach] = useState<File[]>([]),
    [question, ask] = useState(''),
    [ai, allow] = useState(false)
  const [library, toggle] = useState(false),
    [openReview, review] = useState(false)
  const [consent, agree] = useState(false)
  const lastRequest = useRef({ key: '', id: '' })
  const caps = directory?.capabilities ?? [],
    editions = directory?.editions ?? []
  const current = editions.find((v) => identity(v) === version)
  const selected = graph.nodes.find((n) => n.id === focus),
    cap = caps.find((c) => c.key === selected?.use)
  const view = dirty ? undefined : current?.latest
  const step = view?.steps.find((s) => s.id === focus)
  const remote = caps.filter((c) => c.remote && graph.nodes.some((n) => n.use === c.key))
  const hasInput = graph.nodes.some((n) => n.use === 'upload')
  const latestVersion = current
    ? Math.max(...editions.filter((v) => v.id === current.id).map((v) => v.version))
    : 0
  const editable =
    owner &&
    current?.state !== 'pending' &&
    (!current ||
      (current.version === latestVersion && (current.state !== 'draft' || current.mine || current.stale)))
  const trial = current?.trial,
    stale = current?.stale
  const unsaved = dirty || !!(question || files.length || note)
  useUnsaved(unsaved)
  const call = (body: object) => api('/api/compositions', space.id, body)
  const label = (id: string) =>
    caps.find((c) => c.key === graph.nodes.find((n) => n.id === id)?.use)?.title ?? id
  const protect = () => !unsaved || confirmDiscard()
  const exit = () => {
    if (!busy && protect()) close()
  }
  function see(g: Diagram, v?: Edition, keep = false) {
    choose(v ? identity(v) : '')
    edit(g)
    mark(false)
    select(
      keep && g.nodes.some((n) => n.id === focus)
        ? focus
        : ((v?.planning ? v.latest?.steps.at(-1)?.id : undefined) ?? g.nodes[0]?.id ?? ''),
    )
    arm('')
    reason('')
    say('')
    review(false)
    toggle(false)
    if (!keep) {
      attach([])
      ask('')
      allow(false)
      agree(false)
      filter('')
    }
  }
  async function refresh(key?: string) {
    const d: Directory = await call({ action: 'status' })
    set(d)
    const v =
      d.editions.find((r) => identity(r) === key) ??
      d.editions.find((r) => r.state === 'pending') ??
      d.editions[0]
    const g = recipe(d.packs.length ? 'pack' : 'upload', d.packs[0]?.id)
    see(v?.graph ?? g, v, !!key)
    return v
  }
  async function wait(task: () => Promise<void>) {
    spin(true)
    say('')
    try {
      await task()
    } catch (e) {
      say(e instanceof Error ? e.message : '请稍后重试')
    } finally {
      spin(false)
    }
  }
  useEffect(() => {
    dialog.current!.showModal()
    void wait(async () => {
      await refresh()
    })
    const modal = dialog.current!
    return () => modal.close()
  }, [])
  function update(g: Diagram) {
    if (!editable || busy) return
    edit(g)
    mark(true)
    say('')
    arm('')
    agree(false)
  }
  function patch(changes: Partial<Block>) {
    update({ ...graph, nodes: graph.nodes.map((n) => (n.id === focus ? { ...n, ...changes } : n)) })
  }
  function connect(e: Edge) {
    const why = wireError(graph, caps, e)
    if (why) {
      say(why)
      return
    }
    update({ ...graph, edges: [...graph.edges, e] })
    select(e.to)
  }
  function add(use: string) {
    if (graph.nodes.length >= 24) {
      say('最多添加 24 个节点')
      return
    }
    const id = 'n' + crypto.randomUUID().slice(0, 8)
    const block: Block = {
      id,
      use,
      x: (selected?.x ?? 0) + 230,
      y: Math.min(6100, (selected?.y ?? 0) + 112),
      ...(use === 'gate' ? { limit: 0 } : {}),
      ...(use === 'pack' ? { pack: directory?.packs[0]?.id, samples: true } : {}),
    }
    const next = { ...graph, nodes: [...graph.nodes, block], edges: [...graph.edges] }
    const target = caps.find((c) => c.key === use)!
    const parent = [selected, ...graph.nodes].find((n) => n && !wireError(next, caps, { from: n.id, to: id }))
    if (parent) {
      if (use === 'gate' || use === 'extract') {
        const children = next.edges.filter((e) => e.from === parent.id)
        next.edges = next.edges.filter((e) => e.from !== parent.id)
        next.edges.push(...children.map((e) => ({ from: id, to: e.to })))
      }
      next.edges.push({ from: parent.id, to: id })
    }
    const sink = graph.nodes.find((n) => n.use === 'summary')
    if (sink && target.output === 'metric' && !next.edges.some((e) => e.from === id))
      next.edges.push({ from: id, to: sink.id })
    update(organize(next))
    select(id)
    toggle(false)
  }
  function remove() {
    update({
      ...graph,
      nodes: graph.nodes.filter((n) => n.id !== focus),
      edges: graph.edges.filter((e) => e.from !== focus && e.to !== focus),
    })
    select(graph.nodes.find((n) => n.id !== focus)?.id ?? '')
  }
  function start(key: string) {
    if (!protect()) return
    const v = editions.find((v) => identity(v) === key)
    if (v) see(v.graph, v)
    else see(recipe(key as (typeof starters)[number], directory?.packs[0]?.id))
  }
  const save = () =>
    wait(async () => {
      const result = await call({
        action: 'save',
        id: current?.id ?? crypto.randomUUID(),
        base: current?.head ?? current?.version ?? 0,
        graph,
      })
      await refresh(identity(result))
      say('草稿已保存，试跑通过后可提交审核')
    })
  function run(action: 'run' | 'stage' | 'simulate') {
    if (!current) return
    if (action === 'stage' && !askForConfirmation('生成初始化预览并转到工作区核对？安装仍须单独审核。')) return
    void wait(async () => {
      if (files.length > 6 || files.reduce((sum, f) => sum + f.size, 0) > 8000000)
        throw Error('最多 6 份资料，合计不超过 8 MB')
      const payload = {
        action,
        id: current.id,
        version: current.version,
        seal: current.seal,
        ...(remote.length ? { remote: consent } : {}),
        ...(hasInput ? { input: { question, files: await Promise.all(files.map(asFile)), ai } } : {}),
      }
      const key = JSON.stringify(payload)
      if (key !== lastRequest.current.key) lastRequest.current = { key, id: crypto.randomUUID() }
      const result: Trace = await call({ ...payload, request: lastRequest.current.id })
      lastRequest.current = { key: '', id: '' }
      if (action === 'stage' && result.state === 'done') {
        close()
        staged()
        return
      }
      await refresh(version)
      if (result.rollout && result.edition !== current.version) {
        track('rollout:' + result.rollout)
        change('operations')
        say('本次分配至 V' + result.edition + '，' + (result.error ?? '运行完成，已记录实际效果'))
        return
      }
      select(result.steps.at(-1)?.id ?? focus)
      say(
        result.error ??
          (result.state === 'running'
            ? '正在运行，请稍后刷新'
            : action === 'simulate'
              ? '试跑完成，核对各分支结果后提交'
              : '运行完成，已保存本次报告'),
      )
    })
  }
  function decide(action: 'submit' | 'review' | 'withdraw', approve = false) {
    if (!current) return
    void wait(async () => {
      await call({
        action,
        id: current.id,
        version: current.version,
        seal: current.seal,
        ...(action !== 'withdraw' ? { trial: trial?.id } : {}),
        ...(action === 'review' ? { approve, reason: note } : {}),
      })
      await refresh(version)
      if (action === 'submit') {
        ask('')
        attach([])
        agree(false)
      }
      say(
        action === 'submit'
          ? '已提交，请由另一位审核人处理'
          : action === 'withdraw'
            ? '已撤回'
            : approve
              ? '编排已发布'
              : '已退回',
      )
    })
  }
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => say(''), 5200)
    return () => clearTimeout(timer)
  }, [message])
  const controls = () => {
    if (!owner)
      return current?.state === 'pending' ? (
        <button
          className="fc-main"
          onClick={() => {
            select(graph.nodes.at(-1)?.id ?? '')
            review(true)
          }}
        >
          <BadgeCheck size={16} />
          审核编排
        </button>
      ) : null
    if (current?.state === 'pending')
      return current.mine || stale ? <button onClick={() => decide('withdraw')}>撤回审核</button> : null
    if (!editable && (!current?.active || stale)) return null
    if (!current || dirty || stale || current.state === 'rejected')
      return (
        <button className="fc-main" onClick={save}>
          <Save size={16} />
          {current ? '保存新版' : '保存编排'}
        </button>
      )
    const ready = (!hasInput || !!question.trim() || !!files.length) && (!remote.length || consent)
    if (current.active)
      return (
        <>
          {current.prepared && current.mine && current.trial ? (
            <button
              onClick={() =>
                void wait(async () => {
                  await call({
                    action: 'prepare',
                    version: current.version,
                    id: current.id,
                    trial: current.trial?.id,
                    seal: current.seal,
                  })
                  close()
                  staged()
                })
              }
            >
              <PackagePlus size={16} />
              使用已审候选
            </button>
          ) : (
            directory?.blank &&
            !graph.nodes.some((n) => n.use === 'workspace') && (
              <button disabled={!ready} onClick={() => run('stage')}>
                <PackagePlus size={16} />
                生成初始化预览
              </button>
            )
          )}
          <button disabled={!ready} className="fc-main" onClick={() => run('run')}>
            <Play size={16} />
            运行编排
          </button>
        </>
      )
    return (
      <>
        <button disabled={!ready} className={trial ? '' : 'fc-main'} onClick={() => run('simulate')}>
          <Play size={15} />
          试跑
        </button>
        {trial && (
          <button className="fc-main" onClick={() => decide('submit')}>
            <BadgeCheck size={16} />
            提交审核
          </button>
        )}
      </>
    )
  }
  const Icon = iconFor(selected?.use ?? '')
  const visible = caps.filter((c) =>
    searchText(c.title, c.key, c.detail, c.category).includes(search.toLowerCase()),
  )
  const defaultTitle = starters.some((k) => recipe(k).title === graph.title) ||
    (!!current?.planning && (
      ['双入口与业务核验', '企业本体巡检', '资料建模与影响评估'].includes(graph.title) ||
      graph.title.endsWith(' · 评估')
    ))
  const starterKey = current ? version : (starters.find((k) => recipe(k).title === graph.title) ?? '')
  return (
    <dialog
      ref={dialog}
      aria-label="能力编排"
      className="fc"
      onCancel={(e) => {
        e.preventDefault()
        exit()
      }}
      aria-busy={busy}
    >
      <fieldset disabled={busy} className="fc-frame">
        <header className="fc-head">
          <div className="fc-brand">
            <span>
              <Workflow size={22} />
            </span>
            <div>
              <strong>本体工作室</strong>
              <small>{space.title}</small>
            </div>
          </div>
          <div className="au-tabs">
            {owner && (
              <button
                aria-pressed={mode === 'auto'}
                onClick={() => {
                  if (!dirty || protect()) {
                    say('')
                    change('auto')
                  }
                }}
              >
                <WandSparkles size={15} />
                智能编排
              </button>
            )}
            <button
              aria-pressed={mode === 'board'}
              onClick={() => {
                change('board')
                say('')
              }}
            >
              <RouteMark size={15} />
              编排画布
            </button>
            <button
              aria-pressed={mode === 'operations'}
              onClick={() => {
                if (!dirty || protect()) {
                  say('')
                  track('')
                  change('operations')
                }
              }}
            >
              <Activity size={15} />
              实施运营
            </button>
            <button
              aria-pressed={mode === 'market' || mode === 'developer'}
              onClick={() => {
                if (!dirty || protect()) {
                  change('market')
                  say('')
                }
              }}
            >
              <Store size={15} />
              能力市场
            </button>
          </div>
          {mode === 'board' && (
            <div className="fc-select">
              <Layers3 size={16} />
              <select aria-label="选择编排" onChange={(e) => start(e.target.value)} value={starterKey}>
                {!starterKey && (
                  <option value="" disabled>
                    自定义编排
                  </option>
                )}
                {!!editions.length && (
                  <optgroup label="本工作区">
                    {editions.map((v) => (
                      <option key={identity(v)} value={identity(v)}>
                        {v.graph.title} · V{v.version} {states[v.state]}
                      </option>
                    ))}
                  </optgroup>
                )}
                {owner && (
                  <optgroup label="从模板新建">
                    {starters
                      .map((k) => recipe(k, directory?.packs[0]?.id))
                      .map((g, i) => (
                        <option
                          key={i}
                          value={starters[i]}
                          disabled={g.nodes.some((n) => !caps.some((c) => c.key === n.use && !c.disabled))}
                        >
                          {g.title}
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>
              <ChevronDown size={14} />
            </div>
          )}
          <div className="fc-actions">
            {mode === 'board' && owner && (
              <>
                <input
                  hidden
                  type="file"
                  ref={importer}
                  accept=".json"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0]
                    e.currentTarget.value = ''
                    if (f && protect())
                      void wait(async () => {
                        if (f.size > 65536) throw Error('编排文件过大')
                        const result = await call({ action: 'validate', graph: JSON.parse(await f.text()) })
                        see(result.graph)
                        mark(true)
                        say('已按当前工作区校验，请核对绑定后保存')
                      })
                  }}
                />
                <button aria-label="导入模板" title="导入模板" onClick={() => importer.current?.click()}>
                  <Upload size={16} />
                </button>
                <button
                  aria-label="导出模板"
                  title="导出模板"
                  onClick={() =>
                    void wait(async () => {
                      await call({ action: 'validate', graph })
                      download(graph)
                    })
                  }
                >
                  <Download size={16} />
                </button>
                {current && (
                  <button
                    aria-label="另存副本"
                    title="另存副本"
                    onClick={() => {
                      see({ ...graph, title: graph.title.slice(0, 43) + ' · 副本' })
                      mark(true)
                    }}
                  >
                    <Copy size={16} />
                  </button>
                )}
              </>
            )}
            {mode === 'board' && (
              <button
                aria-label="刷新编排"
                title="刷新编排"
                onClick={() => {
                  if (protect())
                    void wait(async () => {
                      await refresh()
                    })
                }}
              >
                <RefreshCw size={16} />
              </button>
            )}
            <LanguageSwitch />
            <button aria-label="关闭编排" onClick={exit}>
              <X size={19} />
            </button>
          </div>
        </header>
        {mode === 'operations' && !owner ? (
          <ReleaseDesk space={space.id} owner={false} wait={wait} say={say} />
        ) : mode === 'operations' && owner ? (
          <Operations
            space={space.id}
            initial={ticket}
            wait={wait}
            say={say}
            open={async (key) => {
              const v = await refresh(key)
              if (!v || identity(v) !== key) throw Error('该版本已归档')
              change('board')
            }}
            edit={(graph) => {
              see(graph)
              mark(true)
              change('board')
            }}
            start={() => change('auto')}
          />
        ) : mode === 'developer' ? (
          <Developer
            owner={owner}
            space={space.id}
            wait={wait}
            say={say}
            back={() => {
              say('')
              change('market')
            }}
          />
        ) : mode === 'market' ? (
          <Market
            develop={() => {
              say('')
              change('developer')
            }}
            space={space.id}
            owner={owner}
            initial={offer}
            wait={wait}
            say={say}
            sync={async () => {
              set(await call({ action: 'status' }))
              staged()
            }}
          />
        ) : directory && mode === 'auto' && owner ? (
          <Automate
            space={space.id}
            directory={directory}
            busy={busy}
            question={question}
            ask={ask}
            files={files}
            attach={attach}
            wait={wait}
            change={(next, digest) => {
              if (next === 'operations') track(digest ?? '')
              else setOffer(digest ?? '')
              change(next)
            }}
            done={async (key) => {
              const v = await refresh(key)
              change('board')
              select(v?.latest?.steps.at(-1)?.id ?? 'n1')
              allow(false)
              agree(false)
              say(
                v?.latest?.state === 'done'
                  ? '已生成并试跑，请核对影响后提交审核'
                  : '试跑未通过，请查看失败节点',
              )
            }}
          />
        ) : directory && (owner || current) ? (
          <>
            <div className="fc-bar">
              <button
                className="fc-menu"
                aria-label="能力库"
                aria-expanded={library}
                onClick={() => toggle(!library)}
              >
                <Layers3 size={18} />
              </button>
              <input
                aria-label="编排名称"
                value={defaultTitle ? t(graph.title) : graph.title}
                maxLength={48}
                readOnly={!editable}
                onChange={(e) => update({ ...graph, title: e.target.value })}
              />
              <span className="fc-state">
                {dirty ? '未保存' : current ? 'V' + current.version + ' · ' + states[current.state] : '模板'}
              </span>
              <div className="fc-process">
                {['编排', '试跑', '审核', '发布'].map((item, i) => (
                  <span key={i} data-active={i <= (dirty || !current ? 0 : current.active ? 3 : trial ? 2 : 1)}>
                    {i > 0 && <ArrowRight size={12} />} {item}
                  </span>
                ))}
              </div>
              <div className="fc-primary">{controls()}</div>
            </div>
            <div className="fc-body" data-planned={!!current?.planning && !dirty}>
              <aside className="fc-list" data-open={library}>
                <h3>
                  能力库 <small>{caps.filter((c) => !c.disabled).length} 可用</small>
                  <button className="fc-menu" aria-label="收起能力库" onClick={() => toggle(false)}>
                    <X size={17} />
                  </button>
                </h3>
                <label className="fc-find">
                  <Search size={15} />
                  <input
                    type="search"
                    placeholder="查找能力"
                    aria-label="查找能力"
                    value={search}
                    onChange={(e) => filter(e.target.value)}
                  />
                </label>
                {Array.from(new Set(visible.map((c) => c.category))).map((category) => (
                  <section key={category}>
                    <h4>{category}</h4>
                    {visible
                      .filter((c) => c.category === category)
                      .map((c) => {
                        const item = graph.nodes.find((n) => n.use === c.key),
                          Glyph = iconFor(c.key)
                        const existing = item && c.key !== 'gate'
                        return (
                          <button
                            key={c.key}
                            disabled={!existing && (!editable || !!c.disabled)}
                            title={c.disabled || c.detail}
                            data-used={!!existing}
                            onClick={() => {
                              if (existing) {
                                select(item.id)
                                toggle(false)
                                review(false)
                              } else add(c.key)
                            }}
                          >
                            <Glyph size={16} />
                            <span>
                              {c.title}
                              {c.key.startsWith('addon-') && <small>v{c.version}</small>}
                              {!!c.disabled && <small>{c.disabled}</small>}
                            </span>
                            {existing ? (
                              <Check size={14} />
                            ) : editable && !c.disabled ? (
                              <Plus size={14} />
                            ) : null}
                          </button>
                        )
                      })}
                  </section>
                ))}
                {!visible.length && <p>没有匹配的能力</p>}
              </aside>
              <Board
                key={version || starterKey}
                graph={graph}
                caps={caps}
                focus={focus}
                select={(id) => {
                  select(id)
                  review(false)
                }}
                trace={view}
                update={update}
                editable={editable && !busy}
                source={source}
                arm={arm}
                connect={connect}
              />
              <aside className="fc-side">
                {!dirty && current?.health && (
                  <section className="oh-change">
                    <h3>运行效果</h3>
                    <p>{current.health.signal}</p>
                    <small>
                      近 {current.health.count} 次运行 · {current.health.failed} 次失败 · 平均{' '}
                      {current.health.meanMs} ms
                    </small>
                    {owner && (
                      <p>
                        <button
                          onClick={() => {
                            track('metrics:' + current.id)
                            change('operations')
                          }}
                        >
                          查看优化建议
                        </button>
                      </p>
                    )}
                  </section>
                )}
                {!dirty && current?.optimization && (
                  <section className="oh-change">
                    <h3>优化依据 · V{current.optimization.source}</h3>
                    <p>{current.optimization.reason}</p>
                    <p>
                      {current.optimization.engine} · 最近 {current.optimization.count} 次运行，
                      {current.optimization.failed} 次失败，共 {current.optimization.warnings} 条告警。
                    </p>
                    <p>
                      本次试跑 {current.optimization.trialMs} ms · {current.optimization.trialWarnings} 条告警
                    </p>
                    {current.optimization.count < 5 && <small>样本较少，尚不能判断长期收益。</small>}
                  </section>
                )}
                {current?.state === 'pending' && !owner && openReview && (
                  <section className="fc-review">
                    <h3>审核发布</h3>
                    <p>
                      {current?.optimization
                        ? '通过后将发布新版，并按已审核的参数在后台运行一次。'
                        : '确认节点、资料流向和试跑结果。发布只启用当前编排。'}
                    </p>
                    <textarea
                      aria-label="编排审核意见"
                      value={note}
                      onChange={(e) => reason(e.target.value)}
                      placeholder="填写审核意见"
                      maxLength={120}
                    />
                    <div className="fc-row">
                      <button disabled={!note.trim()} onClick={() => decide('review')}>
                        退回
                      </button>
                      <button
                        className="fc-main"
                        disabled={!note.trim()}
                        onClick={() => decide('review', true)}
                      >
                        通过并发布
                      </button>
                    </div>
                  </section>
                )}
                {!dirty &&
                  current?.planning &&
                  (selected?.use === 'summary' || !!step?.error || openReview) && (
                    <Impact entry={current} value={current.planning} />
                  )}
                {owner && hasInput && (editable || current?.active) && (
                  <section>
                    <h3>运行资料</h3>
                    <textarea
                      aria-label="本次建模需求"
                      value={question}
                      onChange={(e) => ask(e.target.value)}
                      maxLength={1500}
                      placeholder="如，设备包含编号和名称，设备属于车间"
                    />
                    <label className="fc-upload">
                      <FileUp size={17} />
                      {files.length ? files.length + ' 份资料，点击替换' : '选择资料或表格'}
                      <input
                        type="file"
                        aria-label="上传运行资料"
                        multiple
                        accept=".csv,.tsv,.txt,.md,.xlsx,.xls,.doc,.docx,.ppt,.pptx,.pdf"
                        onChange={(e) => attach(Array.from(e.target.files ?? []))}
                      />
                    </label>
                    {files.length > 0 && <button onClick={() => attach([])}>清空资料</button>}
                    {directory.ai && (
                      <label className="fc-check">
                        <input type="checkbox" checked={ai} onChange={(e) => allow(e.target.checked)} />
                        仅向模型发送文字需求
                      </label>
                    )}
                    <p>
                      {current?.prepared
                        ? '已保留本次试跑图谱，用于首次安装审核。'
                        : '资料只用于本次运行，生成初始化预览时会保存图谱。'}
                    </p>
                  </section>
                )}
                {!!remote.length && (
                  <section>
                    <h3>独立服务</h3>
                    <p>{remote.map((c) => c.title + ' · ' + c.key).join('、')}</p>
                    {owner && (
                      <label className="fc-check">
                        <input type="checkbox" checked={consent} onChange={(e) => agree(e.target.checked)} />
                        允许发送节点输入，可能包含表格数据
                      </label>
                    )}
                  </section>
                )}
                {cap && selected ? (
                  <section>
                    <h3>
                      <Icon size={20} />
                      {cap.title}
                    </h3>
                    {step && (
                      <>
                        <div className="fc-data">
                          {step.items.map((item, i) => (
                            <div key={i}>
                              <span>{item.label}</span>
                              <b>{item.value}</b>
                            </div>
                          ))}
                        </div>
                        {step.warnings.map((warning, i) => (
                          <p className="fc-warning" key={i}>
                            {warning}
                          </p>
                        ))}
                      </>
                    )}
                    <p>{cap.detail}</p>
                    <div className="fc-version">
                      {cap.remote ? '独立服务' : cap.category}　/　v{cap.version}
                    </div>
                    {selected.use === 'pack' && (
                      <>
                        <label>
                          方案包
                          <select
                            aria-label="编排方案包"
                            disabled={!editable}
                            value={selected.pack}
                            onChange={(e) => patch({ pack: e.target.value })}
                          >
                            {directory.packs.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.title} · {p.version}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="fc-check">
                          <input
                            type="checkbox"
                            disabled={!editable}
                            checked={selected.samples}
                            onChange={(e) => patch({ samples: e.target.checked })}
                          />
                          包含示例数据
                        </label>
                      </>
                    )}
                    {selected.use === 'gate' && (
                      <label>
                        允许的告警数
                        <input
                          type="number"
                          min={0}
                          max={200}
                          value={selected.limit}
                          disabled={!editable}
                          onChange={(e) => patch({ limit: Number(e.target.value) })}
                        />
                      </label>
                    )}
                    <div className="fc-types">
                      <span>
                        {cap.inputs.map((i) => ports[i]).join(cap.key === 'compare' ? ' + ' : ' / ') || '起点'}
                      </span>
                      <ArrowRight size={14} />
                      <span>{ports[cap.output]}</span>
                    </div>
                    {graph.edges
                      .filter((e) => e.from === focus || e.to === focus)
                      .map((e) => (
                        <div className="fc-edge" key={e.from + ':' + e.to}>
                          {focus === e.to ? '来自' : '连接到'}　{label(e.from === focus ? e.to : e.from)}
                          {editable && (
                            <button
                              aria-label={'断开 ' + label(e.from) + ' 至 ' + label(e.to)}
                              onClick={() => update({ ...graph, edges: graph.edges.filter((v) => e !== v) })}
                            >
                              <Unlink size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                    {editable && (
                      <button className="fc-remove" onClick={remove}>
                        <Trash2 size={14} />
                        移除节点
                      </button>
                    )}
                  </section>
                ) : (
                  <section>
                    <h3>选择节点</h3>
                    <p>从能力库选择要添加的节点。</p>
                  </section>
                )}
                {view && (
                  <section className="fc-result">
                    <h3>
                      {view.mode === 'simulate' ? '试跑结果' : '运行结果'}
                      <small>
                        {view.state === 'done' ? '完成' : view.state === 'failed' ? '失败' : '执行中'}
                      </small>
                    </h3>
                    {view.error && <p role="alert">{view.error}</p>}
                    <h4>执行记录 · {new Date(view.at).toLocaleString(language(), { hour12: false })}</h4>
                    {view.steps.map((s) => (
                      <button key={s.id} aria-pressed={s.id === focus} onClick={() => select(s.id)}>
                        {s.error || s.warnings.length ? <CircleAlert size={14} /> : <Check size={14} />}
                        {label(s.id)}
                        <small>{s.ms} ms</small>
                      </button>
                    ))}
                  </section>
                )}
                {current?.reason && (
                  <section>
                    <h3>审核意见</h3>
                    <p translate="no">{current.reason}</p>
                  </section>
                )}
              </aside>
            </div>
          </>
        ) : (
          <div className="fc-empty">
            <GitBranch size={34} />
            {busy ? '读取工作区…' : '暂无需要审核的编排'}
          </div>
        )}
        {(busy || message || (mode === 'board' && stale)) && (
          <div className="fc-toast" role="status">
            {busy ? (
              <>
                <LoaderCircle size={16} />
                正在处理…
              </>
            ) : (
              message || '权限、版本或绑定已变化，请另存并重新试跑'
            )}
            {!busy && message && (
              <button aria-label="关闭提示" onClick={() => say('')}>
                <X size={14} />
              </button>
            )}
          </div>
        )}
      </fieldset>
    </dialog>
  )
}

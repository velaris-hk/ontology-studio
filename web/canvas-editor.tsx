import { language, t as caption } from './i18n/locale.ts'
import { useEffect, useRef, useState, type FormEvent, type PointerEvent as Pointer } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  GitFork,
  GripVertical,
  Maximize2,
  Minus,
  Move,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { published, type Data, type Write } from './data.ts'
import type { Model, Field } from '../src/shared.ts'
import { Empty, Modal, SymbolBox } from './ui.tsx'

import { useUnsaved } from './edit-guard.ts'
import { route, W, H, type Point } from './edge.ts'
type Type = Model['types'][number]
type Selection = { kind: 'type' | 'field' | 'link'; id: string; field?: string }
type Mode = 'type' | 'field' | 'link' | 'publish'
const grid: Record<string, [number, number]> = {
  Shipment: [0, 0],
  OrderLine: [1, 0],
  Policy: [2, 0],
  Submission: [0, 1],
  Approval: [1, 1],
  ReturnParcel: [2, 1],
  Receipt: [0, 2],
  Reversal: [1, 2],
  Period: [2, 2],
  Baseline: [1, 3],
  Allocation: [2, 3],
}
const titles = { type: '新增对象类型', field: '新增属性', link: '新增关系', publish: '发布本体模型' }
const names = { money: '金额（分）', string: '文本', integer: '整数', boolean: '布尔' }
const namePattern = '[A-Za-z][A-Za-z0-9_]{0,62}'
const hasKey = (items: { key: string }[], key: string) => items.some((t) => t.key === key)
function position(types: Type[], t: Type, i: number) {
  const demo = types.some((t) => t.key === 'OrderLine') && types.some((t) => t.key === 'Approval')
  const newIndex = types.slice(0, i).filter((x) => !Object.hasOwn(grid, x.key)).length
  const [x, y] = demo
    ? Object.hasOwn(grid, t.key)
      ? grid[t.key]
      : [newIndex % 3, 4 + Math.floor(newIndex / 3)]
    : [i % 3, Math.floor(i / 3)]
  return { x: 32 + x * (W + 78), y: 28 + y * (H + 56) }
}
function TypeOptions({ types }: { types: Type[] }) {
  return types.map((t) => (
    <option key={t.key} value={t.key}>
      {t.label}
    </option>
  ))
}
const fieldOptions = Object.entries(names).map(([k, v]) => (
  <option key={k} value={k}>
    {v}
  </option>
))

export function CanvasEditor({
  d,
  write,
  busy,
  initial,
  rulePage,
}: {
  d: Data
  write: Write
  busy: boolean
  initial: string
  rulePage: () => void
}) {
  const owner = d.actor.role === 'owner'
  const base = published(d)
  const [draft, set] = useState<Model>(d.space.draft)
  const [selection, pick] = useState<Selection>({ kind: 'type', id: initial || 'Approval' })
  const [dialog, modal] = useState<Mode>()
  const [edge, connect] = useState('')
  const [target, to] = useState('')
  const [warning, warn] = useState('')
  const [saved, inform] = useState('')
  const [rename, beginEdit] = useState('')
  const [undos, back] = useState<Model[]>([]),
    [redos, ahead] = useState<Model[]>([])
  const grouping = useRef('')
  const groupEnd = () => {
    grouping.current = ''
  }
  const key = 'canvas:' + d.space.id
  const [layout, place] = useState<Record<string, Point>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}')
    } catch {
      return {}
    }
  })
  const viewport = useRef<HTMLDivElement>(null)
  const [room, measure] = useState({ x: 800, y: 690 })
  const [zoom, scale] = useState<number | null>(null)
  const drag = useRef<{ start: Point; key: string; from: Point; didMove: boolean } | undefined>(undefined)
  const skip = useRef(false)
  const [moving, move] = useState('')
  const [wire, draw] = useState<Point>()
  const [pendingLink, linkStart] = useState('')
  const selectedLink = selection.kind === 'link' ? draft.links.find((l) => l.key === selection.id) : undefined
  const type = draft.types.find((t) => t.key === (selectedLink?.from ?? selection.id)) ?? draft.types[0]
  const attribute = selection.kind === 'field' ? type?.fields.find((f) => f.key === selection.field) : undefined
  const publishedType = base.types.find((t) => t.key === type?.key)
  const existing = attribute
    ? publishedType?.fields.some((f) => f.key === attribute.key)
    : selectedLink
      ? hasKey(base.links, selectedLink.key)
      : !!publishedType
  const title = (id: string) => draft.types.find((t) => t.key === id)?.label ?? id
  const dirty = JSON.stringify(draft) !== JSON.stringify(d.space.draft)
  useUnsaved(dirty)
  const changed = JSON.stringify(draft) !== JSON.stringify(base)
  const points = new Map(
    draft.types.map((t, i) => [
      t.key,
      Object.hasOwn(layout, t.key) ? layout[t.key] : position(draft.types, t, i),
    ]),
  )
  const width = Math.max(355, ...Array.from(points.values(), (p) => p.x + W + 36))
  const height = Math.max(236, ...Array.from(points.values(), (p) => p.y + H + 32))
  const fit = Math.max(0.48, Math.min(1.1, room.x / width, room.y / height))
  const z = zoom ?? (room.x < 550 ? Math.max(0.82, fit) : Math.max(0.7, fit))
  const [anchor, anchorAt] = useState<Point>()
  const zoomTo = (n: number | null) => {
    anchorAt(undefined)
    scale(n === null ? null : Math.max(0.42, Math.min(1.7, n)))
  }
  useEffect(() => {
    const node = viewport.current!
    const watch = new ResizeObserver(([entry]) =>
      measure({ x: entry.contentRect.width, y: entry.contentRect.height }),
    )
    watch.observe(node)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    if (!moving)
      try {
        localStorage.setItem(key, JSON.stringify(layout))
      } catch {
        /* The canvas still works with no local storage. */
      }
  }, [layout, moving])
  const select = (item: Selection) => {
    groupEnd()
    pick(item)
    warn('')
    beginEdit('')
    connect('')
    draw(undefined)
    if (item.kind !== 'link') sessionStorage.setItem('canvas-focus:' + d.space.id, item.id)
  }
  const focus = (id: string) => {
    const p = points.get(id)
    select({ kind: 'type', id })
    if (p)
      viewport.current?.scrollTo({ left: (p.x + W / 2) * z - room.x / 2, top: (p.y + H / 2) * z - room.y / 2 })
  }
  const change = (fn: (next: Model) => void, group = '') => {
    if (!owner || busy) return
    const next = structuredClone(draft)
    fn(next)
    if (!group || group !== grouping.current) back([...undos.slice(-44), draft])
    grouping.current = group
    ahead([])
    set(next)
    warn('')
    inform('')
  }
  const undo = (forward = false) => {
    const stack = forward ? redos : undos,
      other = forward ? undos : redos
    if (!stack.length) return
    ;(forward ? back : ahead)([...other, draft])
    ;(forward ? ahead : back)(stack.slice(0, -1))
    set(stack.at(-1)!)
    groupEnd()
    warn('')
    inform('')
    connect('')
  }
  const open = (mode: Mode, end = '') => {
    warn('')
    groupEnd()
    beginEdit('')
    to(end)
    modal(mode)
  }
  const startLink = (id: string) => {
    select({ kind: 'type', id })
    connect(id)
  }
  const finishLink = (id: string) => {
    if (edge && edge !== id) {
      open('link', id)
      return
    }
    select({ kind: 'type', id })
  }
  useEffect(() => {
    const p = points.get(type?.key)
    if (p && room.x < width * z)
      viewport.current?.scrollTo({ left: (p.x + W / 2) * z - room.x / 2, top: (p.y + H / 2) * z - room.y / 2 })
  }, [room.x])
  const grab = (e: Pointer<HTMLElement>, id: string) => {
    if (e.button !== 0 || edge) return
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    drag.current = {
      start: { x: e.clientX, y: e.clientY },
      key: id,
      from: id ? points.get(id)! : { x: viewport.current!.scrollLeft, y: viewport.current!.scrollTop },
      didMove: false,
    }
    skip.current = false
  }
  const pointer = (e: Pointer) => {
    if (pendingLink) {
      const rect = viewport.current!.querySelector('.cv-plane')!.getBoundingClientRect()
      draw({ x: (e.clientX - rect.left) / z, y: (e.clientY - rect.top) / z })
    }
    const item = drag.current
    if (!item) return
    const dx = e.clientX - item.start.x,
      dy = e.clientY - item.start.y
    if (!item.didMove && Math.abs(dx) + Math.abs(dy) < 4) return
    item.didMove = true
    if (!item.key) {
      viewport.current!.scrollTo(item.from.x - dx, item.from.y - dy)
      return
    }
    if (!moving) {
      // Keep the origin in place while dragging an outer node changes the bounding box.
      if (!anchor)
        anchorAt({ x: Math.max(0, (room.x - width * z) / 2), y: Math.max(0, (room.y - height * z) / 2) })
      scale(z)
    }
    move(item.key)
    const snap = (v: number) => Math.max(20, Math.min(9000, Math.round(v / 4) * 4))
    place((current) => ({
      ...current,
      [item.key]: { x: snap(item.from.x + dx / z), y: snap(item.from.y + dy / z) },
    }))
  }
  const release = (e: Pointer) => {
    if (pendingLink) {
      const id = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-cv-id]')
        ?.dataset.cvId
      if (id && id !== pendingLink) {
        open('link', id)
        skip.current = true
      }
      draw(undefined)
      linkStart('')
    } else if (drag.current?.key && drag.current.didMove) {
      select({ kind: 'type', id: drag.current.key })
      skip.current = true
    }
    drag.current = undefined
    move('')
    if (skip.current)
      setTimeout(() => {
        skip.current = false
      }, 0)
  }
  const invalid = () => {
    const all = [...draft.links, ...draft.types, ...draft.types.flatMap((t) => t.fields)]
    if (all.some((t) => !t.label.trim())) return '请填写完整的名称'
    if (draft.types.some((t) => !t.fields.length)) return '每个对象至少需要一个属性'
    if (draft.types.length > 96 || draft.links.length > 150 || draft.types.some((t) => t.fields.length > 48))
      return '已超过模型容量，请拆分本体'
    return ''
  }
  const save = async (publish = false, note?: string) => {
    const msg = invalid()
    if (msg) {
      warn(msg)
      return
    }
    const ok = await write(publish ? '/api/model/publish' : '/api/model/draft', {
      definition: draft,
      seq: d.space.edit_seq,
      note,
    })
    if (ok) {
      modal(undefined)
      inform(publish ? '模型已发布' : '草稿已保存')
    } else if (publish) modal(undefined)
  }
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const x = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    if (dialog === 'publish') {
      void save(true, x.note)
      return
    }
    const bad = (k: string) =>
      ['constructor', 'prototype', '__proto__', 'toString', 'valueOf', 'hasOwnProperty'].includes(k)
    const bucket = dialog === 'type' ? draft.types : dialog === 'link' ? draft.links : type.fields
    if (!x.label.trim() || bad(x.key) || hasKey(bucket, x.key)) {
      warn('名称不能为空，标识必须唯一且不能为保留字')
      return
    }
    if (dialog === 'type') {
      if (!x.fieldLabel.trim() || bad(x.field)) {
        warn('请检查首个属性的标识和名称')
        return
      }
      const t: Type = {
        key: x.key,
        label: x.label.trim(),
        fields: [{ key: x.field, label: x.fieldLabel.trim(), type: x.type as Field['type'], required: false }],
      }
      change((m) => m.types.push(t))
      select({ kind: 'type', id: t.key })
      requestAnimationFrame(() =>
        viewport.current
          ?.querySelector<HTMLElement>('[data-cv-id="' + t.key + '"]')
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      )
    } else if (dialog === 'field') {
      change((m) =>
        m.types
          .find((t) => t.key === type.key)!
          .fields.push({
            key: x.key,
            label: x.label.trim(),
            type: x.type as Field['type'],
            required: !publishedType && !!x.required,
          }),
      )
      select({ kind: 'field', id: type.key, field: x.key })
    } else {
      if (draft.links.some((l) => l.from === x.from && l.to === x.to && l.label === x.label.trim())) {
        warn('同名关系已存在')
        return
      }
      change((m) => m.links.push({ key: x.key, label: x.label.trim(), from: x.from, to: x.to }))
      select({ kind: 'link', id: x.key })
    }
    modal(undefined)
  }
  const getType = (m: Model) => m.types.find((t) => t.key === type.key)!
  const getLink = (m: Model) => m.links.find((l) => l.key === selectedLink!.key)!
  const editField = (values: Partial<Field>, group = '') =>
    change(
      (m) =>
        Object.assign(
          getType(m).fields.find((f) => f.key === attribute!.key)!,
          values,
        ),
      group,
    )
  const remove = () => {
    if (existing) return
    if (selectedLink)
      change((m) => {
        m.links = m.links.filter((l) => l.key !== selectedLink.key)
      })
    else if (attribute)
      change((m) => {
        getType(m).fields = type.fields.filter((f) => f.key !== attribute.key)
      })
    else {
      if (draft.links.some((l) => l.from === type.key || l.to === type.key)) {
        warn('请先移除此对象关联的草稿关系')
        return
      }
      change((m) => {
        m.types = m.types.filter((t) => t.key !== type.key)
      })
    }
    select({ kind: 'type', id: type.key })
  }
  const activeId = selectedLink?.key ?? attribute?.key ?? type?.key
  const activeLabel = selectedLink?.label ?? attribute?.label ?? type?.label
  const publishedLabel = selectedLink
    ? base.links.find((l) => l.key === selectedLink.key)?.label
    : attribute
      ? publishedType?.fields.find((f) => f.key === attribute.key)?.label
      : publishedType?.label
  const currentTitle = selectedLink ? '关系' : attribute ? '属性' : '对象类型'
  const renameType = (t: Type, label: string) =>
    change((m) => {
      m.types.find((x) => x.key === t.key)!.label = label
    }, 'name:' + t.key)
  const linked = draft.links.filter((l) => l.from === type?.key || l.to === type?.key)
  const origin = points.get(edge)
  return (
    <section className="cv">
      <div className="cv-tools">
        <div className="cv-bar">
          <select aria-label="定位对象类型" value={type?.key ?? ''} onChange={(e) => focus(e.target.value)}>
            {!type && <option value="">尚无对象</option>}
            <TypeOptions types={draft.types} />
          </select>
          {owner && (
            <>
              <button onClick={() => open('type')}>
                <Plus size={15} />
                新增对象
              </button>
              <button disabled={!type} onClick={() => open('field')}>
                <Plus size={15} />
                属性
              </button>
              <button
                aria-pressed={!!edge}
                disabled={!type}
                onClick={() => (edge ? connect('') : startLink(type.key))}
              >
                <GitFork size={15} />
                {edge ? '取消连线' : '连接对象'}
              </button>
            </>
          )}
        </div>
        {owner && (
          <div className="cv-bar">
            <button disabled={!undos.length || busy} aria-label="撤销" title="撤销" onClick={() => undo()}>
              <Undo2 size={16} />
            </button>
            <button disabled={!redos.length || busy} aria-label="重做" title="重做" onClick={() => undo(true)}>
              <Redo2 size={16} />
            </button>
            <button disabled={!dirty || busy} onClick={() => save()}>
              <Save size={15} />
              保存草稿
            </button>
            <button
              className="primary"
              disabled={!changed || busy || !draft.types.length}
              onClick={() => open('publish')}
            >
              发布模型
              <ArrowRight size={15} />
            </button>
          </div>
        )}
      </div>
      {!!warning && !dialog && (
        <p className="cv-danger" role="alert">
          {warning}
        </p>
      )}
      <div className="cv-body">
        <div className="cv-map">
          <div className="cv-bar cv-state">
            <strong>{draft.types.length} 个对象</strong>
            <span>{draft.types.reduce((n, t) => n + t.fields.length, 0)} 个属性</span>
            <span>{draft.links.length} 条关系</span>
            <small>{dirty ? '未保存' : changed ? '已保存草稿' : saved || '已发布 v' + d.space.model_rev}</small>
          </div>
          {edge && (
            <div className="cv-wire-tip" role="status">
              从「{title(edge)}」连接，点击目标对象{' '}
              <button aria-label="取消连线" onClick={() => connect('')}>
                <X size={14} />
              </button>
            </div>
          )}
          <div
            className="cv-view"
            ref={viewport}
            onPointerMove={pointer}
            onPointerUp={release}
            onPointerCancel={() => {
              drag.current = undefined
              move('')
              linkStart('')
              draw(undefined)
            }}
          >
            {!draft.types.length ? (
              <Empty>从新增对象开始，定义第一个属性。</Empty>
            ) : (
              <div
                className="cv-frame"
                style={{ width: width * z, height: height * z, marginLeft: anchor?.x, marginTop: anchor?.y }}
              >
                <div
                  className="cv-plane"
                  style={{ width, height, transform: 'scale(' + z + ')' }}
                  onPointerDown={(e) => {
                    if (e.target === e.currentTarget) grab(e, '')
                  }}
                >
                  <svg className="cv-wires" width={width} height={height} aria-hidden="true">
                    <defs>
                      {['base', 'active'].map((k, i) => (
                        <marker
                          key={k}
                          id={'cv-' + k}
                          viewBox="0 0 10 10"
                          refX="8"
                          refY="5"
                          markerWidth="6"
                          markerHeight="6"
                          orient="auto-start-reverse"
                        >
                          <path fill={i ? 'var(--accent)' : '#95a5bc'} d="M0 0L10 5L0 10z" />
                        </marker>
                      ))}
                    </defs>
                    {draft.links.map((l) => {
                      const active = selectedLink
                        ? l.key === selectedLink.key
                        : l.from === type.key || l.to === type.key
                      const peers = draft.links.filter(
                        (t) => (t.from === l.from && t.to === l.to) || (t.from === l.to && t.to === l.from),
                      )
                      const {
                        d: path,
                        x,
                        y,
                      } = route(
                        points.get(l.from)!,
                        points.get(l.to)!,
                        (peers.indexOf(l) - (peers.length - 1) / 2) * Math.min(29, 86 / peers.length),
                        [...points.values()],
                      )
                      const captionText = caption(l.label)
                      const limit = language() === 'en' ? 12 : 4
                      const labelWidth = language() === 'en'
                        ? Math.min(96, Math.max(44, captionText.length * 7 + 14))
                        : Math.min(64, Math.max(36, l.label.length * 13 + 14))
                      const click = () => select({ kind: 'link', id: l.key })
                      return (
                        <g key={l.key} className={active ? 'cv-on' : ''} onClick={click}>
                          <path
                            className="cv-wire"
                            d={path}
                            markerEnd={'url(#cv-' + (active ? 'active' : 'base') + ')'}
                          />
                          <path className="cv-hit" d={path} />
                          <g transform={`translate(${x},${y})`} className="cv-edge">
                            <rect x={-labelWidth / 2} y="-11" width={labelWidth} height="22" rx="5" />
                            <text textAnchor="middle" y="4.5">
                              {captionText.length > limit ? captionText.slice(0, limit - 1) + '…' : captionText}
                            </text>
                            <title>{title(l.from) + ' → ' + title(l.to) + ' · ' + l.label}</title>
                          </g>
                        </g>
                      )
                    })}
                    {wire && origin && (
                      <path
                        className="cv-preview"
                        d={`M${origin.x + W} ${origin.y + H / 2} L${wire.x} ${wire.y}`}
                      />
                    )}
                  </svg>
                  {draft.types.map((t) => {
                    const p = points.get(t.key)!
                    const active = type?.key === t.key || selectedLink?.to === t.key
                    return (
                      <div
                        key={t.key}
                        data-cv-id={t.key}
                        style={{ left: p.x, top: p.y, width: W, height: H }}
                        className={
                          'cv-node' +
                          (active ? ' cv-chosen' : '') +
                          (moving === t.key ? ' cv-drag' : '') +
                          (edge && edge !== t.key ? ' cv-available' : '')
                        }
                      >
                        {rename === t.key ? (
                          <input
                            className="cv-rename"
                            aria-label="节点名称"
                            autoFocus
                            maxLength={120}
                            value={d.pilot && t.label === publishedType?.label ? caption(t.label) : t.label}
                            onChange={(e) => renameType(t, e.target.value)}
                            onBlur={() => {
                              beginEdit('')
                              groupEnd()
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur()
                            }}
                          />
                        ) : (
                          <button
                            className="cv-title"
                            title={'选择 ' + t.label}
                            onPointerDown={(e) => grab(e, t.key)}
                            onDoubleClick={() => {
                              if (owner && !edge) beginEdit(t.key)
                            }}
                            onClick={() => {
                              if (!skip.current) finishLink(t.key)
                            }}
                          >
                            <SymbolBox kind={t.key} />
                            <strong>{t.label}</strong>
                            <GripVertical size={15} />
                          </button>
                        )}
                        {t.fields.slice(0, 2).map((f) => (
                          <button
                            className="cv-attr"
                            key={f.key}
                            aria-pressed={active && attribute?.key === f.key && type.key === t.key}
                            onClick={() =>
                              edge ? finishLink(t.key) : select({ kind: 'field', id: t.key, field: f.key })
                            }
                          >
                            <span>{f.label}</span>
                            <small>{names[f.type]}</small>
                          </button>
                        ))}
                        <button className="cv-count" onClick={() => finishLink(t.key)}>
                          {t.fields.length} 个属性
                          <ChevronRight size={12} />
                        </button>
                        {owner && (
                          <button
                            className="cv-port"
                            title={language() === 'en' ? 'Connect from ' + t.label : '从' + t.label + '连线'}
                            aria-label={language() === 'en' ? 'Connect from ' + t.label : '从' + t.label + '连线'}
                            onPointerDown={(e) => {
                              e.currentTarget.setPointerCapture(e.pointerId)
                              startLink(t.key)
                              linkStart(t.key)
                            }}
                            onClick={(e) => {
                              if (e.detail === 0) startLink(t.key)
                            }}
                          >
                            <Plus size={12} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="cv-bar cv-floor">
            <small>
              <Move size={14} /> 拖动排布 · 双击名称编辑
            </small>
            <button
              title="自动排列"
              aria-label="自动排列"
              onClick={() => {
                place({})
                zoomTo(null)
                viewport.current?.scrollTo(0, 0)
              }}
            >
              <RotateCcw size={15} />
            </button>
            <button aria-label="缩小" onClick={() => zoomTo(z - 0.1)}>
              <Minus size={15} />
            </button>
            <span>{Math.round(z * 100)}%</span>
            <button aria-label="放大" onClick={() => zoomTo(z + 0.1)}>
              <Plus size={15} />
            </button>
            <button
              title="适应画布"
              aria-label="适应画布"
              onClick={() => {
                zoomTo(fit)
                viewport.current?.scrollTo(0, 0)
              }}
            >
              <Maximize2 size={15} />
            </button>
          </div>
        </div>
        <section className="cv-side">
          {type ? (
            <div key={selection.kind + ':' + activeId}>
              <div className="cv-bar cv-caption">
                <strong>{currentTitle}</strong>
                <span>
                  {existing ? '已发布 · ' + (base.types.length ? 'v' + d.space.model_rev : '') : '草稿新增'}
                </span>
              </div>
              <div className="cv-bar cv-summary">
                {selectedLink ? <GitFork size={18} /> : <SymbolBox kind={type.key} />}
                <h2>{activeLabel}</h2>
              </div>
              <code>{activeId}</code>
              <fieldset disabled={!owner || busy}>
                <label>
                  显示名称
                  <input
                    maxLength={120}
                    value={d.pilot && activeLabel && activeLabel === publishedLabel ? caption(activeLabel) : activeLabel}
                    onBlur={groupEnd}
                    onChange={(e) => {
                      const label = e.target.value
                      if (selectedLink)
                        change((m) => {
                          getLink(m).label = label
                        }, 'link:' + activeId)
                      else if (attribute) editField({ label }, 'field:' + activeId)
                      else renameType(type, label)
                    }}
                  />
                </label>
                {selectedLink ? (
                  <div className="cv-ends">
                    {(['from', 'to'] as const).map((k) => (
                      <label key={k}>
                        {k === 'from' ? '起点' : '终点'}
                        <select
                          disabled={!!existing}
                          value={selectedLink[k]}
                          onChange={(e) =>
                            change((m) => {
                              getLink(m)[k] = e.target.value
                            })
                          }
                        >
                          <TypeOptions types={draft.types} />
                        </select>
                      </label>
                    ))}
                  </div>
                ) : attribute ? (
                  <>
                    <label>
                      属性类型
                      <select
                        disabled={!!existing}
                        value={attribute.type}
                        onChange={(e) => editField({ type: e.target.value as Field['type'] })}
                      >
                        {fieldOptions}
                      </select>
                    </label>
                    <label className="cv-check">
                      <input
                        type="checkbox"
                        disabled={!!publishedType}
                        checked={attribute.required}
                        onChange={(e) => editField({ required: e.target.checked })}
                      />
                      必填属性
                    </label>
                  </>
                ) : null}
              </fieldset>
              <small>
                {existing ? '已发布的标识、属性类型和关系端点保持不变。' : '保存草稿后仍可继续调整。'}
              </small>
              {owner && !existing && (
                <button
                  className="cv-remove"
                  disabled={!!attribute && type.fields.length === 1}
                  onClick={remove}
                >
                  <Trash2 size={14} />
                  移除{currentTitle}
                </button>
              )}
              {selectedLink ? (
                <div className="cv-group">
                  <h3>关联对象</h3>
                  {[selectedLink.from, selectedLink.to].map((k, i) => (
                    <button key={i} onClick={() => focus(k)}>
                      <SymbolBox kind={k} />
                      {title(k)} <ChevronRight size={14} />
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="cv-group">
                    <div className="cv-bar">
                      <h3>
                        {type.label} · 属性 {type.fields.length}
                      </h3>
                      {owner && (
                        <button title="新增属性" aria-label="新增属性" onClick={() => open('field')}>
                          <Plus size={15} />
                        </button>
                      )}
                    </div>
                    {type.fields.map((f) => (
                      <button
                        key={f.key}
                        onClick={() => select({ kind: 'field', id: type.key, field: f.key })}
                        aria-pressed={attribute?.key === f.key}
                      >
                        <span>{f.label}</span>
                        <small>
                          {names[f.type]}
                          {f.required ? ' · 必填' : ''}
                        </small>
                      </button>
                    ))}
                  </div>
                  <div className="cv-group">
                    <div className="cv-bar">
                      <h3>关联关系 · {linked.length}</h3>
                      {owner && (
                        <button
                          aria-label="新增关系"
                          title="新增关系"
                          onClick={() => {
                            connect('')
                            open('link')
                          }}
                        >
                          <Plus size={15} />
                        </button>
                      )}
                    </div>
                    {linked.map((l) => (
                      <button key={l.key} onClick={() => select({ kind: 'link', id: l.key })}>
                        <span>{l.label}</span>
                        <small>{l.from === type.key ? '→ ' + title(l.to) : '← ' + title(l.from)}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <button className="cv-rules" onClick={rulePage}>
                打开规则中心 <ArrowRight size={14} />
              </button>
            </div>
          ) : (
            <Empty>选中节点、属性或连线开始编辑。</Empty>
          )}
        </section>
      </div>
      {dialog && (
        <Modal
          title={titles[dialog]}
          close={() => {
            modal(undefined)
            connect('')
            warn('')
          }}
        >
          <form className="cv-form" onSubmit={add}>
            {dialog === 'publish' ? (
              <>
                <p>
                  将发布 v{d.space.model_rev + 1}，包含 {draft.types.length} 个对象类型和 {draft.links.length}{' '}
                  条关系。已有规则需要按新版重新模拟、审核和发布，之后才能办理新案件。
                </p>
                <label>
                  发布说明
                  <input name="note" required maxLength={120} autoFocus />
                </label>
              </>
            ) : (
              <>
                <label>
                  名称
                  <input
                    name="label"
                    autoFocus
                    required
                    maxLength={120}
                    placeholder={
                      dialog === 'type'
                        ? '例如 退件验收单'
                        : dialog === 'link'
                          ? '例如 对应订单行'
                          : '例如 实收件数'
                    }
                  />
                </label>
                <label>
                  英文标识
                  <input
                    name="key"
                    required
                    maxLength={63}
                    pattern={namePattern}
                    placeholder={
                      dialog === 'type' ? 'Inspection' : dialog === 'link' ? 'checksOrder' : 'receivedQty'
                    }
                  />
                </label>
                {dialog === 'type' && (
                  <div className="cv-ends">
                    <label>
                      首个属性名称
                      <input required maxLength={120} name="fieldLabel" placeholder="验收单号" />
                    </label>
                    <label>
                      属性标识
                      <input
                        required
                        maxLength={63}
                        pattern={namePattern}
                        name="field"
                        placeholder="inspectionId"
                      />
                    </label>
                  </div>
                )}
                {dialog === 'link' ? (
                  <div className="cv-ends">
                    <label>
                      起点
                      <select name="from" defaultValue={edge || type.key}>
                        <TypeOptions types={draft.types} />
                      </select>
                    </label>
                    <label>
                      终点
                      <select
                        name="to"
                        defaultValue={target || draft.types.find((t) => t.key !== type.key)?.key}
                      >
                        <TypeOptions types={draft.types} />
                      </select>
                    </label>
                  </div>
                ) : (
                  <label>
                    属性类型
                    <select name="type" defaultValue="string">
                      {fieldOptions}
                    </select>
                  </label>
                )}
                {dialog === 'field' && !publishedType && (
                  <label className="cv-check">
                    <input type="checkbox" name="required" />
                    必填属性
                  </label>
                )}
              </>
            )}
            {warning && (
              <p className="cv-danger" role="alert">
                {warning}
              </p>
            )}
            <button className="primary" type="submit" disabled={busy}>
              <Check size={16} />
              {dialog === 'publish' ? '确认发布' : '添加到画布'}
            </button>
          </form>
        </Modal>
      )}
    </section>
  )
}

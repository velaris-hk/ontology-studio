import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Activity,
  BookCheck,
  Bot,
  Box,
  Boxes,
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  Combine,
  Database,
  FileInput,
  FlaskConical,
  GitCompare,
  GitFork,
  Layers,
  ListChecks,
  Network,
  Package,
  Radar,
  ScanText,
  ShieldCheck,
  Split,
  Workflow,
  ZoomIn,
  ZoomOut,
  Maximize,
  AlignHorizontalSpaceBetween,
} from 'lucide-react'
import {
  organize,
  ports,
  type Capability,
  type Diagram,
  type Block,
  type Trace,
  type Edge,
} from '../modules/flow.ts'
export const iconFor = (key: string) =>
  ({
    pack: Package,
    upload: FileInput,
    workspace: Layers,
    extract: ScanText,
    'studio-graph': Network,
    'studio-semantic': Boxes,
    'studio-coverage': Radar,
    'studio-impact': GitFork,
    'studio-quality': ShieldCheck,
    'studio-simulation': FlaskConical,
    helix: Combine,
    knowledge: BookCheck,
    feeds: Database,
    rules: ListChecks,
    native: Workflow,
    agent: Bot,
    compare: GitCompare,
    summary: ClipboardCheck,
    gate: Split,
  })[key] ?? Box
const width = 180,
  height = 84
const bound = (value: number) => Math.max(0, Math.min(6400, Math.round(value)))
type Props = {
  graph: Diagram
  caps: Capability[]
  focus: string
  select: (id: string) => void
  trace?: Trace
  update: (g: Diagram) => void
  editable: boolean
  source: string
  arm: (id: string) => void
  connect: (e: Edge) => void
}
export function Board({ graph, caps, focus, select, trace, update, editable, source, arm, connect }: Props) {
  const view = useRef<HTMLDivElement>(null)
  const [rect, set] = useState([800, 580]),
    [manual, zoom] = useState<number>()
  const drag = useRef<{ id: string; x: number; y: number; cx: number; cy: number; ratio: number } | null>(null)
  const w = Math.max(...graph.nodes.map((n) => n.x + width), width) + 38,
    h = Math.max(...graph.nodes.map((n) => n.y + height), height) + 36
  const fit = Math.max(0.26, Math.min(rect[0] / w, rect[1] / h, 1.18))
  const ratio = manual ?? Math.max(rect[0] < 580 ? 0.87 : 0.58, fit)
  const canvasWidth = Math.max(rect[0], Math.ceil(w * ratio)),
    canvasHeight = Math.max(rect[1], Math.ceil(h * ratio))
  const ox = (canvasWidth - w * ratio) / 2,
    oy = (canvasHeight - h * ratio) / 2
  useEffect(() => {
    const ob = new ResizeObserver(([r]) => set([r.contentRect.width, r.contentRect.height]))
    ob.observe(view.current!)
    return () => ob.disconnect()
  }, [])
  useEffect(() => {
    const el = view.current,
      n = graph.nodes.find((n) => n.id === focus)
    if (!el || !n || drag.current || !rect[0]) return
    if (w * ratio > rect[0] + 1) el.scrollLeft = (n.x + width / 2) * ratio - rect[0] / 2
    if (h * ratio > rect[1] + 1) el.scrollTop = (n.y + height / 2) * ratio - rect[1] / 2
  }, [focus, rect, manual])
  function move(n: Block, x: number, y: number) {
    update({
      ...graph,
      nodes: graph.nodes.map((a) => (a.id === n.id ? { ...n, x: bound(x), y: bound(y) } : a)),
    })
  }
  function start(e: PointerEvent<HTMLButtonElement>, n: Block) {
    if (!editable || e.button !== 0 || source) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: n.id, x: n.x, y: n.y, cx: e.clientX, cy: e.clientY, ratio }
  }
  const link = (from: string, to: string) => {
    const a = graph.nodes.find((n) => n.id === from),
      b = graph.nodes.find((n) => n.id === to)
    if (!a || !b) return null
    const x = a.x + width,
      y = a.y + height / 2,
      u = b.x,
      v = b.y + height / 2
    const span = Math.max(28, Math.abs(u - x) * 0.45)
    return `M${x} ${y} C${x + span} ${y}, ${u - span} ${v}, ${u} ${v}`
  }
  return (
    <div className="fb">
      <div className="fb-label">
        <Activity size={15} /> {graph.nodes.length} 个节点　/　{graph.edges.length} 条连接
      </div>
      <div className="fb-tools">
        <button aria-label="缩小" onClick={() => zoom(Math.max(0.28, ratio - 0.12))}>
          <ZoomOut size={16} />
        </button>
        <button aria-label="适应画布" onClick={() => zoom(manual === fit ? undefined : fit)}>
          {Math.round(ratio * 100)}% <Maximize size={13} />
        </button>
        <button aria-label="放大" onClick={() => zoom(Math.min(1.75, ratio + 0.12))}>
          <ZoomIn size={16} />
        </button>
        {editable && (
          <button
            onClick={() => {
              update(organize(graph))
              zoom(undefined)
            }}
          >
            <AlignHorizontalSpaceBetween size={15} />
            整理
          </button>
        )}
      </div>
      <div className="fb-scroll" ref={view}>
        <div style={{ width: canvasWidth, height: canvasHeight, position: 'relative' }}>
          <div style={{ position: 'absolute', inset: 0, overflow: 'clip' }}>
            <div
              className="fb-paper"
              style={{ width: w, height: h, transform: `translate(${ox}px,${oy}px) scale(${ratio})` }}
            >
              <svg width={w} height={h} aria-hidden="true">
                {graph.edges.map(({ from, to }) => {
                  const path = link(from, to)
                  if (!path) return null
                  const done = trace?.steps.some((s) => s.id === to && !s.error)
                  return (
                    <g
                      key={from + ':' + to + trace?.id}
                      data-adjacent={from === focus || to === focus}
                      data-done={done}
                    >
                      <path d={path} />
                      {done && <path d={path} className="fb-flow" />}
                    </g>
                  )
                })}
              </svg>
              {graph.nodes.map((n, i) => {
                const c = caps.find((a) => a.key === n.use),
                  Icon = iconFor(n.use),
                  s = trace?.steps.find((v) => v.id === n.id)
                const selected = n.id === focus
                return (
                  <div
                    className="fb-block"
                    key={n.id}
                    style={{ left: n.x, top: n.y, width, height }}
                    data-focus={selected}
                    data-output={c?.output}
                    data-run={s?.error ? 'error' : s ? 'ok' : undefined}
                  >
                    <button
                      className="fb-card"
                      aria-label={'节点 ' + (c?.title ?? n.use)}
                      aria-pressed={selected}
                      onPointerDown={(e) => start(e, n)}
                      onPointerMove={(e) => {
                        const a = drag.current
                        if (!a || a.id !== n.id || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                        if (Math.abs(a.cx - e.clientX) + Math.abs(a.cy - e.clientY) < 4) return
                        zoom(a.ratio)
                        move(n, a.x + (e.clientX - a.cx) / a.ratio, a.y + (e.clientY - a.cy) / a.ratio)
                      }}
                      onLostPointerCapture={() => (drag.current = null)}
                      onKeyDown={(e) => {
                        if (!editable || !e.key.startsWith('Arrow')) return
                        e.preventDefault()
                        move(
                          n,
                          n.x + (e.key === 'ArrowLeft' ? -12 : e.key === 'ArrowRight' ? 12 : 0),
                          n.y + (e.key === 'ArrowUp' ? -12 : e.key === 'ArrowDown' ? 12 : 0),
                        )
                      }}
                      onClick={() =>
                        source && source !== n.id ? connect({ from: source, to: n.id }) : select(n.id)
                      }
                    >
                      <span className="fb-glyph">
                        <Icon size={18} />
                      </span>
                      <strong>{c?.title ?? n.use}</strong>
                      <span className="fb-note">
                        {s?.error ? (
                          '运行中断'
                        ) : s ? (
                          <>
                            {s.items[0]?.label} {s.items[0]?.value}　·　{s.ms} ms
                          </>
                        ) : (
                          <>
                            {String(i + 1).padStart(2, '0')}　/　{c ? ports[c.output] : '能力不可用'}
                          </>
                        )}
                      </span>
                      {s &&
                        (s.error ||
                        s.warnings.length ||
                        s.items.some((v) => v.label === '告警' && v.value > 0) ? (
                          <CircleAlert className="fb-signal" size={15} />
                        ) : (
                          <CheckCircle2 className="fb-signal" size={15} />
                        ))}
                    </button>
                    {!!c?.inputs.length && (
                      <button
                        className="fb-pin fb-in"
                        aria-label={'连接到 ' + c.title}
                        disabled={!editable}
                        onClick={() => (source ? connect({ from: source, to: n.id }) : select(n.id))}
                      />
                    )}
                    {c?.output !== 'result' && (
                      <button
                        className="fb-pin fb-out"
                        aria-label={'从 ' + c?.title + ' 连线'}
                        aria-pressed={source === n.id}
                        disabled={!editable}
                        onClick={() => {
                          select(n.id)
                          arm(source === n.id ? '' : n.id)
                        }}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="fb-help">
        {source ? (
          <button onClick={() => arm('')}>选择目标节点　·　取消连线</button>
        ) : rect[0] < 580 ? (
          '滑动画布浏览节点，点击百分比查看全图'
        ) : editable ? (
          '拖动节点调整布局，点击右侧端口连接下游'
        ) : (
          '选择节点查看输入、输出和核验结果'
        )}
      </div>
    </div>
  )
}

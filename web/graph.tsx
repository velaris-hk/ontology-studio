import { language, t as caption } from './i18n/locale.ts'
import { useEffect, useRef, useState } from 'react'
import {
  Plus,
  Minus,
  Maximize2,
  ArrowUpRight,
  ArrowDownRight,
  ChevronRight,
  FilePlus2,
  Link2,
} from 'lucide-react'
import { assetLabel, active, published, show, type Data, type Obj } from './data.ts'
import { Empty, Evidence, SymbolBox, CopyKey, domainOf } from './ui.tsx'
const grid: Record<string, [number, number]> = {
  Shipment: [0, 0],
  OrderLine: [1, 0],
  Policy: [2, 0],
  Approval: [1, 1],
  Submission: [0, 1],
  Receipt: [0, 2],
  ReturnParcel: [2, 1],
  Reversal: [1, 2],
  Period: [2, 2],
  Allocation: [2, 3],
  Baseline: [1, 3],
}
type ViewProps = { d: Data; items: Obj[]; selected?: Obj; select: (o: Obj) => void; example: boolean }
export function Graph({ d, items, selected, select, example }: ViewProps) {
  const wrap = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState([640, 500])
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const el = wrap.current!
    const observer = new ResizeObserver(([r]) => setSize([r.contentRect.width, r.contentRect.height]))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const model = published(d)
  const cols = example ? 3 : Math.min(3, items.length)
  const rows = example ? 4 : Math.ceil(items.length / 3)
  const narrow = window.innerWidth <= 680
  const width = Math.max(narrow ? 324 : 570, size[0]),
    height = Math.max((narrow ? 96 : 98) * rows, size[1])
  const w = narrow ? Math.min(126, width / 3 - 26) : Math.min(184, width / 3 - 58),
    h = narrow ? 54 : 64
  const positions = items.map((obj, i) => {
    const [x, y] = example && Object.hasOwn(grid, obj.kind) ? grid[obj.kind] : [i % 3, Math.floor(i / 3)]
    return { obj, x: (width * (x + 0.5)) / cols, y: (height * (y + 0.5)) / rows }
  })
  const paths = d.links.map((l) => {
    const start = positions.find((p) => p.obj.id === l.from_id),
      end = positions.find((p) => p.obj.id === l.to_id)
    if (!start || !end) return null
    const dx = Math.sign(end.x - start.x),
      dy = Math.sign(end.y - start.y)
    const x1 = start.x + dx * (w / 2 + 1),
      x2 = end.x - dx * (w / 2 + 4)
    const y1 = start.y + dy * (dx ? 12 : h / 2 + 1),
      y2 = end.y - dy * (dx ? 12 : h / 2 + 4)
    const line =
      dx && dy
        ? `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`
        : `M${x1},${y1} L${x2},${y2}`
    const label = caption(
      assetLabel(d, 'link:' + l.relation, model.links.find((r) => r.key === l.relation)?.label ?? l.relation),
    )
    const maxLabel = language() === 'en' ? 11 : 5
    const active = selected?.id === l.from_id || selected?.id === l.to_id
    const midX = (x1 + x2) / 2,
      midY = (y1 + y2) / 2
    return (
      <g key={l.id + (active ? selected?.id : '')} className={active ? 'direct' : ''}>
        <title>{l.basis}</title>
        <path d={line} markerEnd={active ? 'url(#wire-active)' : 'url(#wire-idle)'} />
        {active && <circle className="signal" r="3" style={{ offsetPath: 'path("' + line + '")' }} />}
        <text x={midX} y={midY + (narrow && dx && !dy ? -7 : 4)} textAnchor="middle">
          {label.length > maxLabel ? label.slice(0, maxLabel - 1) + '…' : label}
        </text>
      </g>
    )
  })
  return (
    <div className="canvas">
      <div className="viewport" ref={wrap}>
        <div style={{ width: width * zoom, height: height * zoom, margin: 'auto' }}>
          <div
            className="board"
            style={{ width, height, transform: 'scale(' + zoom + ')', transformOrigin: 'top left' }}
          >
            <svg width={width} height={height} className="wires" aria-hidden="true">
              <defs>
                {['wire-idle', 'wire-active'].map((key, i) => (
                  <marker
                    key={key}
                    id={key}
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <polygon points="0 1,9.5 5,0 9,2.2 5" fill={i ? '#2554e8' : '#94a3b8'} />
                  </marker>
                ))}
              </defs>
              {paths}
            </svg>
            {positions.map(({ obj, x, y }) => (
              <button
                className="node"
                data-domain={domainOf(obj.kind)}
                aria-pressed={obj.id === selected?.id}
                key={obj.id}
                onClick={() => select(obj)}
                style={{ left: x - w / 2, top: y - h / 2, width: w, height: h }}
                title={obj.title + ' · ' + obj.code}
              >
                <SymbolBox kind={obj.kind} />
                <span>
                  <strong>{obj.title}</strong>
                  <code>{obj.code}</code>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="zoom">
        <button
          aria-label="缩小"
          disabled={zoom <= 0.7}
          onClick={() => setZoom((z) => Math.max(0.7, z - 0.15))}
        >
          <Minus size={15} />
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button
          aria-label="放大"
          disabled={zoom >= 1.55}
          onClick={() => setZoom((z) => Math.min(1.55, z + 0.15))}
        >
          <Plus size={15} />
        </button>
        <button
          aria-label="重置视图"
          title="重置视图"
          onClick={() => {
            setZoom(1)
            wrap.current?.scrollTo(0, 0)
          }}
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  )
}
export function ObjectList({ d, items, select, selected }: ViewProps) {
  const m = published(d)
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>业务对象</th>
            <th>类型</th>
            <th>事实</th>
            <th>关系</th>
          </tr>
        </thead>
        <tbody>
          {items.map((o) => (
            <tr className={selected?.id === o.id ? 'current' : ''} key={o.id} onClick={() => select(o)}>
              <td>
                <button className="subtle">
                  <SymbolBox kind={o.kind} />
                  <span>
                    {o.title}
                    <code>{o.code}</code>
                  </span>
                </button>
              </td>
              <td>{assetLabel(d, 'type:' + o.kind, m.types.find((t) => t.key === o.kind)?.label ?? o.kind)}</td>
              <td>{new Set(active(d, o).map((f) => f.property)).size}</td>
              <td>{d.links.filter((l) => [l.from_id, l.to_id].includes(o.id)).length}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!items.length && <Empty>没有找到匹配的对象</Empty>}
    </div>
  )
}
export function Inspector({
  d,
  o,
  select,
  modal,
}: {
  d: Data
  o: Obj
  select: (o: Obj) => void
  modal: (key: string) => void
}) {
  const [tab, setTab] = useState('事实')
  const model = published(d),
    facts = active(d, o),
    type = model.types.find((t) => t.key === o.kind)!
  const links = d.links.filter((l) => [l.from_id, l.to_id].includes(o.id))
  const docs = d.sources.filter((s) => facts.some((f) => f.source_id === s.id))
  const fields = type.fields.filter((f) => f.required || facts.some((v) => v.property === f.key))
  const owner = d.actor.role === 'owner'
  const cards = docs.map((s) => {
    const f = facts.find((f) => f.source_id === s.id)!
    return (
      <div key={s.id}>
        <Evidence title={s.title} excerpt={f.excerpt} locator={f.locator} rev={s.content_rev} />
        {tab === '依据' && (
          <p className="hint">
            {s.ref} · {s.audience === 'finance' ? '财务可见' : '业务可见'} · {s.reviewer} 复核
            <br />
            {facts
              .filter((f) => f.source_id === s.id)
              .map((f) => type.fields.find((p) => p.key === f.property)?.label)
              .join('、')}
          </p>
        )}
      </div>
    )
  })
  return (
    <aside className="inspector" aria-label="对象详情">
      <div className="objHead">
        <SymbolBox large kind={o.kind} />
        <div>
          <h2>{o.title}</h2>
          <code>
            {o.code} <CopyKey value={o.code} />
          </code>
        </div>
      </div>
      <div className="tabs">
        {['事实', '关系', '依据'].map((name, i) => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
            {name}
            <small>{[new Set(facts.map((f) => f.property)).size, links.length, docs.length][i]}</small>
          </button>
        ))}
      </div>
      <div className="inspectBody">
        {tab === '事实' && (
          <>
            <div className="cat">
              对象类型 <code>{o.kind}</code>
            </div>
            <dl>
              {fields.map((f) => {
                const value = facts.find((x) => x.property === f.key)
                return (
                  <div key={f.key}>
                    <dt>{assetLabel(d, 'field:' + o.kind + '.' + f.key, f.label)}</dt>
                    <dd>{value ? show(value.val, f.type) : <span className="muted">暂无可用值</span>}</dd>
                  </div>
                )
              })}
            </dl>
            {!!cards.length && (
              <>
                <h4>事实依据</h4>
                {cards[0]}
                {cards.length > 1 && (
                  <button className="text" onClick={() => setTab('依据')}>
                    查看全部 {cards.length} 份依据
                  </button>
                )}
              </>
            )}
            {!facts.length && <p className="hint">尚无可见的已发布事实。请检查资料状态和查看权限。</p>}
          </>
        )}
        {tab === '关系' &&
          (links.length ? (
            links.map((l) => {
              const out = l.from_id === o.id
              const next = d.objects.find((item) => item.id === (out ? l.to_id : l.from_id))!
              return (
                <button className="relation" key={l.id} onClick={() => select(next)}>
                  <small>
                    {out ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                    {out ? '指向' : '来自'} ·{' '}
                    {assetLabel(
                      d,
                      'link:' + l.relation,
                      model.links.find((r) => r.key === l.relation)?.label ?? l.relation,
                    )}
                  </small>
                  <b>
                    {next.title} · {next.code}
                    <ChevronRight size={15} />
                  </b>
                  <small>{l.basis}</small>
                </button>
              )
            })
          ) : (
            <Empty>还没有关联对象</Empty>
          ))}
        {tab === '依据' && (cards.length ? cards : <Empty>暂无有效依据</Empty>)}
      </div>
      {owner && (
        <footer>
          <button onClick={() => modal('source')}>
            <FilePlus2 size={15} />
            提交资料
          </button>
          <button onClick={() => modal('link')}>
            <Link2 size={15} />
            新增关系
          </button>
        </footer>
      )}
    </aside>
  )
}

export type Point = { x: number; y: number }
export const W = 200,
  H = 117
const span = (a: Point, b: Point) => Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
const between = (a: Point, b: Point, n = 0.5) => ({ x: a.x + (b.x - a.x) * n, y: a.y + (b.y - a.y) * n })
function ports(p: Point, offset: number, end = false) {
  return [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].map(([dx, dy]) => {
    const x = p.x + W / 2 + (dx * W) / 2 + (dy ? offset : 0)
    const y = p.y + H / 2 + (dy * H) / 2 + (dx ? offset : 0)
    const dist = end ? 4 : 0
    return [
      { x: x + dx * dist, y: y + dy * dist },
      { x: x + dx * 26, y: y + dy * 22 },
    ]
  })
}
function rounded(ps: Point[]) {
  let d = `M${ps[0].x} ${ps[0].y}`
  for (let i = 1; i < ps.length; i++) {
    const p = ps[i],
      next = ps[i + 1],
      prev = ps[i - 1]
    if (!next) {
      d += `L${p.x} ${p.y}`
      break
    }
    const r = Math.min(9, span(p, prev) / 2, span(p, next) / 2)
    const a = between(p, prev, r / span(p, prev)),
      b = between(p, next, r / span(p, next))
    d += `L${a.x} ${a.y}Q${p.x} ${p.y} ${b.x} ${b.y}`
  }
  return d
}
// Try each pair of ports and both bend directions. Prefer a clear path and a readable label.
function detour(a: Point, b: Point, offset: number, nodes: Point[]) {
  let score = Infinity,
    best
  for (const [src, p] of ports(a, offset))
    for (const [dst, q] of ports(b, offset, true)) {
      for (const turn of [
        { x: p.x, y: q.y },
        { x: q.x, y: p.y },
      ]) {
        const ps = [src, p, turn, q, dst].filter((v, i, arr) => !i || span(v, arr[i - 1]))
        if (ps.some((t) => t.x < 0 || t.y < 0)) continue
        let cost = 0,
          clearance = -Infinity,
          label
        for (let i = 1; i < ps.length; i++) {
          const from = ps[i - 1],
            to = ps[i],
            distance = span(from, to)
          const left = Math.min(from.x, to.x),
            top = Math.min(from.y, to.y)
          const right = Math.max(from.x, to.x),
            bottom = Math.max(from.y, to.y)
          cost += distance
          for (const t of nodes) {
            if ((i === 1 && t === a) || (i === ps.length - 1 && t === b)) continue
            if (right > t.x - 5 && left < t.x + W + 5 && bottom > t.y - 5 && top < t.y + H + 5) cost += 10000
          }
          if (cost >= score) break
          if (i === 1 || i === ps.length - 1) continue
          for (const n of [0.5, 0.3, 0.7]) {
            const m = between(from, to, n)
            const room = distance * Math.min(n, 1 - n)
            if (room <= clearance || m.x < 34 || m.y < 13) continue
            if (nodes.some((t) => m.x > t.x - 34 && m.x < t.x + W + 34 && m.y > t.y - 14 && m.y < t.y + H + 14))
              continue
            clearance = room
            label = m
          }
        }
        if (cost < score && label) {
          score = cost
          best = { d: rounded(ps), ...label }
        }
      }
    }
  return best
}
export function route(a: Point, b: Point, offset: number, nodes: Point[]) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  if (!dx && !dy)
    return { d: `M${a.x + W - 46} ${a.y}q60 -55 60 17L${a.x + W + 4} ${a.y + 17}`, x: a.x + W - 8, y: a.y - 15 }
  if (Math.abs(dx) > W * 1.65 || Math.abs(dy) > H * 1.7) {
    const path = detour(a, b, offset, nodes)
    if (path) return path
  }
  const hor = Math.abs(dx) > Math.abs(dy)
  const x = a.x + W / 2 + (hor ? (Math.sign(dx) * W) / 2 : offset),
    y = a.y + H / 2 + (hor ? offset : (Math.sign(dy) * H) / 2)
  const u = b.x + W / 2 - (hor ? Math.sign(dx) * (W / 2 + 4) : -offset),
    v = b.y + H / 2 - (hor ? -offset : Math.sign(dy) * (H / 2 + 4))
  const midX = (x + u) / 2,
    midY = (y + v) / 2
  return {
    d: `M${x} ${y} C` + (hor ? `${midX} ${y},${midX} ${v}` : `${x} ${midY},${u} ${midY}`) + `,${u} ${v}`,
    x: midX,
    y: midY,
  }
}

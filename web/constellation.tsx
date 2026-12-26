import { useId } from 'react'
import type { Model } from '../src/shared.ts'

// Parallel isometric planes. The upper plane uses the current definition's edges.
export function Constellation({ model, focus, busy }: { model: Model; focus: number; busy: boolean }) {
  const id = useId().replace(/:/g, '')
  const points = [
    [250, 64],
    [341, 104],
    [168, 102],
    [248, 146],
    [282, 105],
    [217, 88],
    [239, 120],
    [297, 86],
    [203, 124],
    [325, 124],
    [184, 85],
    [266, 83],
  ]
  const types = model.types.slice(0, points.length)
  const edges = types.length
    ? model.links.flatMap((l) => {
        const a = types.findIndex((t) => t.key === l.from),
          b = types.findIndex((t) => t.key === l.to)
        return a >= 0 && b >= 0 ? [[a, b]] : []
      })
    : [
        [0, 5],
        [5, 2],
        [2, 8],
        [8, 3],
        [3, 6],
        [6, 4],
        [4, 1],
        [0, 7],
        [7, 1],
        [4, 5],
        [5, 6],
      ]
  const visible = types.length || 9
  const path = 'M250 39 390 102 250 165 110 102Z'
  return (
    <svg className={'prism' + (busy ? ' processing' : '')} viewBox="0 0 480 270" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id + 'glass'} x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#6888b9" stopOpacity=".56" />
          <stop offset=".5" stopColor="#243657" stopOpacity=".86" />
          <stop offset="1" stopColor="#497994" stopOpacity=".6" />
        </linearGradient>
        <linearGradient id={id + 'edge'}>
          <stop stopColor="#c5f977" />
          <stop offset=".5" stopColor="#f2ffcf" />
          <stop offset="1" stopColor="#93b2ed" />
        </linearGradient>
        <pattern id={id + 'mesh'} width="40" height="18" patternUnits="userSpaceOnUse">
          <path d="M0 0 40 18M40 0 0 18" stroke="#ccdef5" strokeWidth=".6" opacity=".32" />
        </pattern>
      </defs>
      <g transform="translate(0 5)">
        {[-2, -1, 0, 1, 2].map((i) => (
          <g key={i} transform={`translate(0 ${i * 23 + 34})`}>
            <path
              d="M-10 -15 490 210M-10 210 490 -15"
              stroke="#7595c1"
              strokeWidth=".7"
              opacity=".3"
              strokeDasharray={i ? '2 5' : '5 3'}
            />
          </g>
        ))}
        <g stroke="#bad2f7" opacity=".64">
          <path d="M10 166h52l90-40M349 70l54-24h51M311 195l61 28h88" />
          <path d="M88 54h10m-5-5v10m319 114h10m-5-5v10" />
        </g>
        <g fill="#cef895">
          <circle cx="62" cy="166" r="2.2" />
          <circle cx="403" cy="46" r="2.2" />
          <circle cx="372" cy="223" r="2.2" />
        </g>
        {[2, 1, 0].map((i) => (
          <g
            key={i}
            className={'plane plane-' + i + (focus === i ? ' selected' : '')}
            style={{ '--layer': i } as React.CSSProperties}
          >
            <path
              d="M110 102v6l140 63 140-63v-6l-140 63Z"
              fill={focus === i ? '#c1ed77' : '#435e8d'}
              stroke="#86a6dc"
              strokeWidth=".8"
            />
            <path d={path} fill={`url(#${id}glass)`} stroke={focus === i ? '#cbf284' : '#aec8ef'} />
            <path d={path} fill={`url(#${id}mesh)`} />
            {i > 0 && <path d="M147 102 246 147 350 102 250 58Z" stroke="#97c1ed" strokeDasharray="3 5" />}
            {!i && (
              <g>
                {edges.map(([a, b], j) => (
                  <path
                    key={j}
                    d={`M${points[a].join(' ')}L${points[b].join(' ')}`}
                    stroke={`url(#${id}edge)`}
                    className="prism-edge"
                    pathLength={1}
                    strokeWidth="1.6"
                  />
                ))}
                {points.slice(0, visible).map(([x, y], i) => (
                  <g key={i} transform={`translate(${x} ${y})`}>
                    <path d="M-10 0 0-5 10 0 0 5Z" fill="#121f3e" stroke="#b9f978" />
                    <path d="M0 0v-13" stroke="#c9f695" />
                    <path d="M-6-15 0-18 6-15 0-12Z" fill="#efffd1" />
                    <path d="M-6-15v5l6 3v-5Z" fill="#b4e572" />
                    <path d="M6-15v5l-6 3v-5Z" fill="#86b958" />
                  </g>
                ))}
              </g>
            )}
          </g>
        ))}
      </g>
    </svg>
  )
}

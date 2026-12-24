import { useState, useEffect } from 'react'
import { Pause, Play, RotateCcw, StepForward } from 'lucide-react'
import type { Data, Run } from './data.ts'

// Four miniature line drawings share a baseline, a folded edge and the same ink.
export function Emblem({ n }: { n: number }) {
  return (
    <svg
      viewBox="0 0 64 56"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 46h54M11 50h25m3 0h4" opacity=".36" />
      {n === 0 && (
        <>
          <path d="M10 37V15l18-8 18 8v20L28 44z" className="paper" />
          <path d="m10 15 18 8 18-8m-18 8v21M13 30l6 3m-6 1 6 3" />
          <path className="foil" d="m19 11 18 8v9l5-2v-9L24 9z" />
          <path d="M39 36h16l-4-4m4 4-4 4" strokeWidth="2.4" />
        </>
      )}
      {n === 1 && (
        <>
          <path className="paper" d="M14 33V14q0-5 6-5h28q5 0 5 5v16q0 5-5 5H30l-10 7v-7h-2q-4 0-4-2z" />
          <path d="M24 18h19m-19 5h11m-11 5h6" />
          <path className="foil" d="M42 26a9 9 0 1 0 .1 0z" />
          <path d="m38 35 3 3 5-6" />
        </>
      )}
      {n === 2 && (
        <>
          <path className="paper" d="M12 45V7l4 3 4-3 4 3 4-3 4 3 4-3 4 3v35z" />
          <path d="M18 18h16m-16 5h8m-8 6h14m-14 5h9" />
          <path className="foil" d="M32 29a11 11 0 1 0 22 0 11 11 0 1 0-22 0z" />
          <path d="m39 24 4 5 4-5m-4 5v6m-4-6h8m-8 3h8" />
        </>
      )}
      {n === 3 && (
        <>
          <path d="M12 42V30h8v12zm14 0V22h8v20z" className="paper" />
          <path className="foil" d="M40 42V15h8v27z" />
          <path d="M8 25 25 14l9 1 13-9M40 6h7v6M7 42h48" strokeWidth="2.1" />
        </>
      )}
    </svg>
  )
}
const keys = ['logistics', 'care', 'finance', 'ops']
const names = ['仓配履约', '客服售后', '财务复核', '运营总助']
const kinds = ['Shipment', 'Approval', 'Period', 'Baseline']
export function Journey({
  r,
  d,
  onFocus,
  onStep,
}: {
  r?: Run
  d: Data
  onFocus?: (kind: string) => void
  onStep?: (i: number | null, obj?: string) => void
}) {
  const [cursor, set] = useState<number | null>(null),
    [playing, play] = useState(false)
  const rows = r?.steps ?? []
  const last = rows.length - 1
  const shown = rows[cursor ?? last]
  const done = r?.state === 'accepted' && !r.invalid
  const index = keys.indexOf(shown?.role || 'logistics')
  useEffect(() => {
    if (!playing) return
    if (cursor === null || cursor >= last) {
      play(false)
      return
    }
    const timer = setTimeout(() => set(cursor + 1), 1100)
    return () => clearTimeout(timer)
  }, [cursor, playing, last])
  useEffect(() => {
    onStep?.(cursor, cursor === null ? undefined : shown?.object_id || rows[cursor - 1]?.object_id)
  }, [cursor, shown?.object_id])
  const label =
    shown?.step === 'deliver' ? '交付签收' : d.integration?.steps.find((t) => t.code === shown?.step)?.name
  const available = r && !r.invalid && last >= 0
  return (
    <div className={'journey' + (available ? ' traversed' : '')} aria-label="四岗办理轨迹">
      <div className="journeyTitle">
        <small>
          {cursor !== null
            ? '回放 ' + (cursor + 1) + ' / ' + rows.length
            : r?.entry === 'agent'
              ? 'Agent · 办理轨迹'
              : r?.entry === 'native'
                ? '智脉原生 · 办理轨迹'
                : '办理轨迹'}
        </small>
        <strong key={cursor} title={label}>
          {available ? label || '待发起' : '四岗协作'}
        </strong>
        <div className="deck">
          <button
            title={playing ? '暂停回放' : '回放实际办理记录'}
            disabled={!available}
            onClick={() => {
              if (playing) play(false)
              else {
                if (cursor === null || cursor === last) set(0)
                play(true)
              }
            }}
          >
            {playing ? <Pause size={12} /> : <Play size={12} />}
            {playing ? '暂停' : '回放'}
          </button>
          <button
            disabled={!available}
            aria-label="下一步记录"
            onClick={() => {
              play(false)
              set(cursor === null || cursor >= last ? 0 : cursor + 1)
            }}
          >
            <StepForward size={13} />
          </button>
          {cursor !== null && (
            <button
              aria-label="回到最新记录"
              onClick={() => {
                play(false)
                set(null)
              }}
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>
      <div className="lineup">
        <div className="track">
          <div className="travelled" style={{ transform: 'scaleX(' + Math.max(0.02, index / 3) + ')' }} />
        </div>
        {available && (
          <span className="cursor" style={{ transform: 'translateX(' + Math.max(0, index) * 100 + '%)' }} />
        )}
        {keys.map((role, i) => {
          const was = available && rows.slice(0, (cursor ?? last) + 1).some((t) => t.role === role)
          return (
            <button
              key={role}
              aria-label={names[i] + '办理记录'}
              className={(was ? 'visited ' : '') + (available && i === index ? 'here' : '')}
              disabled={!onFocus && !was}
              onClick={() => {
                play(false)
                const start = rows.findIndex((t) => t.role === role)
                if (start !== -1 && available) set(start)
                if (!available || start === -1) onFocus?.(kinds[i])
              }}
            >
              <Emblem n={i} />
              <span>
                {names[i]}
                <small>
                  {was
                    ? i === index
                      ? done && cursor === null
                        ? '已签收'
                        : shown?.step === 'deliver'
                          ? '签收'
                          : shown?.step
                      : '已交接'
                    : !available
                      ? ['物流包裹', '退款核准', '商品毛利', '经营基线'][i]
                      : '未到达'}
                </small>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

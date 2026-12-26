import { useEffect, useState } from 'react'
import { can } from '../examples/access.ts'
import { api, type Data } from './data.ts'
import type { Assignment } from '../examples/objectives.ts'
import { usePage } from './page-list.tsx'
import { ClipboardList } from 'lucide-react'
export function PostTasks({ d }: { d: Data }) {
  const [items, set] = useState<Assignment[]>([]),
    [busy, lock] = useState(false),
    [error, warn] = useState(''),
    [feedback, tell] = useState(''),
    [edits, edit] = useState<Record<string, string>>({})
  const p = d.access.current,
    s = d.space.id
  const available = !!p.post && can(p, 'claim') && can(p, 'close')
  useEffect(() => {
    if (!available) return
    let active = true
    const load = () =>
      api('/api/objective-tasks', s, { action: 'list' })
        .then((a) => {
          if (active) {
            set(a)
            warn('')
          }
        })
        .catch((e) => {
          if (active) {
            set([])
            warn(e.message)
          }
        })
    if (!busy) void load()
    const timer = setInterval(() => {
      if (!busy && !document.hidden) void load()
    }, 45000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [s, available, busy])
  const page = usePage(items, '协作事项', (x) => x.work, 4)
  if (!available || (!items.length && !error && !feedback)) return null
  async function complete(a: Assignment, note: string) {
    lock(true)
    warn('')
    try {
      const next = await api('/api/objective-tasks', s, {
        action: 'complete',
        goal: a.goal,
        id: a.id,
        revision: a.revision,
        note,
      })
      set(next)
      tell('已交接 · ' + a.title)
    } catch (e) {
      tell((e as Error).message)
    } finally {
      lock(false)
    }
  }
  return (
    <section className="goal-work" aria-label="岗位协作">
      <h3>
        <ClipboardList size={17} />
        待我协作 · {items.length}
      </h3>
      {error && <p role="alert">{error}</p>}
      {feedback && (
        <p role="status">
          {feedback} <button onClick={() => tell('')}>关闭</button>
        </p>
      )}
      {page.controls}
      {page.rows.map((a) => {
        const key = a.id + '/' + a.revision,
          note = edits[key] ?? ''
        return (
          <details key={key}>
            <summary>
              {a.work} · {a.title}
            </summary>
            <p>{a.name}　只提交核对结果，发布需独立审核。</p>
            <div className="ws-actions">
              <input
                aria-label="岗位核对意见"
                value={note}
                placeholder="填写核对依据和结果"
                maxLength={240}
                onChange={(e) => edit({ ...edits, [key]: e.target.value })}
              />
              <button
                className="primary"
                disabled={busy || note.trim().length < 3}
                onClick={() => void complete(a, note)}
              >
                确认交接
              </button>
            </div>
          </details>
        )
      })}
    </section>
  )
}

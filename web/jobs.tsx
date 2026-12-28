import type { Turn } from '../src/config-language.ts'
import type { Pair } from '../src/response-language.ts'
import { assistantText } from './i18n/dialogue.ts'
import { language } from './i18n/locale.ts'
import { useState, useEffect, useRef } from 'react'
import {
  Bell,
  Settings2,
  ArrowUpRight,
  Clock3,
  ChevronRight,
  CheckCircle2,
  MessageCircleQuestion,
  RotateCw,
  CircleAlert,
} from 'lucide-react'
import type { Job, JobDetail as Detail } from '../src/studio-jobs.ts'
import { api } from './data.ts'
import { JobSettings } from './job-settings.tsx'
import './jobs.css'

type Summary = Pick<
  Job,
  'id' | 'title' | 'state' | 'phase' | 'plan' | 'revision' | 'question' | 'retries' | 'error'
> & { seq: string; unread: boolean; message: string; title_display?: Pair }

const status = {
  queued: '排队中',
  running: '执行中',
  waiting: '等你回答',
  failed: '需要处理',
  retrying: '等待重试',
  done: '已完成',
  superseded: '已替代',
}
const time = (date: string) => new Date(date).toLocaleTimeString(language(), { hour12: false })
const update = 'studio-jobs'
export function JobBell({ space, open }: { space: string; open: (id: string) => boolean }) {
  const [settings, configure] = useState(false)
  useEffect(() => {
    const show = () => configure(true)
    window.addEventListener('studio-settings', show)
    return () => window.removeEventListener('studio-settings', show)
  }, [])
  const [jobs, list] = useState<Summary[]>([])
  const [offline, stale] = useState(false)
  const sync = useRef<() => void>(() => {})
  const dropdown = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    let alive = true,
      version = 0
    const refresh = async () => {
      const n = ++version
      try {
        const { jobs } = await api('/api/center/jobs', space, {})
        if (!alive || version !== n) return
        list(jobs)
        stale(false)
        window.dispatchEvent(new CustomEvent(update, { detail: { space, jobs } }))
      } catch {
        if (alive && version === n) stale(true)
      }
    }
    sync.current = refresh
    const stream =
      typeof EventSource === 'undefined'
        ? null
        : new EventSource('/api/center/job-stream?space=' + encodeURIComponent(space))
    if (stream) {
      stream.onmessage = refresh
      stream.onerror = () => {
        if (alive) stale(true)
      }
    } else void refresh()
    const timer = setInterval(refresh, 15000)
    const click = (e: Event) => {
      if (dropdown.current && !dropdown.current.contains(e.target as Node)) dropdown.current.open = false
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dropdown.current?.open) {
        dropdown.current.open = false
        dropdown.current.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', click)
    document.addEventListener('keydown', escape)
    window.addEventListener('online', refresh)
    return () => {
      alive = false
      stream?.close()
      clearInterval(timer)
      document.removeEventListener('pointerdown', click)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('online', refresh)
    }
  }, [space])
  const unread = jobs.filter((j) => j.unread).length
  return (
    <>
      {settings && (
        <JobSettings
          space={space}
          close={() => {
            configure(false)
            dropdown.current?.querySelector('summary')?.focus()
          }}
        />
      )}
      <details className="job-bell" ref={dropdown}>
        <summary
          aria-label="后台任务"
          title="后台任务与通知"
          onClick={() => {
            if (!dropdown.current?.open) sync.current()
          }}
        >
          <Bell size={18} />
          <span role="status" className="job-count">
            {unread > 0 && <b aria-label={unread + ' 条未读任务通知'}>{unread}</b>}
          </span>
        </summary>
        <section>
          <h3>
            后台任务 <small>{offline ? '正在重新连接' : unread ? unread + ' 条未读' : '最近更新'}</small>
            <button
              className="job-configure"
              onClick={() => {
                if (dropdown.current) dropdown.current.open = false
                configure(true)
              }}
            >
              <Settings2 size={14} />
              通知与授权
            </button>
          </h3>
          {!jobs.length && !offline && <p>提交需求后，可以在这里查看进度和回答问题。</p>}
          {jobs.map((j) => (
            <button
              key={j.id}
              data-job={j.id}
              data-unread={j.unread}
              onClick={() => {
                if (!open(j.id)) return
                if (dropdown.current) dropdown.current.open = false
                if (j.unread)
                  void api('/api/center/job-action', space, { id: j.id, seq: j.seq, action: 'seen' }).catch(
                    () => {},
                  )
              }}
            >
              <span translate="no">{j.title_display?.[language()] ?? j.title}</span>
              <small>
                {j.state === 'queued' && j.phase !== 'interpret' ? '执行中' : status[j.state]} ·{' '}
                {assistantText(j.message, j.question?.display)}
              </small>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </section>
      </details>
    </>
  )
}

export function useJob(space: string, id: string, changed: (j: Detail) => Promise<undefined | (() => void)>) {
  const [record, show] = useState<Detail>()
  const [problem, warn] = useState('')
  const [version, request] = useState(0)
  const onChange = useRef(changed)
  onChange.current = changed
  useEffect(() => {
    warn('')
    if (!id) {
      show(undefined)
      return
    }
    let alive = true,
      seq = '',
      version = 0
    const fetchJob = async () => {
      const n = ++version
      try {
        const j: Detail = await api('/api/center/job', space, { id })
        if (!alive || n !== version) return
        if (seq !== j.events[0].seq) {
          const apply = await onChange.current(j)
          if (!alive || n !== version) return
          apply?.()
          seq = j.events[0].seq
        }
        show(j)
        warn('')
      } catch (e) {
        if (alive && n === version) warn((e as Error).message)
      }
    }
    const refresh = (e: Event) => {
      const detail = (e as CustomEvent<{ space: string; jobs: Summary[] }>).detail
      if (detail.space === space && detail.jobs.find((j) => j.id === id)?.seq !== seq) void fetchJob()
    }
    window.addEventListener(update, refresh)
    void fetchJob()
    return () => {
      alive = false
      window.removeEventListener(update, refresh)
    }
  }, [space, id, version])
  return { job: record?.id === id ? record : undefined, problem, refresh: () => request((n) => n + 1) }
}
export function Progress({
  job,
  act,
  busy,
  disposition,
  turns,
}: {
  turns?: Turn[]
  job: Detail
  disposition?: string
  act: (data: object) => void
  busy: boolean
}) {
  const [answers, reply] = useState<string[]>([])
  const q = job.question
  const current = job.events[0]
  const complete = job.state === 'done'
  const failed = job.state === 'failed'
  const Icon = complete ? CheckCircle2 : failed ? CircleAlert : q ? MessageCircleQuestion : Clock3
  const submit = (action: string) =>
    act({ id: job.id, seq: current.seq, action, ...(action === 'answer' ? { answers } : {}) })
  return (
    <section className="job-track" data-job-state={job.state}>
      <div role="status">
        <Icon size={20} />
        <div>
          <strong>
            {complete && disposition
              ? '验证完成 · ' + disposition
              : complete || job.state === 'running' || job.state === 'queued'
                ? current.message
                : status[job.state]}
          </strong>
          {!complete && (
            <p>
              {q
                ? q.kind === 'clarify'
                  ? '请在需求对话中补充信息。'
                  : assistantText(q.message, q.display)
                : failed || job.state === 'retrying'
                  ? current.message
                  : '可以关闭页面，完成后会在「后台任务」中通知你。'}
            </p>
          )}
        </div>
      </div>
      {q?.prompts?.map((prompt, i) => (
        <label key={i}>
          {prompt}
          <textarea
            disabled={busy}
            maxLength={600}
            value={answers[i] ?? ''}
            onChange={(e) => {
              const a = answers.slice()
              a[i] = e.target.value
              reply(a)
            }}
          />
        </label>
      ))}
      {q?.kind === 'confirm' && (
        <button className="primary" disabled={busy} onClick={() => submit('confirm')}>
          确认并继续
          <ChevronRight size={15} />
        </button>
      )}
      {q?.kind === 'graph' && (
        <button
          className="primary"
          disabled={busy || !q.prompts?.every((_, i) => answers[i]?.trim())}
          onClick={() => submit('answer')}
        >
          提交答复
        </button>
      )}
      {failed && (
        <button disabled={busy} onClick={() => submit('retry')}>
          <RotateCw size={15} />
          重试本步
        </button>
      )}
      <details>
        <summary>执行记录{job.retries ? ' · 自动重试 ' + job.retries + ' 次' : ''}</summary>
        {job.events.map((t) => (
          <div key={t.seq}>
            <time>{time(t.created_at)}</time>
            {assistantText(
              t.message,
              q?.message === t.message
                ? q.display
                : turns?.find((turn) => turn.who === 'assistant' && turn.text === t.message)?.display,
            )}
          </div>
        ))}
      </details>
    </section>
  )
}

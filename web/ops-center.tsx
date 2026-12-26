import { usePage } from './page-list.tsx'
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  BellRing,
  Check,
  ChevronRight,
  CircleCheck,
  Database,
  FlaskConical,
  Globe,
  History,
  RefreshCw,
  Settings2,
  Table2,
  TriangleAlert,
  X,
} from 'lucide-react'
import type { Data } from './data.ts'
import { useUnsaved } from './edit-guard.ts'
import { feedKinds } from '../examples/feeds.ts'
import {
  filters,
  health,
  nextStep,
  outcomes,
  request,
  short,
  stage,
  time,
  triggers,
  type Alert,
  type Board,
  type Details,
  type Feed,
  type Outcome,
} from './ops-data.ts'
import { CaseReview } from './ops-cases.tsx'
import './ops-center.css'

const stable = (error: unknown) => (error instanceof Error ? error.message : '请求失败，请刷新')
const checkBadge = 'studio-alerts'
export function OpsBadge({space}:{space:string}) {
  const [count, set] = useState(0)
  useEffect(() => {
    let unmounted = false
    const read = () => {
      if (!document.hidden)
        void request(space,'badge')
          .then((v) => {
            if (!unmounted) set(v.active)
          })
          .catch(() => {})
    }
    read()
    const timer = setInterval(read, 30000)
    window.addEventListener(checkBadge, read)
    return () => {
      unmounted = true
      clearInterval(timer)
      window.removeEventListener(checkBadge, read)
    }
  }, [space])
  return count ? <b aria-label={'未闭环 ' + count + ' 条'}>{count}</b> : null
}
const icons = { api: Globe, postgres: Database, feishu: Table2 }
type Confirmation = {
  feed: Feed
  mode: 'drill' | 'compensate' | 'replay'
  alert?: Alert
  ids?: string[]
  requestKey: string
}
const labels = { drill: '演练故障', compensate: '人工补偿', replay: '批量重验与重算' }
function Approval({
  action,
  busy,
  close,
  commit,
}: {
  action: Confirmation
  busy: boolean
  close: () => void
  commit: (note: string) => void
}) {
  const ref = useRef<HTMLDialogElement>(null),
    [note, write] = useState('')
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="op-dialog"
      aria-labelledby="op-confirm"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <header>
        <h3 id="op-confirm">{labels[action.mode]}</h3>
        <button aria-label="取消操作" disabled={busy} onClick={close}>
          <X size={17} />
        </button>
      </header>
      <form
        className="inner"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && note.trim().length >= 5) commit(note.trim().replace(/\r?\n/g, ' '))
        }}
      >
        <strong>
          {action.feed.node}　{action.feed.title}
        </strong>
        <p>
          {action.mode === 'drill'
            ? '仅本机演练。用一次空结果查询触发失败告警，恢复前暂停该连接的验真。已保存的查询条件和原始数据保持不变。'
            : action.mode === 'compensate'
              ? '按保存的配置重新读取完整台账。暂停的连接将恢复同步。读取成功后再复核受影响案件。'
              : '将对选中的 ' +
                action.ids!.length +
                ' 个案件复核原件、审批与智脉签收，按各案发布配置重算。结果独立存档，不重复付款、签收或覆盖原案。'}
        </p>
        <label>
          操作原因
          <textarea
            required
            aria-label="操作原因"
            value={note}
            onChange={(e) => write(e.target.value)}
            maxLength={200}
            rows={3}
            placeholder="请填写操作依据，至少 5 个字"
          />
        </label>
        <div className="op-line end">
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || note.trim().length < 5 || /\p{C}/u.test(note.trim().replace(/\r?\n/g, ' '))}
          >
            {busy ? '正在处理…' : '确认' + labels[action.mode]}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export function OpsCenter({
  d,
  manage,
  dispatch,
  initialAlert,
}: {
  initialAlert: string
  d: Data
  manage: () => void
  dispatch: () => void
}) {
  const owner = d.actor.role === 'owner'
  const [board, set] = useState<Board>(),
    [detail, show] = useState<Details>(),
    [selected, pick] = useState(initialAlert),
    [auto, watch] = useState(true)
  const [range, period] = useState(60),
    [tab, view] = useState('alerts'),
    [feed, scope] = useState(''),
    [filter, choose] = useState('all')
  const [pages, flip] = useState<string[]>([]),
    [busy, lock] = useState(false),
    [error, warn] = useState(''),
    [info, say] = useState('')
  const [action, ask] = useState<Confirmation>(),
    [loading, load] = useState(false)
  const seq = useRef(0),
    panel = useRef<HTMLDivElement>(null)
  const active = board?.alerts.filter((a) => !a.closed_at) ?? []
  const focus = board?.alerts.find((a) => a.id === selected) ?? board?.alerts[0]
  const find = (id: string) => board!.feeds.find((f) => f.id === id)!
  const event = focus && detail?.event.id === focus.id && detail.event.rev === focus.rev ? detail : undefined
  useUnsaved(busy || !!action)
  const refresh = async (visible = false, preferred = selected) => {
    const version = ++seq.current
    if (visible) load(true)
    try {
      const data: Board = await request(d.space.id,'overview', {
        window: range,
        filter,
        feed: feed || undefined,
        before: pages.at(-1),
        alert: preferred || undefined,
      })
      const target = data.alerts.find((t) => t.id === preferred) ?? data.alerts[0]
      const items: Details | undefined =
        target && tab === 'alerts' ? await request(d.space.id,'detail', { alert: target.id }) : undefined
      if (version === seq.current) {
        set(data)
        show(items)
        warn('')
      }
    } catch (e) {
      if (version === seq.current) warn(stable(e))
    } finally {
      if (version === seq.current) load(false)
    }
  }
  useEffect(() => {
    if (busy || action) return
    void refresh(!board)
    const poll = () => {
      if (auto && !document.hidden) void refresh()
    }
    const timer = setInterval(poll, 15000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      seq.current++
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [range, feed, filter, pages, tab, selected, auto, busy, action])
  const act = async (mode: string, payload: object) => {
    if (busy) return
    seq.current++
    lock(true)
    warn('')
    say('')
    try {
      const res = await request(d.space.id,mode, payload)
      if (mode === 'replay') {
        const good = res.results.filter((x: Outcome) => x.state === 'verified').length
        say(
          '已重验 ' +
            res.results.length +
            ' 案，其中 ' +
            good +
            ' 案重算一致，' +
            (res.results.length - good) +
            ' 案仍需处理。',
        )
      } else if (mode === 'drill') {
        pick(res.alert)
        view('alerts')
        say('已通过空结果演练触发告警。')
      } else
        say(
          mode === 'ack'
            ? '已认领告警。'
            : res.failed
              ? '补偿未成功，已保留故障和原批次。'
              : '补偿同步成功，共 ' + res.count + ' 行。' + (res.changed ? '已切换批次。' : '沿用原批次。'),
        )
      window.dispatchEvent(new Event(checkBadge))
    } catch (e) {
      say('操作未完成 · ' + stable(e))
    } finally {
      lock(false)
      ask(undefined)
    }
  }
  const confirm = (operation: Confirmation, note: string) => {
    const { mode, feed, alert, ids, requestKey } = operation
    const data =
      mode === 'drill'
        ? { feed: feed.id }
        : {
            alert: alert!.id,
            rev: alert!.rev,
            ...(mode === 'replay' ? { ids, requestKey, batch: feed.batch } : {}),
          }
    void act(mode, { ...data, reason: note })
  }
  const locate = (page: string, id = '') => {
    view(page)
    if (page === 'alerts') pick(id)
    else {
      scope(id)
      choose('all')
      flip([])
    }
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' }))
  }
  const streams = usePage(
    board?.feeds ?? [],
    '同步连接',
    (f) => [f.title, f.node, feedKinds[f.kind], health(f)].join(' '),
    8,
  )
  if (!board)
    return (
      <div className="op">
        <h1>同步运维中心</h1>
        <p role="status">{error || '正在读取连接状态…'}</p>
        {error && <button onClick={() => void refresh(true)}>重试</button>}
      </div>
    )
  const { feeds, buckets, logs, alerts } = board
  const ok = buckets.reduce((v, b) => v + b.ok, 0),
    bad = buckets.reduce((v, b) => v + b.failed, 0)
  const total = ok + bad,
    pending = active.reduce((v, a) => v + a.pending, 0)
  const mark = focus && find(focus.feed)
  return (
    <div className="op">
      <div className="op-line between op-title">
        <div>
          <h1>同步运维中心</h1>
          <span>
            皓湖电商 · {feeds.length} 个验真数据源　{owner ? '' : '只读 · '}更新于 {time(board.asof)}
          </span>
        </div>
        <div className="op-line">
          <label className="op-auto">
            <input type="checkbox" checked={auto} onChange={(e) => watch(e.target.checked)} />每 15 秒刷新
          </label>
          <button disabled={busy || loading} onClick={() => void refresh(true)}>
            <RefreshCw size={15} />
            刷新
          </button>
          <button disabled={busy} onClick={dispatch}>
            通知与工单
          </button>
          <button disabled={busy} onClick={manage}>
            <Settings2 size={15} />
            管理连接
          </button>
        </div>
      </div>
      {error && (
        <div role="alert" className="op-note danger">
          暂时无法更新 · {error}
        </div>
      )}
      {info && (
        <div role="status" className="op-note">
          <span>{info}</span>
          <button onClick={() => say('')} aria-label="关闭提示">
            <X size={14} />
          </button>
        </div>
      )}
      {!feeds.length ? (
        <div className="op-empty">
          <Activity />
          <h2>还没有验真连接</h2>
          <p>先配置一条数据源并完成首次同步，即可查看运行情况。</p>
          <button className="primary" onClick={manage}>
            打开验真数据源
          </button>
        </div>
      ) : (
        <>
          <section className="op-watch" aria-label="同步健康度">
            <div className="op-metrics">
              <div>
                <span>同步成功率</span>
                <strong>{total ? ((100 * ok) / total).toFixed(1) + '%' : '—'}</strong>
              </div>
              <button onClick={() => locate('logs')}>
                <span>同步次数</span>
                <strong>{total}</strong>
              </button>
              <button
                data-bad={bad > 0}
                onClick={() => {
                  locate('logs')
                  choose('failed')
                }}
              >
                <span>同步失败</span>
                <strong>{bad}</strong>
              </button>
              <button data-bad={active.length > 0} onClick={() => locate('alerts')}>
                <span>未闭环告警</span>
                <strong>{active.length}</strong>
              </button>
              <button
                data-wait={pending > 0}
                onClick={() => locate('alerts', active.find((a) => a.pending)?.id)}
              >
                <span>待重验案次</span>
                <strong>{pending}</strong>
              </button>
              <select aria-label="同步统计周期" value={range} onChange={(e) => period(Number(e.target.value))}>
                <option value="60">近 1 小时</option>
                <option value="1440">近 24 小时</option>
              </select>
            </div>
            {streams.controls}
            <div className="op-axis">
              <b>数据源</b>
              <span>状态</span>
              <div className="op-line between">
                <span>{range === 60 ? '1 小时前' : '24 小时前'}</span>
                <div className="op-key">
                  <i />
                  成功
                  <i />
                  失败
                  <i />
                  无同步
                </div>
                <span>现在</span>
              </div>
              <span>同步计划</span>
              <span>操作</span>
            </div>
            {streams.rows.map((f) => {
              const Icon = icons[f.kind],
                alert = active.find((a) => a.feed === f.id),
                series = buckets.filter((b) => b.feed === f.id)
              return (
                <div key={f.id} className="op-stream" data-node={f.node}>
                  <div className="op-name">
                    <Icon size={19} />
                    <div>
                      <b>{f.title}</b>
                      <small>
                        {f.node} · {feedKinds[f.kind]} · {f.count} 行
                      </small>
                    </div>
                  </div>
                  <span className="op-tag" data-state={health(f)}>
                    {health(f)}
                  </span>
                  <button
                    type="button"
                    className="op-signal"
                    aria-label={f.node + ' 同步时间线，查看日志'}
                    onClick={() => locate('logs', f.id)}
                  >
                    {Array.from({ length: 60 }, (_, i) => {
                      const b = series.find((t) => t.slot === i)
                      const at = new Date(Date.parse(board.start) + i * range * 1000)
                      return (
                        <i
                          key={i}
                          className={b?.failed ? 'bad' : b?.ok ? 'good' : ''}
                          title={
                            time(at.toISOString(), true) +
                            ' · ' +
                            (b ? '成功 ' + b.ok + '，失败 ' + b.failed + '，自动重试 ' + b.retries : '无同步')
                          }
                        />
                      )
                    })}
                  </button>
                  <div className="op-next">
                    <b>{nextStep(f)}</b>
                    <small>上次成功 {time(f.last_success)}</small>
                  </div>
                  <div className="op-line">
                    <button
                      className="op-action"
                      onClick={() => (alert ? locate('alerts', alert.id) : locate('logs', f.id))}
                    >
                      {alert ? '处置告警' : '查看日志'}
                    </button>
                    {owner && f.demo && !alert && (
                      <button
                        className="op-lab"
                        title="用一次空结果查询触发演练告警"
                        aria-label={f.node + ' 演练故障'}
                        disabled={busy || health(f) !== '正常'}
                        onClick={() => ask({ mode: 'drill', feed: f, requestKey: crypto.randomUUID() })}
                      >
                        <FlaskConical size={15} />
                        演练
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </section>
          <div className="op-tabs" ref={panel}>
            <button aria-pressed={tab === 'alerts'} onClick={() => view('alerts')}>
              <BellRing size={17} />
              告警与补偿 {active.length > 0 && <em>{active.length}</em>}
            </button>
            <button aria-pressed={tab === 'logs'} onClick={() => view('logs')}>
              <History size={17} />
              同步日志
            </button>
          </div>
          {tab === 'logs' ? (
            <>
              <div className="op-line between op-tools">
                <div className="op-line">
                  <select
                    aria-label="日志数据源"
                    value={feed}
                    onChange={(e) => {
                      scope(e.target.value)
                      flip([])
                    }}
                  >
                    <option value="">全部数据源</option>
                    {feeds.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.node} · {f.title}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="日志类型"
                    value={filter}
                    onChange={(e) => {
                      choose(e.target.value)
                      flip([])
                    }}
                  >
                    {Object.entries(filters).map(([k, t]) => (
                      <option key={k} value={k}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <small>全部时间 · 按发生时间倒序</small>
              </div>
              <div className="op-logs">
                {logs.map((l) => (
                  <div key={l.id} className="op-log">
                    <div>
                      <b>{time(l.created_at, true)}</b>
                      <small>
                        {find(l.feed).node} · {find(l.feed).title}
                      </small>
                    </div>
                    <div>
                      <b>
                        {triggers[l.trigger_kind]}
                        {l.retry_no ? ' #' + l.retry_no : ''}
                      </b>
                      <small>{l.actor}</small>
                    </div>
                    <div>
                      <span className="op-tag" data-state={outcomes[l.result]}>
                        {outcomes[l.result]}
                      </span>
                      <small>
                        {l.elapsed_ms === null ? '' : l.elapsed_ms + ' ms'}
                        {l.count !== null ? ' · ' + l.count + ' 行' : ''}
                      </small>
                    </div>
                    <div>
                      {l.message}
                      <small>
                        {l.batch && '批次 ' + short(l.batch)}
                        {l.retry_at && '计划重查 ' + time(l.retry_at, true)}
                        {l.note && '　' + l.note}
                      </small>
                    </div>
                    {l.alert && (
                      <button className="op-action" onClick={() => locate('alerts', l.alert!)}>
                        关联告警
                        <ArrowUpRight size={14} />
                      </button>
                    )}
                  </div>
                ))}
                {!logs.length && <div className="op-empty">没有符合条件的日志</div>}
              </div>
              <div className="op-line end op-tools">
                <button disabled={!pages.length} onClick={() => flip(pages.slice(0, -1))}>
                  上一页
                </button>
                第 {pages.length + 1} 页
                <button disabled={!board.more} onClick={() => flip([...pages, logs.at(-1)!.id])}>
                  下一页
                </button>
              </div>
            </>
          ) : !focus || !mark ? (
            <div className="op-empty">
              <CircleCheck />
              <h2>暂无告警</h2>
              <p>来源同步失败、数据过期或已签发的记录发生变化时，相关案件会显示在这里。</p>
              <button onClick={() => view('logs')}>查看同步日志</button>
            </div>
          ) : (
            <div className="op-split">
              <aside aria-label="告警列表">
                {alerts.map((a) => (
                  <button key={a.id} aria-pressed={focus.id === a.id} onClick={() => pick(a.id)}>
                    <span className="op-line between">
                      <span className="op-tag" data-state={stage(a)}>
                        {stage(a)}
                      </span>
                      {time(a.opened_at, true)}
                    </span>
                    <b>
                      {find(a.feed).node} · {find(a.feed).title}
                    </b>
                    <span className="op-line between">
                      {a.kind === 'changed' ? '台账变更' : a.kind === 'expired' ? '来源过期' : '同步失败'} ·{' '}
                      {a.total} 案<ChevronRight size={14} />
                    </span>
                  </button>
                ))}
              </aside>
              <section className="op-event" aria-label="告警详情">
                <div className="op-line between">
                  <h2>{mark.title}</h2>
                  <div className="op-line">
                    <button className="op-action" onClick={() => locate('logs', mark.id)}>
                      同步日志
                      <ArrowUpRight size={14} />
                    </button>
                    {owner && !focus.closed_at && !focus.acknowledged_at && (
                      <button
                        disabled={busy}
                        onClick={() => void act('ack', { alert: focus.id, rev: focus.rev })}
                      >
                        认领告警
                      </button>
                    )}
                    {owner && !focus.recovered_at && (
                      <button
                        className="primary"
                        disabled={busy || mark.syncing}
                        onClick={() =>
                          ask({ feed: mark, alert: focus, mode: 'compensate', requestKey: crypto.randomUUID() })
                        }
                      >
                        人工补偿
                      </button>
                    )}
                  </div>
                </div>
                <p className="op-msg">
                  <TriangleAlert size={15} />
                  {focus.message}　{focus.attempts > 0 && '累计失败 ' + focus.attempts + ' 次'}
                </p>
                <div className="op-steps">
                  {[
                    ['告警触发', focus.opened_at],
                    ['来源恢复', focus.recovered_at],
                    ['复核完成', focus.closed_at],
                  ].map(([label, t], i) => (
                    <div key={label} data-done={!!t}>
                      <span>{t ? <Check size={14} /> : i + 1}</span>
                      <div>
                        {label}
                        <small>
                          {t ? time(t, true) : i === 1 ? nextStep(mark) : '待重验 ' + focus.pending + ' 案'}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="op-by">
                  {focus.acknowledged_at
                    ? '已由 ' + focus.acknowledged_by + ' 于 ' + time(focus.acknowledged_at, true) + ' 认领'
                    : focus.closed_at
                      ? '已自动关闭'
                      : '尚未认领'}
                  　·　
                  {mark.failure === 'pause'
                    ? '失败后暂停'
                    : mark.failure === 'retry'
                      ? '自动重试 1 / 5 / 15 分钟'
                      : '等待下次同步'}
                  {!focus.recovered_at && mark.failures > 0 && mark.failure === 'retry' && mark.failures <= 3
                    ? ' · 第 ' + mark.failures + ' 次重试 ' + time(mark.next_at)
                    : ''}
                </div>
                {event ? (
                  <CaseReview
                    key={focus.id + '-' + focus.rev}
                    value={event}
                    alert={focus}
                    owner={owner}
                    enabled={!!d.integration?.online && !busy && health(mark) === '正常'}
                    run={(ids) =>
                      ask({ mode: 'replay', feed: mark, alert: focus, ids, requestKey: crypto.randomUUID() })
                    }
                  />
                ) : (
                  <p>正在读取案卷…</p>
                )}
              </section>
            </div>
          )}
        </>
      )}
      {action && (
        <Approval
          action={action}
          busy={busy}
          close={() => ask(undefined)}
          commit={(note) => void confirm(action, note)}
        />
      )}
    </div>
  )
}

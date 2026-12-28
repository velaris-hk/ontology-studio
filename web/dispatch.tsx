import { count, language } from './i18n/locale.ts'
import { useState, useEffect, useCallback, useRef } from 'react'
import { Check, ChevronRight, RefreshCw, ArrowRight, Clock3, Inbox } from 'lucide-react'
import { dispatchEntries, dispatchRoles, causes, moments } from '../examples/dispatch.ts'
import { type Data, api } from './data.ts'
import { useUnsaved, confirmDiscard } from './edit-guard.ts'
import { serial, stamp, type DispatchBoard, type Trail, type Controls } from './dispatch-data.ts'
import { Channels, DeliveryLog } from './dispatch-channels.tsx'
import { PolicyEditor } from './dispatch-policy.tsx'
import './dispatch.css'

const panes = ['异常工单', '通知渠道', '分派策略', '投递日志']
const statuses = { open: '待接单', working: '处理中', closed: '已结单' }

function Queue({
  d,
  ops,
  setup,
  board,
  save,
  edit,
  discard,
  busy,
}: Controls & { d: Data; ops: (alert: string) => void; setup: () => void }) {
  const [id, select] = useState(sessionStorage.getItem('dispatchSelection') ?? ''),
    [state, filter] = useState(''),
    [entry, route] = useState('')
  const [draft, update] = useState<{ ticket: string; revision: number; note: string; target: string }>()
  const [trail, trace] = useState<Trail>(),
    [error, warn] = useState('')
  const { actor } = d
  const names = d.integration
    ? Object.fromEntries(d.integration.roster.map((r) => [r.role, r.alias ?? r.title]))
    : dispatchRoles
  const tickets = board.tickets.filter((t) => (!entry || t.entry === entry) && (!state || t.status === state))
  const t = tickets.find((k) => id === k.id) ?? tickets[0]
  const stale = !!draft && (draft.ticket !== t?.id || draft.revision !== t?.revision)
  const { note, target } = draft ?? { note: '', target: '' }
  function setDraft(text: string, role: string) {
    select(t.id)
    const dirty = !!(text || role)
    update(dirty ? { ticket: t.id, revision: t.revision, note: text, target: role } : undefined)
    edit(dirty)
  }
  useEffect(() => {
    if (t && !id) select(t.id)
  }, [id, t?.id])
  const choose = (v: string) => {
    select(v)
    sessionStorage.setItem('dispatchSelection', v)
    update(undefined)
    edit(false)
  }
  useEffect(() => {
    trace(undefined)
    warn('')
    if (!t) return
    let active = true
    api('/api/dispatch/detail', d.space.id, { id: t.id })
      .then((data) => {
        if (active) trace(data)
      })
      .catch((e) => {
        if (active) warn(e.message)
      })
    return () => {
      active = false
    }
  }, [t?.id, t?.revision, t?.reminders, d.space.id])
  const member = d.integration?.roster.find((r) => r.role === t?.handler)
  const can =
    t &&
    (t.entry === 'native' ? actor.post === t.handler : actor.role === 'owner') &&
    (t.entry !== 'agent' || (t.escalated ? member?.agentEscalate : member?.agentHandle))
  const transfer =
    d.access.current.actions.includes('transfer') &&
    t &&
    (t.entry === 'local' || (t.entry === 'native' ? member?.transfer : member?.agentTransfer))
  const act = async (action: string) => {
    if (stale || !draft) return
    if (
      await save(
        'move',
        {
          action,
          ticket: draft.ticket,
          revision: draft.revision,
          note,
          to: action === 'transfer' ? target : undefined,
        },
        '工单已更新',
      )
    )
      choose(t.id)
  }
  const ready = !!t?.verified_at && trail?.fresh
  return (
    <>
      <div className="ds-between">
        <div className="ds-row">
          <select
            aria-label="筛选办理入口"
            value={entry}
            onChange={(e) => {
              if (discard()) {
                choose('')
                route(e.target.value)
              }
            }}
          >
            {Object.entries(dispatchEntries).map(([key, name]) => (
              <option key={key} value={key === 'all' ? '' : key}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="工单状态"
            value={state}
            onChange={(e) => {
              if (discard()) {
                choose('')
                filter(e.target.value)
              }
            }}
          >
            <option value="">全部状态</option>
            {Object.entries(statuses).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <p>
          {actor.post ? '仅显示分派给本岗位的原生工单' : '同一来源按办理入口分别建单'} ·{' '}
          {language() === 'en' ? count(tickets.length, 'ticket') : `共 ${tickets.length} 张`}
        </p>
      </div>
      {stale && (
        <div role="alert" className="ds-between ds-warning">
          原工单已变更，办理说明已保留，请核对后重新选择。<span>{note}</span>
          <button
            onClick={() => {
              if (discard()) choose(t?.id ?? '')
            }}
          >
            放弃草稿并重选
          </button>
        </div>
      )}
      {!t ? (
        <div className="ds-panel ds-empty">
          <Inbox size={29} />
          <h2>{board.tickets.length ? '当前筛选下没有工单' : '暂无异常工单'}</h2>
          {actor.role === 'owner' &&
            (!board.policies.length ? (
              <>
                <p>先添加通知渠道、发布分派策略，再到同步运维中演练来源异常。</p>
                <button onClick={setup}>
                  配置通知与分派 <ArrowRight size={15} />
                </button>
              </>
            ) : (
              <button onClick={() => ops('')}>前往同步运维</button>
            ))}
        </div>
      ) : (
        <div className="ds-split">
          <div className="ds-panel ds-list">
            {tickets.map((k) => (
              <button
                type="button"
                className="ds-item"
                key={k.id}
                aria-pressed={t.id === k.id}
                onClick={() => {
                  if (discard()) choose(k.id)
                }}
              >
                <small>
                  {serial(k)} · {dispatchEntries[k.entry]}
                  <span className={'ds-tag ' + k.status}>{statuses[k.status]}</span>
                </small>
                <strong>
                  {k.node} · {k.subject}
                </strong>
                <small>
                  {names[k.handler] ?? k.handler} · {k.severity} · {k.total} 案
                </small>
              </button>
            ))}
          </div>
          <div className="ds-panel" key={t.id}>
            <div className="ds-between">
              <h2>
                {serial(t)} · {t.subject}
              </h2>
              <span className={'ds-tag ' + t.status}>{statuses[t.status]}</span>
            </div>
            <p>
              {t.node} · {t.title} · {causes[t.kind]} · {dispatchEntries[t.entry]} · 策略 V{t.version}
              {t.org_version ? ' · 组织 V' + t.org_version : ''}
            </p>
            {t.blocked_reason && <p role="alert">{t.blocked_reason}</p>}
            <div className="ds-flow">
              {[
                '建单',
                t.status === 'open' ? '待接单' : '已接单',
                '来源恢复',
                '重验 ' + t.total + ' 案',
                '结单',
              ].map((step, i) => (
                <div
                  key={step}
                  className={
                    [true, t.status !== 'open', t.recovered_at, t.verified_at, t.status === 'closed'][i]
                      ? 'done'
                      : ''
                  }
                >
                  {i > 0 && <ChevronRight size={14} />}
                  <span>
                    <Check size={13} />
                  </span>
                  {step}
                </div>
              ))}
            </div>
            <div className="ds-between">
              <h3>
                {names[t.handler] ?? t.handler} · {t.severity}
              </h3>
              <small>
                已催办 {t.reminders} 次 · 已升级 {t.tier} 次
              </small>
            </div>
            {(t.remind_at || t.escalate_at) && (
              <p className="ds-row">
                <Clock3 size={14} />
                {t.remind_at && '下次催办 ' + stamp(t.remind_at)}{' '}
                {t.escalate_at && '升级 ' + stamp(t.escalate_at)}
              </p>
            )}
            {t.status !== 'closed' && (
              <div className="ds-action">
                {!ready && <p>须先在同步运维中恢复来源并完成所有受影响案件的重验，才能结单。</p>}
                {stale ? null : !can ? (
                  <p>
                    {t.entry === 'native'
                      ? '请在顶部切换至' +
                        (dispatchRoles[t.handler]?.slice(0, -1) ?? names[t.handler] ?? t.handler) +
                        '复核员办理。'
                      : t.entry === 'agent' && actor.role === 'owner'
                        ? '请核对 Agent 的岗位绑定与当前工作台授权。'
                        : '请由建模管理员发起办理。'}
                  </p>
                ) : (
                  <>
                    <label>
                      办理说明
                      <input
                        maxLength={200}
                        minLength={3}
                        placeholder="填写处理依据或转派原因，至少 3 个字"
                        value={note}
                        onChange={(e) => {
                          setDraft(e.target.value, target)
                        }}
                      />
                    </label>
                    <div className="ds-row">
                      <button
                        className="primary"
                        disabled={
                          !d.access.current.actions.includes(t.status === 'open' ? 'claim' : 'close') ||
                          busy ||
                          note.trim().length < 3 ||
                          (t.status === 'working' && !ready)
                        }
                        onClick={() => void act(t.status === 'open' ? 'claim' : 'close')}
                      >
                        {t.entry === 'agent' ? 'Agent ' : ''}
                        {t.status === 'open' ? '接单' : '结单'}
                      </button>
                      {t.status === 'working' && transfer && (
                        <>
                          <select
                            aria-label="转派岗位"
                            value={target}
                            onChange={(e) => setDraft(note, e.target.value)}
                          >
                            <option value="">选择接收岗位</option>
                            {Object.entries(names)
                              .filter(
                                ([key]) =>
                                  key !== t.handler &&
                                  (t.entry === 'local' ||
                                    d.integration?.roster.some(
                                      (p) =>
                                        p.role === key && (t.entry === 'native' ? p.handle : p.agentHandle),
                                    )),
                              )
                              .map(([key, name]) => (
                                <option key={key} value={key}>
                                  {name}
                                </option>
                              ))}
                          </select>
                          <button
                            disabled={busy || !target || note.trim().length < 3}
                            onClick={() => void act('transfer')}
                          >
                            转派
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="ds-between">
              <h3>流转记录</h3>
              {!actor.post && (
                <button onClick={() => ops(t.alert)}>
                  查看关联告警 <ArrowRight size={14} />
                </button>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <ol className="ds-line">
              {trail?.events
                .slice()
                .reverse()
                .map((ev, i) => (
                  <li key={ev.created_at + i}>
                    <div className="ds-between">
                      <strong>
                        {moments[ev.kind]} · {names[ev.handler] ?? ev.handler}
                        {ev.agent ? ' · Agent' : ''}
                      </strong>
                      <small>{stamp(ev.created_at)}</small>
                    </div>
                    <p>{ev.note}</p>
                  </li>
                ))}
            </ol>
          </div>
        </div>
      )}
    </>
  )
}

export function DispatchCenter({ d, operations }: { d: Data; operations: (alert?: string) => void }) {
  const [board, set] = useState<DispatchBoard>(),
    [busy, lock] = useState(false),
    [pane, tab] = useState(0),
    [dirty, edit] = useState(false)
  const [info, say] = useState(''),
    [error, warn] = useState('')
  const seq = useRef(0)
  useUnsaved(busy || dirty)
  const space = d.space.id
  const refresh = useCallback(async () => {
    const n = ++seq.current
    try {
      const data = await api('/api/dispatch/board', space, {})
      if (n === seq.current) set(data)
    } catch (e) {
      if (n === seq.current) warn((e as Error).message)
    }
  }, [space])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 5000)
    return () => {
      clearInterval(timer)
      seq.current++
    }
  }, [refresh])
  const save = async (verb: string, body: object, message: string) => {
    lock(true)
    warn('')
    say('')
    try {
      await api('/api/dispatch/' + verb, space, body)
      await refresh()
      say(message)
      return true
    } catch (e) {
      warn((e as Error).message)
      return false
    } finally {
      lock(false)
    }
  }
  const discard = () => !busy && (!dirty || confirmDiscard())
  const pick = (i: number) => {
    if (pane !== i && discard()) {
      edit(false)
      tab(i)
      say('')
      warn('')
    }
  }
  const controls = board && { board, save, busy, edit, discard }
  const admin = d.actor.role === 'owner'
  return (
    <div className="ds">
      <div className="ds-between">
        <div>
          <h1>通知与工单</h1>
          <p>
            皓湖电商 · {board?.tickets.filter((t) => t.status !== 'closed').length ?? 0} 张未结单 · 每 5 秒刷新
          </p>
        </div>
        <div className="ds-row">
          {!d.actor.post && <button onClick={() => operations()}>同步运维</button>}
          <button
            onClick={() => {
              warn('')
              void refresh()
            }}
            disabled={busy}
          >
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      </div>
      {admin && (
        <div className="ds-tabs">
          {panes.map((label, i) => (
            <button key={label} onClick={() => pick(i)} aria-pressed={pane === i}>
              {label}
            </button>
          ))}
        </div>
      )}
      {(error || info || busy) && (
        <div className="ds-between ds-flash" role={error ? 'alert' : 'status'}>
          {error || info || '正在处理，请稍候…'}
          {!busy && (
            <button
              onClick={() => {
                say('')
                warn('')
              }}
            >
              关闭提示
            </button>
          )}
        </div>
      )}
      {controls &&
        (pane === 0 ? (
          <Queue {...controls} d={d} ops={operations} setup={() => pick(board?.channels.length ? 2 : 1)} />
        ) : pane === 1 ? (
          <Channels {...controls} />
        ) : pane === 2 ? (
          <PolicyEditor {...controls} team={d.integration?.roster} />
        ) : (
          <DeliveryLog {...controls} />
        ))}
    </div>
  )
}

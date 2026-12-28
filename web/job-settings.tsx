import { language, searchText } from './i18n/locale.ts'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Mail, MessagesSquare, Radio, ShieldCheck, RotateCw, X } from 'lucide-react'
import { api } from './data.ts'
import './job-settings.css'

const topics = { progress: '任务进度', question: '业务追问', failure: '失败告警', completion: '完成通知' }
const states = { queued: '等待发送', sending: '发送中', sent: '已接收', failed: '失败', canceled: '已取消' }
const kinds = { email: '邮件', feishu: '飞书群机器人', webhook: 'Webhook' }
const icons = { email: Mail, feishu: MessagesSquare, webhook: Radio }
type Topic = keyof typeof topics
type Model = {
  policy: { version: number; channels: string[]; direct: boolean; events: Topic[]; paired: boolean }
  grant: { required: boolean; active?: boolean; id?: string; expires?: string }
  bot: string
  options: { id: string; kind: keyof typeof kinds; demo: boolean; title: string }[]
  log: {
    id: string
    job: string
    title: string
    status: keyof typeof states
    event: Topic
    created_at: string
    replied_at?: string
    receipt?: string
    attempts: number
  }[]
}
const toggle = <T,>(values: T[], id: T) =>
  values.includes(id) ? values.filter((k) => k !== id) : [...values, id]
const when = (s: string) =>
  new Date(s).toLocaleString(language(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

export function JobSettings({ space, close }: { space: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, set] = useState<Model>(),
    [draft, edit] = useState<Model['policy']>(),
    [external, consent] = useState(false)
  const [filter, search] = useState('')
  const [hours, term] = useState(1),
    [busy, lock] = useState(false),
    [status, report] = useState(''),
    [problem, warn] = useState(''),
    [code, pair] = useState('')
  const [tab, switchTo] = useState('接收设置'),
    [page, move] = useState(0)
  const call = (params: object) => api('/api/center/communication', space, params)
  async function run(action: string, id?: string) {
    lock(true)
    warn('')
    report('')
    try {
      if (action === 'pair') {
        const r = await call({ action, version: draft!.version })
        pair(r.code)
        return
      }
      let info = ''
      if (action === 'authorize' || action === 'revoke') {
        const result = await api(
          '/api/center/delegate',
          space,
          action === 'authorize' ? { action, hours } : { action, id },
        )
        window.dispatchEvent(
          new CustomEvent('studio-grant', { detail: { space, active: action === 'authorize' } }),
        )
        info =
          action === 'authorize'
            ? '委托已生效。'
            : result.remoteRevoked
              ? '委托已撤销。'
              : '工作室已停用委托。智脉未确认撤销，请到智脉删除对应密钥。'
      } else if (action === 'save') {
        const { version, channels, direct, events } = draft!
        await call({
          action,
          version,
          channels,
          direct,
          events: channels.length || direct ? events : [],
          external,
        })
        info = '已保存，新的任务动态将使用当前设置。'
      } else if (action === 'resend' || action === 'unlink') {
        await call(action === 'resend' ? { action, id } : { action, version: draft!.version })
        info = action === 'unlink' ? '已解绑飞书私聊。' : '已安排重新投递。'
      }
      const d: Model = await call({ action: 'read' })
      if (action === 'check' && !d.policy.paired) {
        report('暂未收到绑定消息，请稍后再检查。')
        return
      }
      if (action === 'check') info = '已绑定。请勾选飞书私聊并保存。'
      if (action === 'read' && d.grant.required && !d.grant.active) switchTo('后台委托')
      set(d)
      edit({
        ...d.policy,
        channels: d.policy.channels.filter((k) => d.options.some((t) => t.id === k)),
        events: d.policy.events.length ? d.policy.events : (Object.keys(topics) as Topic[]),
      })
      pair('')
      consent(false)
      report(info)
      move(0)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      lock(false)
    }
  }
  useEffect(() => {
    dialog.current?.showModal()
    void run('read')
  }, [])
  const real =
    !!draft &&
    (!!data?.options.some((t) => draft.channels.includes(t.id) && !t.demo) ||
      (draft.direct && data?.bot !== 'lab'))
  const choices = data?.options.filter((t) =>
    searchText(t.title, kinds[t.kind]).includes(filter.toLowerCase().trim()),
  )
  const grant = data?.grant,
    online = data?.bot === 'connected',
    lab = data?.bot === 'lab'
  const change = (p: Partial<Model['policy']>) => {
    edit({ ...draft!, ...p })
    consent(false)
    report('')
    warn('')
  }
  const dismiss = () => {
    dialog.current?.close()
    close()
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="job-settings"
      aria-labelledby="settings-heading"
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
    >
      <header>
        <h2 id="settings-heading">通知与授权</h2>
        <button aria-label="关闭通知与授权" onClick={dismiss}>
          <X size={17} />
        </button>
      </header>
      {data && draft && (
        <div className="js-tabs">
          {['接收设置', ...(grant?.required ? ['后台委托'] : []), '投递记录'].map((t) => (
            <button
              key={t}
              aria-pressed={t === tab}
              disabled={busy}
              onClick={() => {
                switchTo(t)
                report('')
                warn('')
              }}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      <div className="js-content" key={tab}>
        {data && draft && (
          <fieldset disabled={busy}>
            {tab === '后台委托' && grant?.required && (
              <>
                <h3>
                  <ShieldCheck size={18} />
                  {grant.active
                    ? '已授权至 ' + when(grant.expires!)
                    : grant.expires
                      ? '委托已到期'
                      : '让任务在离开页面后继续'}
                </h3>
                <p>
                  智脉将签发当前组织的临时 Board
                  密钥，权限随你的账号。工作室加密保存，仅用于读取组织、岗位和流程定义。审核与发布仍需人工操作。
                </p>
                {grant.active ? (
                  <>
                    <p>撤销后，未完成任务将在下一步停止。重新授权后可手动重试。</p>
                    <button onClick={() => void run('revoke', grant.id)}>撤销委托</button>
                  </>
                ) : (
                  <div className="js-line">
                    <select
                      aria-label="委托有效期"
                      value={hours}
                      onChange={(e) => term(Number(e.target.value))}
                    >
                      {[1, 8, 24].map((n) => (
                        <option key={n} value={n}>
                          {n} 小时
                        </option>
                      ))}
                    </select>
                    <button className="primary" onClick={() => void run('authorize')}>
                      授权后台执行
                    </button>
                  </div>
                )}
              </>
            )}
            {tab === '接收设置' && (
              <>
                <h3>飞书私聊</h3>
                {data.bot === 'off' ? (
                  <p>尚未接入应用机器人。群机器人只发送提醒，私聊支持引用追问并回复。</p>
                ) : (
                  <>
                    <p>
                      {lab
                        ? '本机演练 · 消息仅送到本机。'
                        : online
                          ? '应用已连接。'
                          : '应用暂未连接，请检查服务。'}
                      引用追问，补充条件或回复「确认」继续验证。发布前需在工作室审核。
                    </p>
                    {draft.paired ? (
                      <div className="js-line">
                        <label>
                          <input
                            type="checkbox"
                            checked={draft.direct}
                            onChange={() => change({ direct: !draft.direct })}
                          />
                          接收私聊与追问
                        </label>
                        <button onClick={() => void run('unlink')}>解除绑定</button>
                      </div>
                    ) : code ? (
                      <div className="js-pair">
                        <p>请在 10 分钟内将下方文字私聊发给应用机器人，切勿转发。</p>
                        <code>{code}</code>
                        <button onClick={() => void run('check')}>检查绑定</button>
                      </div>
                    ) : (
                      <button disabled={!online && !lab} onClick={() => void run('pair')}>
                        获取一次性绑定码
                      </button>
                    )}
                  </>
                )}
                <h3>其他渠道</h3>
                {data.options.length > 6 && (
                  <input
                    type="search"
                    aria-label="搜索通知渠道"
                    placeholder="搜索通知渠道"
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                  />
                )}
                {!data.options.length ? (
                  <p>可在工单通知中添加飞书群、邮件或 Webhook。未选择渠道时只保留站内提醒。</p>
                ) : (
                  <div className="js-options">
                    {!choices?.length && <p>没有匹配的渠道</p>}
                    {choices?.map((t) => {
                      const Icon = icons[t.kind]
                      return (
                        <label key={t.id}>
                          <input
                            type="checkbox"
                            checked={draft.channels.includes(t.id)}
                            onChange={() => change({ channels: toggle(draft.channels, t.id) })}
                          />
                          <Icon size={16} />
                          <span>
                            {t.title}{' '}
                            <small>
                              {kinds[t.kind]} · {t.demo ? '演练' : '外部'}
                            </small>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
                {(draft.direct || !!draft.channels.length) && (
                  <>
                    <h3>通知内容</h3>
                    <div className="js-events">
                      {(Object.keys(topics) as Topic[]).map((k) => (
                        <label key={k}>
                          <input
                            type="checkbox"
                            checked={draft.events.includes(k)}
                            onChange={() => change({ events: toggle(draft.events, k) })}
                          />
                          {topics[k]}
                        </label>
                      ))}
                    </div>
                  </>
                )}
                {real && (
                  <label className="js-consent">
                    <input type="checkbox" checked={external} onChange={(e) => consent(e.target.checked)} />
                    我确认向所选外部渠道发送任务动态。业务问题原文仅发往已绑定私聊。
                  </label>
                )}
                <div className="js-line js-save">
                  <small>
                    {real ? '外部通知' : draft.direct || draft.channels.length ? '仅本机演练' : '仅站内提醒'}
                  </small>
                  <button className="primary" disabled={real && !external} onClick={() => void run('save')}>
                    保存设置
                  </button>
                </div>
              </>
            )}
            {tab === '投递记录' && (
              <>
                <div className="js-line">
                  <h3>最近 {data.log.length} 次投递</h3>
                  <button onClick={() => void run('refresh')}>
                    <RotateCw size={14} />
                    刷新
                  </button>
                </div>
                {!data.log.length && <p>启用渠道后，可在这里查看接收回执和重试状态。</p>}
                {data.log.slice(page * 6, page * 6 + 6).map((t) => (
                  <div key={t.id} className="js-receipt">
                    <div className="js-line">
                      <strong>
                        {topics[t.event]} · {t.title}
                      </strong>
                      <span>{t.replied_at ? '已回复' : states[t.status]}</span>
                    </div>
                    <small>
                      {when(t.created_at)} · {t.job.slice(0, 8)} · {t.receipt ?? '等待回执'}
                    </small>
                    {t.status === 'failed' && (
                      <button onClick={() => void run('resend', t.id)}>重新投递</button>
                    )}
                  </div>
                ))}
                {data.log.length > 6 && (
                  <div className="js-line">
                    <button disabled={!page} onClick={() => move(page - 1)}>
                      上一页
                    </button>
                    {page + 1} / {Math.ceil(data.log.length / 6)}
                    <button disabled={(page + 1) * 6 >= data.log.length} onClick={() => move(page + 1)}>
                      下一页
                    </button>
                  </div>
                )}
              </>
            )}
          </fieldset>
        )}
        {problem && (
          <p role="alert">
            {problem} <button onClick={() => void run('refresh')}>重新读取</button>
          </p>
        )}
        <div role="status">{busy ? '处理中…' : status}</div>
      </div>
    </dialog>,
    document.body,
  )
}

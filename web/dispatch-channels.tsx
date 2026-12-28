import { askForConfirmation } from './i18n/locale.ts'
import { useState } from 'react'
import { Mail, MessagesSquare, Webhook, Send, Plus } from 'lucide-react'
import { channelNames, displayMessage, type ChannelKind } from '../examples/dispatch.ts'
import { stamp, labels, type Controls } from './dispatch-data.ts'
const icons = { feishu: MessagesSquare, email: Mail, webhook: Webhook }

export function Channels({ board, busy, save, edit }: Controls) {
  const [kind, choose] = useState<ChannelKind>('feishu'),
    [demo, local] = useState(true)
  const add = async (form: HTMLFormElement) => {
    const read = (key: string) => String(new FormData(form).get(key) ?? '')
    const destination = demo
      ? undefined
      : kind === 'email'
        ? {
            kind,
            host: read('host'),
            port: Number(read('port')),
            user: read('user'),
            password: read('password'),
            from: read('from'),
            to: read('to')
              .split(/[,，;\s]+/)
              .filter(Boolean),
          }
        : { kind, url: read('url'), [kind === 'feishu' ? 'secret' : 'token']: read('key') || undefined }
    if (
      await save('channel', { kind, title: read('title'), demo, destination }, '渠道已保存，可发送测试通知')
    ) {
      form.reset()
      local(true)
      choose('feishu')
      edit(false)
    }
  }
  return (
    <div className="ds-split ds-channels">
      <form
        className="ds-panel"
        autoComplete="off"
        onChange={() => edit(true)}
        onSubmit={(e) => {
          e.preventDefault()
          void add(e.currentTarget)
        }}
      >
        <h2>新增渠道</h2>
        <label>
          渠道类型
          <select aria-label="渠道类型" value={kind} onChange={(e) => choose(e.target.value as ChannelKind)}>
            {Object.entries(channelNames).map(([id, title]) => (
              <option value={id} key={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          渠道名称
          <input name="title" required maxLength={45} placeholder="例如，售后值班群" />
        </label>
        <label className="ds-check">
          <input type="checkbox" checked={demo} onChange={(e) => local(e.target.checked)} />
          本机演练
        </label>
        {demo ? (
          <p>在本机检查协议和回执，不会联系真实收件人。</p>
        ) : (
          <>
            <p className="ds-warning">
              外部投递使用真实接收地址。地址与密钥保存后不可查看，轮换时请新建渠道并更新策略。
            </p>
            {kind === 'email' ? (
              <>
                <label>
                  SMTP 主机
                  <input required name="host" />
                </label>
                <label>
                  加密方式
                  <select name="port">
                    <option value="465">TLS · 465</option>
                    <option value="587">STARTTLS · 587</option>
                  </select>
                </label>
                <label>
                  登录账号
                  <input required name="user" />
                </label>
                <label>
                  授权码
                  <input name="password" required type="password" autoComplete="new-password" />
                </label>
                <label>
                  发件邮箱
                  <input required name="from" type="email" />
                </label>
                <label>
                  收件邮箱
                  <input required name="to" placeholder="最多 10 个，用逗号分隔" />
                </label>
              </>
            ) : (
              <div className="ds-stack" key={kind}>
                <label>
                  {kind === 'feishu' ? '飞书机器人地址' : 'HTTPS 地址'}
                  <input
                    required
                    name="url"
                    type="password"
                    autoComplete="new-password"
                    placeholder="https://…"
                  />
                </label>
                <label>
                  {kind === 'feishu' ? '签名密钥' : 'Bearer 令牌'}（可选）
                  <input name="key" type="password" autoComplete="new-password" />
                </label>
              </div>
            )}
          </>
        )}
        <button disabled={busy} className="primary">
          <Plus size={16} />
          保存渠道
        </button>
      </form>
      <div className="ds-stack">
        <h2>接收渠道 · {board.channels.length}</h2>
        {!board.channels.length && <p>为不同岗位创建接收渠道，再将渠道分配给对应的告警级别。</p>}
        {board.channels.map((c) => {
          const Icon = icons[c.kind],
            last = board.log.find((l) => l.channel === c.id)
          return (
            <div className="ds-panel" key={c.id}>
              <div className="ds-between">
                <h3>
                  <Icon size={18} /> {c.title}
                </h3>
                <small>
                  {channelNames[c.kind]} · {c.demo ? '本机演练' : '外部渠道'} · {c.enabled ? '启用' : '暂停'}
                </small>
              </div>
              <p>
                {last
                  ? stamp(last.created_at) + ' · ' + (last.receipt ?? last.last_error ?? labels[last.status])
                  : '尚无投递记录'}
              </p>
              <div className="ds-row">
                <button
                  disabled={busy || !c.enabled}
                  onClick={() => {
                    if (c.demo || askForConfirmation('确认向「' + c.title + '」实际发送测试通知吗？'))
                      void save('test', { id: c.id }, '已加入队列，可在投递日志查看回执')
                  }}
                >
                  <Send size={14} />
                  发送测试
                </button>
                <button
                  disabled={busy}
                  onClick={() => void save('toggle', { id: c.id, enabled: !c.enabled }, '渠道状态已更新')}
                >
                  {c.enabled ? '暂停渠道' : '启用渠道'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function DeliveryLog({ board, save, busy }: Controls) {
  const [status, filter] = useState(''),
    [channel, select] = useState('')
  const rows = board.log.filter((r) => (!status || r.status === status) && (!channel || channel === r.channel))
  return (
    <div className="ds-panel">
      <div className="ds-between">
        <h2>投递记录 · {rows.length}</h2>
        <div className="ds-row">
          <select aria-label="筛选渠道" value={channel} onChange={(e) => select(e.target.value)}>
            <option value="">全部渠道</option>
            {board.channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <select aria-label="投递状态" value={status} onChange={(e) => filter(e.target.value)}>
            <option value="">全部状态</option>
            {Object.entries(labels).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p>显示最近 200 条，失败消息优先。未获确认时会在 1、5 分钟后重试。回执只表示接收端已接受请求。</p>
      {rows.map((r) => {
        const c = board.channels.find((c) => c.id === r.channel)!
        return (
          <div className="ds-delivery" key={r.id}>
            <details>
              <summary>
                {r.payload.ticket} · {c.title} · {r.payload.subject}
              </summary>
              <div className="ds-row">
                <pre>{displayMessage(r.payload)}</pre>
                <div>
                  {r.history?.map((a) => (
                    <small key={a.attempt}>
                      {stamp(a.at)} · {a.message}
                    </small>
                  ))}
                </div>
              </div>
            </details>
            <small>
              {stamp(r.created_at)} · {r.attempts} 次
            </small>
            <span className={'ds-tag ' + r.status}>{labels[r.status]}</span>
            <small>
              {r.receipt ?? r.last_error}
              {r.due_at && r.status === 'queued' ? ' · 下次 ' + stamp(r.due_at) : ''}
            </small>
            {r.status === 'failed' && (
              <button
                disabled={busy || !c.enabled}
                onClick={() => {
                  if (c.demo || askForConfirmation('消息可能已送达。确认再次发送到「' + c.title + '」吗？'))
                    void save('retry', { id: r.id }, '已重新排队')
                }}
              >
                重新投递
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

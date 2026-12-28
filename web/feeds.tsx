import { language } from './i18n/locale.ts'
import { useState } from 'react'
import {
  ArrowRight,
  CalendarClock,
  ClipboardCopy,
  Database,
  Globe,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sheet,
  Trash2,
  ShieldCheck,
  X,
} from 'lucide-react'
import {
  feedKinds,
  preset,
  failures,
  comparisons,
  type Kind,
  type FeedConfig,
  type FeedInfo,
  type Access,
} from '../examples/feeds.ts'
import { api } from './data.ts'
import './feeds.css'

const icons = { api: Globe, postgres: Database, feishu: Sheet }
const kinds = Object.keys(feedKinds) as Kind[]
type Preview = {
  count: number
  digest: string
  headers: string[]
  rows: { entry: string; sha: string; scenario: string; status: string }[]
}
const time = (s: string | null) =>
  s
    ? new Date(s).toLocaleString(language(), {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : '手动同步'
const mask = (f: FeedConfig) =>
  f.demo
    ? '本机合成数据'
    : f.kind === 'postgres'
      ? [f.host, f.database, f.schema, f.table].join(' / ')
      : f.kind === 'feishu'
        ? f.table
        : f.endpoint
type Props = {
  node: string
  space: string
  columns: string[]
  feed?: FeedInfo
  edit: boolean
  manage: boolean
  connecting: (draft: boolean) => void
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
  use: (id: string) => void
  message: (s: string) => void
}
export function FeedPanel({
  node,
  space,
  columns,
  feed,
  edit,
  manage,
  connecting,
  busy,
  run,
  refresh,
  use: choose,
  message,
}: Props) {
  const [cfg, set] = useState<FeedConfig>()
  const [access, credentials] = useState<Access>({})
  const [preview, result] = useState<Preview>()
  const [pausing, confirm] = useState(false)
  const update = (next?: FeedConfig) => {
    connecting(!!next)
    set(next)
    result(undefined)
    credentials({})
    confirm(false)
    message('')
  }
  const call = (verb: string, x: object) => api('/api/feeds/' + verb, space, { node, ...x })
  const execute = (verb: string) =>
    void run(async () => {
      confirm(false)
      try {
        if (verb === 'refresh') {
          await refresh()
          return
        }
        const saved = await call(verb, { id: feed?.id })
        message(
          verb === 'pause'
            ? '该连接已暂停，关联凭证暂停核验。'
            : saved.changed
              ? '同步完成，已切换批次，请重新试识别。'
              : '同步完成，签发记录无变化。',
        )
      } finally {
        await refresh()
        if (feed) choose(feed.id)
      }
    })
  const request = (create: boolean) =>
    void run(async () => {
      if (!cfg) return
      if (!cfg.title.trim()) throw Error('请先给连接命名')
      const data = await call(create ? 'create' : 'preview', { config: cfg, access })
      if (create) {
        await refresh()
        update()
        choose(data.id)
        message('连接已保存并完成首次同步。')
      } else {
        result(data)
        message('已试查 ' + data.count + ' 条，未写入台账。')
      }
    })
  const change = (v: Partial<FeedConfig>) => {
    set({ ...cfg!, ...v })
    result(undefined)
    message('')
  }
  const c = feed?.config
  const Icon = c ? icons[c.kind] : Database
  const state =
    feed &&
    (!feed.enabled
      ? '已暂停'
      : feed.fault
        ? '同步失败'
        : feed.stale
          ? '批次过期'
          : feed.syncing
            ? '正在同步'
            : '可核验')
  const secret = (key: keyof Access, name: string, ph = '') => (
    <label>
      {name}
      <input
        aria-label={name}
        autoComplete="off"
        type={key === 'user' ? 'text' : 'password'}
        placeholder={ph}
        value={access[key] ?? ''}
        onChange={(e) => {
          credentials({ ...access, [key]: e.target.value || undefined })
          result(undefined)
        }}
      />
    </label>
  )
  const input = (
    key:
      | 'title'
      | 'host'
      | 'port'
      | 'endpoint'
      | 'database'
      | 'table'
      | 'schema'
      | 'path'
      | 'cursor'
      | 'cursorParam'
      | 'every'
      | 'maxAge',
    name: string,
    ph = '',
  ) => {
    const number = typeof cfg![key] === 'number'
    return (
      <label>
        {name}
        <input
          aria-label={name}
          type={number ? 'number' : 'text'}
          min={number ? (key === 'every' ? 0 : 1) : undefined}
          placeholder={ph}
          value={cfg![key]}
          onChange={(e) => change({ [key]: number ? Number(e.target.value) : e.target.value })}
        />
      </label>
    )
  }
  return (
    <section className="fd" aria-label="验真连接">
      {!cfg && feed && c && (
        <>
          <div className="fd-state" data-ok={state === '可核验'}>
            <div className="fd-bar">
              <Icon size={19} />
              <strong>
                {feedKinds[c.kind]} · {c.demo ? '本机演练' : '外部只读'}
              </strong>
              <b>{state}</b>
            </div>
            <p>
              {feed.title}　·　{feed.count} 条签发记录　·　批次 {feed.current_batch.slice(0, 8)}
            </p>
            <div className="fd-grid">
              <div>
                <small>最近成功</small>
                {time(feed.last_success)}
              </div>
              <div>
                <small>下次同步</small>
                {time(feed.next_at)}
              </div>
              <div>
                <small>异常处理</small>
                {failures[c.failure]}
              </div>
            </div>
            {feed.fault && (
              <p role="alert">
                {feed.fault}　连续失败 {feed.failures} 次
              </p>
            )}
            <div className="fd-bar">
              {manage && (
                <>
                  <button
                    disabled={busy || feed.syncing}
                    onClick={() => execute(feed.enabled ? 'sync' : 'resume')}
                  >
                    <RefreshCw size={15} />
                    {feed.enabled ? '立即同步' : '恢复并同步'}
                  </button>
                  {feed.enabled && (
                    <button disabled={busy} onClick={() => confirm(!pausing)}>
                      <Pause size={14} />
                      暂停连接
                    </button>
                  )}
                  {edit && (
                    <button
                      disabled={busy}
                      onClick={() => update({ ...c, title: c.title.slice(0, 35) + ' · 副本' })}
                    >
                      <ClipboardCopy size={14} />
                      复制并修改
                    </button>
                  )}
                </>
              )}
              <button disabled={busy} onClick={() => execute('refresh')}>
                刷新状态
              </button>
            </div>
            {pausing && (
              <div className="fd-bar" role="alert">
                暂停会立即阻止此连接的所有凭证核验。
                <button onClick={() => execute('pause')} disabled={busy}>
                  确认暂停
                </button>
              </div>
            )}
          </div>
          <details>
            <summary>
              连接明细 · {c.mapping.length} 项映射 · {c.filters.length} 项条件
            </summary>
            <p>
              {mask(c)}　·　{c.every ? '每 ' + c.every + ' 分钟' : '仅手动'}　·　{c.maxAge} 分钟过期
            </p>
            {c.kind === 'api' && (
              <p>
                记录路径 {c.path || '根数组'}　·　游标 {c.cursor ? c.cursor + ' → ' + c.cursorParam : '无'}
              </p>
            )}
            {c.filters.map((x, i) => (
              <p key={i}>
                {x.field}　{comparisons[x.op]}　{x.value}
              </p>
            ))}
            {c.mapping.map((x) => (
              <div className="fd-map" key={x.to}>
                <span>{x.from}</span>
                <ArrowRight size={14} />
                <span>{x.to}</span>
              </div>
            ))}
            <p>SHA-256　{feed.digest}</p>
          </details>
          <details open>
            <summary>最近同步记录</summary>
            {feed.history.map((h, i) => (
              <div className="fd-log" key={i} data-error={h.result === 'failed'}>
                <time>{time(h.created_at)}</time>
                <span>{h.actor}</span>
                <span>
                  {h.message}
                  {h.count != null ? ' · ' + h.count + ' 条' : ''}
                </span>
              </div>
            ))}
          </details>
        </>
      )}
      {edit && (
        <fieldset disabled={busy}>
          <div className="fd-bar">
            <b>{cfg ? '配置连接' : '新建只读连接'}</b>
            {cfg && (
              <button onClick={() => update()}>
                <X size={15} />
                取消新建
              </button>
            )}
          </div>
          <div className="fd-kinds">
            {kinds.map((kind) => {
              const Glyph = icons[kind]
              return (
                <button
                  key={kind}
                  aria-pressed={cfg?.kind === kind}
                  onClick={() => {
                    if (cfg?.kind !== kind) update(preset(kind, node, columns))
                  }}
                >
                  <Glyph size={17} />
                  {feedKinds[kind]}
                </button>
              )
            })}
          </div>
          {cfg && (
            <div className="fd-edit" key={cfg.kind}>
              <div className="fd-bar">
                {[true, false].map((demo) => (
                  <button
                    key={String(demo)}
                    aria-pressed={cfg.demo === demo}
                    onClick={() => {
                      if (cfg.demo !== demo) update(preset(cfg.kind, node, columns, demo))
                    }}
                  >
                    {demo ? '演练数据' : '连接外部服务'}
                  </button>
                ))}
              </div>
              {input('title', '连接名称', '为每版连接设置唯一名称')}
              {cfg.demo ? (
                <p>
                  使用
                  {
                    { api: '本地 HTTP 接口', postgres: '本机 PostgreSQL 只读查询', feishu: '飞书接口模拟服务' }[
                      cfg.kind
                    ]
                  }
                  ，仅包含皓湖合成记录。无需填写凭据。
                </p>
              ) : (
                <>
                  {cfg.kind === 'api' ? (
                    <>
                      {input('endpoint', 'HTTPS 接口地址', 'https://example.com/receipts')}
                      {secret('secret', 'Bearer 令牌', '可选，地址和筛选条件中不要填写密钥')}
                      <div className="fd-grid">
                        {input('path', '记录数组路径', '留空读取根数组')}
                        {input('cursor', '下一页游标路径', '如 data.next')}
                        {input('cursorParam', '翻页参数名', 'cursor')}
                      </div>
                      <p>使用 GET 请求。等值条件作为查询参数，嵌套字段可用点号分隔。</p>
                    </>
                  ) : cfg.kind === 'postgres' ? (
                    <>
                      <div className="fd-grid">
                        {input('host', '数据库主机')}
                        {input('port', '端口')}
                        {input('database', '数据库名')}
                      </div>
                      <div className="fd-pair">
                        {input('schema', '模式')}
                        {input('table', '表或视图')}
                        {secret('user', '只读用户名')}
                        {secret('secret', '数据库密码')}
                      </div>
                      <p>仅支持 PostgreSQL。使用 TLS 及只读事务，建议仅授权专用视图。</p>
                    </>
                  ) : (
                    <>
                      <div className="fd-pair">
                        {secret('user', '应用 ID', 'cli_…')}
                        {secret('secret', '应用密钥')}
                        {secret('app', 'Base Token')}
                        {input('table', '数据表 ID', 'tbl…')}
                      </div>
                      <p>
                        在飞书为企业自建应用开通记录读取权限，并授权目标表。请填列名，文本字段可用等值筛选。
                      </p>
                    </>
                  )}
                  <small>凭据在本机加密保存。复制连接时需重新填写。请仅使用测试账号与合成资料。</small>
                </>
              )}
              <section>
                <div className="fd-bar">
                  <b>查询条件</b>
                  <button
                    disabled={cfg.filters.length >= 8}
                    onClick={() => change({ filters: [...cfg.filters, { field: '', op: 'eq', value: '' }] })}
                  >
                    <Plus size={15} />
                    添加条件
                  </button>
                </div>
                <p>全部条件同时满足才纳入台账。空结果或超过 500 条时整批停止。</p>
                {cfg.filters.map((r, i) => {
                  const alter = (v: Partial<typeof r>) =>
                    change({ filters: cfg.filters.map((t, j) => (i === j ? { ...r, ...v } : t)) })
                  return (
                    <div className="fd-filter" key={i}>
                      <input
                        aria-label={'查询字段 ' + (i + 1)}
                        placeholder="来源字段"
                        value={r.field}
                        onChange={(e) => alter({ field: e.target.value })}
                      />
                      <select
                        aria-label={'查询关系 ' + (i + 1)}
                        value={r.op}
                        onChange={(e) => alter({ op: e.target.value as typeof r.op })}
                      >
                        {Object.entries(comparisons).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={'查询值 ' + (i + 1)}
                        placeholder="匹配值"
                        value={r.value}
                        onChange={(e) => alter({ value: e.target.value })}
                      />
                      <button
                        aria-label={'移除条件 ' + (i + 1)}
                        onClick={() => change({ filters: cfg.filters.filter((_, j) => i !== j) })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )
                })}
              </section>
              <details>
                <summary>来源字段映射 · {cfg.mapping.length} 项</summary>
                <p>左侧为来源字段，右侧取自模板的台账列。编号和摘要应按文本读取。</p>
                {cfg.mapping.map((m, i) => (
                  <div className="fd-map" key={i}>
                    <input
                      aria-label={'来源字段 ' + m.to}
                      value={m.from}
                      onChange={(e) =>
                        change({
                          mapping: cfg.mapping.map((t, j) => (j === i ? { ...t, from: e.target.value } : t)),
                        })
                      }
                    />
                    <ArrowRight size={15} />
                    <span>{m.to}</span>
                  </div>
                ))}
              </details>
              <div className="fd-bar">
                <CalendarClock size={16} />
                <b>同步与异常</b>
              </div>
              <div className="fd-pair">
                {input('every', '同步间隔（分钟）')}
                {input('maxAge', '有效时长（分钟）')}
              </div>
              <small>
                间隔为 0 表示仅手动。有效时长要长于间隔。过期、暂停或同步失败时，原件均无法通过验真。
              </small>
              <label>
                同步失败时
                <select
                  aria-label="同步失败时"
                  value={cfg.failure}
                  onChange={(e) => change({ failure: e.target.value as FeedConfig['failure'] })}
                >
                  {Object.entries(failures).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              {cfg.failure === 'retry' && <p>失败后分别等待 1、5、15 分钟重试。之后按原频率同步。</p>}
              {preview && (
                <div className="fd-state" data-ok="true">
                  <div className="fd-bar">
                    <ShieldCheck size={18} />
                    <strong>试查通过 · {preview.count} 条</strong>
                  </div>
                  <p>最多显示 3 条，订单号已遮挡</p>
                  {preview.rows.map((r, i) => (
                    <div className="fd-log" key={i}>
                      <span>{r.scenario}</span>
                      <span>{r.entry === 'native' ? '原生工作流' : 'Agent'}</span>
                      <span>
                        {r.status === 'valid' ? '有效' : '已撤销'}　{r.sha}…
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="fd-bar">
                <button onClick={() => request(false)}>
                  <Search size={15} />
                  试查连接
                </button>
                <button className="primary" disabled={!preview} onClick={() => request(true)}>
                  <Play size={15} />
                  保存并同步
                </button>
              </div>
              <small>保存后开始同步。选择来源并应用到节点，再通过试识别、审核和发布，才能用于办理。</small>
            </div>
          )}
        </fieldset>
      )}
    </section>
  )
}

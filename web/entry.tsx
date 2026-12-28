import { language } from './i18n/locale.ts'
import { useState } from 'react'
import {
  ArrowUpRight,
  ArrowRight,
  Bot,
  PanelsTopLeft,
  ClipboardCheck,
  Copy,
  Check,
  RefreshCw,
  StopCircle,
  ShieldCheck,
  Database,
  FileSpreadsheet,
  Unplug,
} from 'lucide-react'
import {
  csvColumns,
  api,
  roles,
  published,
  active,
  show,
  type Data,
  type Run,
  type Scenario,
  type Write,
} from './data.ts'
import { Empty, Modal } from './ui.tsx'
export const entryLabel = { native: '智脉原生', agent: 'Agent', board: '工作台回放' }
type Ticket = { token: string; line: string; until: string; url: string }
export function RunPrompt({
  d,
  sc,
  close,
  busy,
  submit,
}: {
  d: Data
  sc: Scenario
  close: () => void
  busy: boolean
  submit: (entry: string, ticket?: string) => void
}) {
  const slot = 'ticket.' + d.space.id + '.' + d.access.subject + '.' + sc.code
  const allowed = (key: 'agent' | 'native') =>
    d.access.current.entries.includes(key) && d.access.current.actions.includes(key)
  const [mode, select] = useState<'native' | 'agent'>(allowed('agent') ? 'agent' : 'native')
  const [ticket, save] = useState<Ticket | undefined>(() => {
    const t = sessionStorage.getItem(slot)
    if (!t) return
    const prev = JSON.parse(t)
    if (
      d.integration &&
      Date.parse(prev.until) > Date.now() &&
      prev.url === d.integration?.origin + '/' + d.integration.prefix + '/business-flows'
    )
      return prev
  })
  const [copied, copy] = useState(false),
    [pending, load] = useState(false),
    [error, fail] = useState('')
  const generate = async () => {
    load(true)
    fail('')
    try {
      const result = await api('/api/native/prepare', d.space.id, { scenario: sc.code })
      sessionStorage.setItem(slot, JSON.stringify(result))
      save(result)
      copy(false)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      load(false)
    }
  }
  const current = d.runs.find((x) => x.scenario === sc.code && ['running', 'waiting'].includes(x.state))
  return (
    <Modal title="发起智脉联调" close={close}>
      <div className="dispatchTitle">
        <strong>
          {sc.code} · {sc.label}
        </strong>
        <small>合成演练 / v{d.space.model_rev}</small>
      </div>
      <div className="gateModes">
        {(['agent', 'native'] as const).map((e) => (
          <button
            key={e}
            aria-pressed={mode === e}
            disabled={busy || !allowed(e)}
            onClick={() => {
              select(e)
              fail('')
            }}
          >
            {e === 'agent' ? <Bot size={22} /> : <PanelsTopLeft size={22} />}
            {e === 'native' ? '智脉原生工作流' : 'Agent 发起'}
          </button>
        ))}
      </div>
      {mode === 'agent' ? (
        <div className="gateIntro" key="agent">
          <p>
            仓配履约 Agent
            通过智脉工具网关建案。客服、财务与运营按实际分工接力。遇到人工核验，系统会停在原案卷等你确认。
          </p>
          <div className="staff">
            {d.integration?.roster.map((m) => (
              <span key={m.role} title={m.agent ? '岗位绑定已生效' : '岗位绑定不可用'}>
                {m.agent ? <ShieldCheck size={15} /> : <Unplug size={15} />}
                {m.title}
                {!m.agent ? '（未绑定）' : ''}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="gateIntro" key="native">
          {!ticket ? (
            <>
              <p>生成一次性关联码，在智脉的「业务流程」页面发起。工作台会接续同一个案卷。</p>
              <button className="prepare" disabled={pending || busy || !!current} onClick={generate}>
                生成关联码 <ArrowRight size={15} />
              </button>
            </>
          ) : (
            <>
              <p>
                复制下面一行，在智脉点击「发起新流程」，将它粘贴到初始资料中，点击「确认发起」。返回这里读取原案卷。
              </p>
              <div className="ticket">
                <code>{ticket.line}</code>
                <button
                  className="icon"
                  aria-label="复制关联码"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(ticket.line)
                      copy(true)
                    } catch {
                      fail('请选中上面的关联码手动复制')
                    }
                  }}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
              <div className="inline">
                <a href={ticket.url} target="_blank" rel="noopener noreferrer">
                  打开智脉原生流程 <ArrowUpRight size={15} />
                </a>
                <small>有效至 {new Date(ticket.until).toLocaleTimeString()}</small>
                <button className="icon" title="换一个关联码" onClick={generate} disabled={pending || busy}>
                  <RefreshCw size={14} />
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <p className="warning">
        {busy
          ? current?.current_step
            ? '正在办理 ' + current.current_step + ' · 正在回读智脉记录'
            : '正在核验岗位与案卷…'
          : current
            ? '此订单已有进行中的案件，请在智脉联调中继续。'
            : '业务数据源未接入。本轮只使用合成订单，不会调用支付、发货或记账服务。'}
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button disabled={busy} onClick={close}>
          取消
        </button>
        <button
          className="primary"
          disabled={!allowed(mode) || busy || pending || !!current || (mode === 'native' && !ticket)}
          onClick={() => submit(mode, mode === 'native' ? ticket?.token : undefined)}
        >
          {busy ? '正在核对…' : mode === 'agent' ? '启动 Agent' : '读取原生案卷'}
        </button>
      </footer>
    </Modal>
  )
}
export function Approval({ r, d, busy, write }: { r: Run; d: Data; busy: boolean; write: Write }) {
  const [note, setNote] = useState('')
  const [stop, setStop] = useState(false)
  const gate = r.pending
  if (!gate || !d.access.current.actions.includes('confirm') || r.state !== 'waiting') return null
  const row = r.steps.at(-1)!
  const subject = d.objects.find((o) => o.id === row.object_id)
  const fields = published(d).types.find((t) => t.key === subject?.kind)?.fields
  const facts = subject ? active(d, subject).filter((f) => row.paths?.includes(f.property)) : []
  const send = (action: string) =>
    void write('/api/confirm', {
      id: r.id,
      caseId: r.case_id,
      rev: r.external_rev,
      action,
      reason: action === 'sync' ? '回读原生案卷已完成的人工核验' : note.trim(),
    })
  return (
    <div className="approval" key={r.external_rev}>
      <div className="actions">
        <b>
          <ClipboardCheck size={18} /> {gate.code} ·{' '}
          {d.integration?.steps.find((t) => t.code === gate.code)?.name}
        </b>
        <small>{roles[gate.role]} · 需要人工核验</small>
      </div>
      <div className="compactFacts">
        {facts.map((f) => {
          const field = fields?.find((p) => p.key === f.property)
          return (
            <span key={f.id}>
              {field?.label} <strong>{show(f.val, field?.type)}</strong>
            </span>
          )
        })}
      </div>
      <p>核对原单和证据后，请由看板人员确认「{gate.decision}」。Agent 无权代签。</p>
      {d.actor.role === 'owner' && (
        <>
          <label>
            <input
              maxLength={160}
              aria-label="人工核验依据"
              placeholder="填写核验依据，至少 5 个字，不含真实敏感信息"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {stop && <p role="alert">本案将停止派发，停止后不能继续。请在上方填写停止原因。</p>}
          <div className="actions">
            <div className="inline">
              <button
                className={stop ? 'danger' : 'primary'}
                disabled={busy || note.trim().length < 5 || (!stop && r.invalid)}
                onClick={() => send(stop ? 'stop' : 'confirm')}
              >
                {busy ? '正在校验…' : stop ? '确认停止' : '确认' + gate.decision + '并继续'}
              </button>
              <button disabled={busy} onClick={() => setStop(!stop)}>
                <StopCircle size={14} />
                {stop ? '取消停止' : '停单'}
              </button>
            </div>
            {!stop && (
              <button
                className="text"
                disabled={busy || r.invalid}
                title="如果已在智脉原生页面完成该步骤，可以回读已有结果"
                onClick={() => send('sync')}
              >
                同步原生裁定 <RefreshCw size={14} />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
const sources = [
  ['订单与物流', 'OrderLine,Shipment', 'N10 · O01', '订单行、出库、承诺时限与签收轨迹'],
  [
    '售后及退款',
    'Policy,ReturnParcel,Approval,Submission',
    'O02 — O10',
    '售后规则、退件实收、核准单与提交记录',
  ],
  ['支付与冲减', 'Receipt,Reversal', 'O09 · R02', '原支付、退款回执、入账凭证与跨期冲减'],
  ['经营核算', 'Period,Allocation,Baseline', 'R10 · R12 · E03', '同期间成本、补贴、变动费用与分摊口径'],
]
function FilePreview({
  d,
  kind,
  title,
  close,
  write,
  busy,
  review,
}: {
  d: Data
  kind: string
  title: string
  close: () => void
  write: Write
  busy: boolean
  review: () => void
}) {
  const [csv, save] = useState(''),
    [stats, result] = useState<{ created: number; skipped: number; objects: number }>()
  const [error, fail] = useState(''),
    [checking, test] = useState(false)
  const locked = busy || checking
  const preview = async (file?: File) => {
    result(undefined)
    fail('')
    save('')
    if (!file) return
    if (file.size > 220000) {
      fail('请拆分为 220 KB 以内的文件')
      return
    }
    test(true)
    try {
      const text = await file.text()
      const out = await api('/api/import/preview', d.space.id, { kind, csv: text })
      result(out)
      save(text)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      test(false)
    }
  }
  return (
    <Modal
      title={title + ' · 预检 CSV'}
      close={() => {
        if (!locked) close()
      }}
    >
      <div className="preview">
        <p>
          只用合成数据。选择 UTF-8 文件，按模型 v{d.space.model_rev} 逐行校验。单批最多 200 行，金额单位为分。
        </p>
        <details>
          <summary>如何填来源与权限</summary>
          <p>
            namespace、code、title 用于定位对象。每条资料填写唯一来源编号 ref、标题 source、位置 locator 与摘录
            excerpt。audience 填 business 或 finance，validUntil 可留空。至少填一个 prop. 事实字段。
          </p>
        </details>
        <label>
          本机文件
          <input
            disabled={locked}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void preview(e.currentTarget.files?.[0])}
          />
        </label>
        <div role="status" className="fileState">
          {checking ? (
            '正在校验行号、字段与来源编号…'
          ) : stats ? (
            <>
              <b>预检通过 · 尚未写入</b>
              <p>
                预计新增 {stats.objects} 个对象，提交 {stats.created} 份资料，跳过 {stats.skipped} 条重复数据。
              </p>
            </>
          ) : (
            error || '预检不会保存资料。提交后由另一位审核人复核。'
          )}
        </div>
        <footer>
          <button disabled={locked} onClick={close}>
            关闭
          </button>
          <button
            disabled={locked || !stats?.created || !csv}
            className="primary"
            onClick={() => void write('/api/import', { kind, csv }, review)}
          >
            提交待审
          </button>
        </footer>
      </div>
    </Modal>
  )
}
export function Sources({
  d,
  write,
  busy,
  review,
}: {
  d: Data
  write: Write
  busy: boolean
  review: () => void
}) {
  const [kind, open] = useState('')
  const m = published(d)
  const isDemo = d.pilot && d.scenarios.length > 0
  return (
    <div className="sources">
      <div className="sourceHead">
        <Database size={28} />
        <div>
          <h2>{isDemo ? '业务数据源尚未接入' : '结构化数据接入'}</h2>
          <p>
            {isDemo
              ? '皓湖演练使用合成订单。以下字段取自已发布模型，可下载模板准备数据。预检会回滚，提交后还需人工审核。请只用合成数据。'
              : language() === 'en'
                ? `Use the published model (v${d.space.model_rev}) in this workspace to create a UTF-8 CSV template. Previewing saves no changes. Imports require review.`
                : `按当前工作区「${d.space.title}」已发布模型 v${d.space.model_rev} 动态生成 UTF-8 CSV 模板。预检在独立事务内校验并回滚，提交后由审核员复核生效。`}
          </p>
        </div>
      </div>
      {isDemo ? (
        sources.map(([title, types, steps, info], i) => (
          <details key={title} open={i === 0}>
            <summary>
              <span>0{i + 1}</span>
              <b>{title}</b>
              <small>{steps}</small>
              <span>待接入</span>
            </summary>
            <p>{info}</p>
            {types.split(',').map((k) => {
              const t = m.types.find((t) => t.key === k)
              if (!t) return null
              const csv = csvColumns(t.fields).join(',')
              return (
                <div className="srcRow" key={k}>
                  <strong>
                    {t.label}
                    <code>{k}</code>
                  </strong>
                  <div>
                    {t.fields.map((f) => (
                      <span key={f.key} title={f.key}>
                        {f.label}
                        {f.type === 'money' ? (language() === 'en' ? ' (fen)' : '（分）') : ''}
                        {f.required ? '' : language() === 'en' ? ' (optional)' : '（选填）'}
                      </span>
                    ))}
                  </div>
                  <div className="sourceTools">
                    <a
                      href={'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + csv + '\r\n')}
                      download={k + '.csv'}
                    >
                      <FileSpreadsheet size={15} /> CSV 模板
                    </a>
                    {d.actor.role === 'owner' && (
                      <button onClick={() => open(k)} aria-label={t.label + '预检 CSV'}>
                        预检
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </details>
        ))
      ) : m.types.length ? (
        <details open>
          <summary>
            <span>v{d.space.model_rev}</span>
            <b>已发布对象类型模板</b>
            <small>{m.types.length} 个类型</small>
            <span>就绪</span>
          </summary>
          <p>每个已发布类型均自动映射为标准 CSV 模板，不依赖外部业务连接器即可批量导入与预检。</p>
          {m.types.map((t) => {
            const csv = csvColumns(t.fields).join(',')
            return (
              <div className="srcRow" key={t.key}>
                <strong>
                  {t.label}
                  <code>{t.key}</code>
                </strong>
                <div>
                  {t.fields.map((f) => (
                    <span key={f.key} title={f.key}>
                      {f.label}
                      {f.type === 'money' ? (language() === 'en' ? ' (fen)' : '（分）') : ''}
                      {f.required ? '' : language() === 'en' ? ' (optional)' : '（选填）'}
                    </span>
                  ))}
                </div>
                <div className="sourceTools">
                  <a
                    href={'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + csv + '\r\n')}
                    download={t.key + '.csv'}
                  >
                    <FileSpreadsheet size={15} /> CSV 模板
                  </a>
                  {d.actor.role === 'owner' && (
                    <button onClick={() => open(t.key)} aria-label={t.label + '预检 CSV'}>
                      预检
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </details>
      ) : (
        <div className="panel">
          <Empty>当前工作区尚未发布对象类型，请先在「本体模型」定义并发布模型。</Empty>
        </div>
      )}
      {kind && (
        <FilePreview
          d={d}
          kind={kind}
          title={m.types.find((t) => t.key === kind)!.label}
          busy={busy}
          close={() => open('')}
          write={write}
          review={review}
        />
      )}
      {d.integration && (
        <>
          <h3>智脉岗位授权</h3>
          <p className="hint">本机隔离组织只映射当前流程需要的四岗。看板权限与 Agent 绑定来自智脉治理接口。</p>
          <div className="panel scroll">
            <table>
              <thead>
                <tr>
                  <th>岗位</th>
                  <th>Agent 绑定</th>
                  <th>看板授权</th>
                  <th>流程步骤</th>
                </tr>
              </thead>
              <tbody>
                {d.integration.roster.map((m) => (
                  <tr key={m.id}>
                    <td>{m.title}</td>
                    <td>{m.agent ? '已生效' : '不可用'}</td>
                    <td>{m.board ? '已生效' : '不可用'}</td>
                    <td>
                      {d.integration?.steps
                        .filter((t) => t.role === m.role)
                        .map((t) => t.code)
                        .join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!d.integration.roster.length && <p>当前无法验证岗位。</p>}
          </div>
        </>
      )}
    </div>
  )
}

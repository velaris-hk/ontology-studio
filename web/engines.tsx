import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, CircuitBoard, RefreshCw, X } from 'lucide-react'
import type { EnginePanel } from '../src/engines.ts'
import { api } from './data.ts'
import './engines.css'

const scenarios: Record<string, string> = {
  'D1011-L1': '退货物流',
  'D1010-L1': '退款到账',
  'D1012-L1': '成本分摊',
  'D1013-L1': '连续补证',
}
const titles: Record<string, string> = {
  RUNNING: '正在建模',
  QUEUED: '等待建模',
  SUCCEEDED: '草稿已生成',
  FAILED: '生成未完成',
  CANCELLED: '已取消',
  NEEDS_INPUT: '需要回答',
  ready: '装载完成',
  partial: '部分装载',
  writing: '正在装载',
  failed: '装载失败',
  answered: '已回答',
  active: '已启用',
  needs_approval: '待批准',
  succeeded: '已成功',
  running: '运行中',
  queued: '等待执行',
}
const labels: Record<string, string> = {
  sync: '同步演练数据',
  generate: '生成本体草稿',
  stage: '确认装载演练版本',
  verify: '核对双入口结果',
  question: '让 Analyst 复核',
  semantic: '同步语义目录',
  assets: '创建看板与自动化草稿',
}
function External({ href, title }: { href: string; title: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {title}
      <ArrowUpRight aria-hidden size={14} />
    </a>
  )
}
type Live = Exclude<EnginePanel['helix'], { error: string }>
function Directory({ helix, receipts }: { helix: Live; receipts: EnginePanel['receipts'] }) {
  const o = '/ontology/' + helix.ontology,
    e = '/explore/' + helix.ontology,
    st = helix.state
  const entries = [
    ['数据', ['接入数据源', '/data/new'], ['连接与同步', '/data'], ['文档集与表格', '/data/documents']],
    [
      '建模',
      ['本体与版本', o],
      ['模型生成', st?.generation ? o + '/generations/' + st.generation : o + '/generate'],
      ['来源映射', o + '/connections'],
      ['冲突审核', o + '/review'],
    ],
    [
      '图谱',
      ['探索关系', e],
      ['查看记录', e + '/records'],
      ...(st?.latest
        ? [
            ['装载详情', o + '/loads/' + st.latest.id],
            ...(st.compare ? [['对比装载', e + '?load=' + st.latest.id + '&compare=' + st.compare]] : []),
            ['规则冲突', o + '/loads/' + st.latest.id + '/rule-breaks'],
          ]
        : []),
    ],
    [
      '分析',
      ['Founder 对话', '/ask'],
      ...(helix.question?.thread
        ? [['Analyst 记录', '/ask/' + helix.ontology + '?thread=' + helix.question.thread]]
        : []),
      ['仪表盘', '/dashboards' + (receipts.assets ? '/' + receipts.assets.dashboard : '')],
    ],
    [
      '运行',
      ['自动化', '/agents' + (receipts.assets ? '/' + receipts.assets.automation : '')],
      ['工作流记录', o + '/usage'],
      ['模型设置', '/settings/ai'],
      ['运行监控', '/settings/observability'],
      ['安全与审计', '/settings/security'],
      ['工作区设置', '/settings'],
    ],
  ] as [string, ...string[][]][]
  return (
    <div className="en-directory">
      {entries.map(([category, ...items]) => (
        <div key={category}>
          <strong>{category}</strong>
          <div>
            {items.map(([name, path]) => (
              <External key={path} href={helix.origin + path} title={name} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export function Engines({ space }: { space: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [board, setBoard] = useState<EnginePanel>(),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [tools, setTools] = useState(false),
    [opened, setOpened] = useState(false)
  const [question, change] = useState('')
  const ref = useRef(false)
  const { preview, receipts } = board ?? {}
  const h = board && 'origin' in board.helix ? board.helix : undefined
  const st = h?.state,
    load = st?.latest
  const verified = !!load && load.id === receipts?.verify?.load
  const processing = !!(
    h?.checking ||
    (receipts?.foundry && h && !h.ready) ||
    (st?.phase && ['QUEUED', 'RUNNING'].includes(st.phase)) ||
    (load && ['writing', 'queued', 'reading', 'loading'].includes(load.status)) ||
    (h?.question && ['queued', 'running'].includes(h.question.status))
  )
  async function run(action = 'status', text?: string) {
    if (ref.current) return
    ref.current = true
    setBusy(action)
    setError('')
    try {
      const invoke = (verb: string) =>
        api(
          '/api/center/engines',
          space,
          verb === 'status'
            ? { action: verb }
            : { action: verb, text, stamp: preview?.stamp, target: verb === 'stage' ? st?.version : load?.id },
        )
      if (action === 'sync' && !receipts?.semantic && board?.nvidia) setBoard(await invoke('semantic'))
      setBoard(await invoke(action))
      if (text) change('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      ref.current = false
      setBusy('')
    }
  }
  useEffect(() => {
    if (!opened || busy || !processing || error) return
    const timer = setTimeout(() => void run(), 6500)
    return () => clearTimeout(timer)
  }, [opened, busy, processing, board, error])
  const next = !receipts?.foundry
    ? 'sync'
    : !st?.generation || ['FAILED', 'CANCELLED'].includes(st.phase || '')
      ? 'generate'
      : st.version && (!load || load.status === 'failed')
        ? 'stage'
        : load?.status === 'ready' && !verified
          ? 'verify'
          : verified && !h?.question
            ? 'question'
            : verified && !receipts?.assets && load?.current
              ? 'assets'
              : ''
  const action = (key: string, primary = false) => (
    <button
      className={primary ? 'primary' : ''}
      type="button"
      disabled={
        !!busy || !preview || (!h && key !== 'semantic') || (key === 'generate' && (!h?.ready || !h.model))
      }
      onClick={() => void run(key)}
    >
      {busy === key ? '处理中…' : labels[key]}
    </button>
  )
  const headline = verified
    ? '两条入口已核对'
    : load
      ? titles[load.status] || load.status
      : st?.phase
        ? titles[st.phase] || st.phase
        : h?.ready
          ? '资料已就绪'
          : receipts?.foundry
            ? '正在解析资料'
            : '确认同步范围'
  return (
    <>
      <button
        type="button"
        onClick={() => {
          dialog.current?.showModal()
          setOpened(true)
          void run()
        }}
      >
        <CircuitBoard size={16} />
        本体引擎
      </button>
      <dialog className="engine-panel" aria-labelledby="en-title" ref={dialog} onClose={() => setOpened(false)}>
        <header>
          <h2 id="en-title">本体引擎</h2>
          <div className="row">
            <button type="button" aria-label="刷新引擎" onClick={() => void run()} disabled={!!busy}>
              <RefreshCw size={15} />
            </button>
            <button type="button" aria-label="关闭引擎" onClick={() => dialog.current?.close()}>
              <X size={16} />
            </button>
          </div>
        </header>
        <div className="en-content">
          <div className="en-tabs">
            <button aria-pressed={!tools} onClick={() => setTools(false)}>
              皓湖演练
            </button>
            <button aria-pressed={tools} onClick={() => setTools(true)}>
              原生工具
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          {!board && !error && <p role="status">正在连接本机服务…</p>}
          {board && 'error' in board.helix && <p role="alert">Helix Foundry · {board.helix.error}</p>}
          {board &&
            receipts &&
            (tools ? (
              <>
                {h && (
                  <>
                    <h3>Helix Foundry</h3>
                    <Directory helix={h} receipts={receipts} />
                  </>
                )}
                <h3>NVIDIA Auto Ontology</h3>
                <div className="en-shortcuts">
                  <External href="http://127.0.0.1:39897/terms" title="术语目录" />
                  <External href="http://127.0.0.1:39897/discovery" title="语义发现" />
                  <External href="http://127.0.0.1:39897/settings/import-export" title="导入与导出" />
                </div>
                <p>原生工具在新窗口打开，沿用各自的本机权限。操作仅用于独立演练环境。</p>
              </>
            ) : (
              <>
                {board.reason && <p role="alert">{board.reason}</p>}
                {preview && (
                  <>
                    <section className="en-summary">
                      <small>皓湖电商　·　{preview.tag.split(' ').slice(0, 2).join('　')}</small>
                      <h3 aria-live="polite">{headline}</h3>
                      <ol>
                        {[
                          ['同步资料', h?.ready],
                          ['生成本体', !!st?.version],
                          ['确认装载', load?.status === 'ready'],
                          ['核对结果', verified],
                        ].map(([label, done], i) => (
                          <li key={i} data-done={!!done}>
                            <span>{done ? <Check size={13} /> : i + 1}</span>
                            {label}
                          </li>
                        ))}
                      </ol>
                    </section>
                    <details className="en-data">
                      <summary>
                        {preview.rows.length} 条已签收演练 · 工作流和 Agent 各 {preview.rows.length / 2} 条
                      </summary>
                      <table>
                        <thead>
                          <tr>
                            <th>场景</th>
                            <th>入口</th>
                            <th>退回</th>
                            <th>经营贡献</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.rows.map((row) => (
                            <tr key={row.exercise}>
                              <td>{scenarios[row.scenario]}</td>
                              <td>{row.entry === 'native' ? '工作流' : 'Agent'}</td>
                              <td>{row.returned} 次</td>
                              <td>¥{(row.contribution_fen / 100).toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p>成对演练，金额不能跨入口相加。快照 {preview.stamp.slice(0, 12)}</p>
                    </details>
                    <div className="en-engine">
                      <strong>Helix Foundry</strong>
                      <span>{h?.model || (h?.checking ? '模型探测中' : h ? '请设置模型' : '未连接')}</span>
                    </div>
                    <div className="en-engine">
                      <strong>NVIDIA Auto Ontology</strong>
                      <span>
                        {!board.nvidia
                          ? '未连接'
                          : receipts.semantic
                            ? receipts.semantic.columns + ' 个字段 · 术语与公式已回读'
                            : '待同步语义目录'}
                      </span>
                    </div>
                    {h && (
                      <>
                        {st?.phase === 'RUNNING' && (
                          <p>正在执行第 {st.step || 1} 步，可关闭窗口，稍后查看结果。</p>
                        )}
                        {st?.questions?.map((q, i) => (
                          <p key={i}>{q}</p>
                        ))}
                        {st?.generation && (
                          <div className="en-shortcuts">
                            <External
                              title={st.version ? '审核版本与来源' : '查看建模过程与追问'}
                              href={
                                h.origin +
                                '/ontology/' +
                                h.ontology +
                                (st.version ? '/versions/' + st.version : '/generations/' + st.generation)
                              }
                            />
                            {load && (
                              <External
                                href={h.origin + '/explore/' + h.ontology + '?load=' + load.id}
                                title="打开图谱"
                              />
                            )}
                          </div>
                        )}
                        {verified && (
                          <p className="en-ok">
                            {receipts.verify?.rows} 条结果和 {receipts.verify?.links}{' '}
                            条关系均已回溯到源表。图谱逐条重算经营贡献，差异为 0。
                          </p>
                        )}
                        {verified && receipts.verify?.trace && (
                          <div className="en-shortcuts">
                            {receipts.verify.trace.map((t) => (
                              <External
                                key={t.entry}
                                href={
                                  h.origin + '/ontology/' + h.ontology + '/usage/' + t.flow + '/runs/' + t.run
                                }
                                title={t.entry === 'agent' ? 'Agent · MCP 回执' : '工作流 · API 回执'}
                              />
                            ))}
                          </div>
                        )}
                        {h.question && (
                          <div className="en-answer">
                            <strong>Analyst · {titles[h.question.status] || h.question.status}</strong>
                            {h.question.text && (
                              <>
                                <p>{h.question.text}</p>
                                <small>
                                  {h.question.queries} 次查询 · {h.question.citations} 处引用　
                                  {h.question.thread && (
                                    <External
                                      title="查看完整回答与来源"
                                      href={h.origin + '/ask/' + h.ontology + '?thread=' + h.question.thread}
                                    />
                                  )}
                                </small>
                              </>
                            )}
                          </div>
                        )}
                        {verified && (
                          <details className="en-data">
                            <summary>向 Analyst 提问</summary>
                            <form
                              onSubmit={(e) => {
                                e.preventDefault()
                                void run('question', question.trim())
                              }}
                            >
                              <label>
                                问题将发送至当前模型，仅填写演练内容。
                                <input
                                  placeholder="例如，哪个场景发生了两次补证？"
                                  value={question}
                                  disabled={!!busy}
                                  maxLength={600}
                                  onChange={(e) => change(e.target.value)}
                                />
                              </label>
                              <button disabled={processing || !!busy || question.trim().length < 2}>
                                提交问题
                              </button>
                            </form>
                          </details>
                        )}
                        {h.automation && (
                          <p>
                            手动同步任务 · {titles[h.automation.status] || h.automation.status}{' '}
                            {h.automation.lastRun &&
                              ' · 最近执行' +
                                (titles[h.automation.lastRun.status] || h.automation.lastRun.status)}
                          </p>
                        )}
                      </>
                    )}
                    {next === 'sync' && (
                      <p>
                        仅同步上方合成演练的节点、金额和退回次数。原单、凭证及人员信息不外发。后续建模与问答将调用已配置的模型。
                      </p>
                    )}
                    {next === 'stage' && (
                      <p>
                        请先审核版本与来源。首版会成为本地演练图谱的当前版本，后续版本只做预览。智脉线上规则保持原样。
                      </p>
                    )}
                    <div className="en-controls">
                      {next && action(next, true)}
                      {!next && <button onClick={() => setTools(true)}>打开原生工具</button>}
                      {board.nvidia && !receipts.semantic && action('semantic')}
                    </div>
                    <details className="en-data">
                      <summary>同步记录与重试</summary>
                      <p>
                        数据库 ·{' '}
                        {h?.feed
                          ? h.feed.status.replace('CONNECTOR_SYNC_STATUS_', '') +
                            ' · ' +
                            h.feed.rowsSynced +
                            ' 行'
                          : '暂无同步'}
                      </p>
                      {receipts.semantic && <code>{receipts.semantic.formula}</code>}
                      <div className="en-controls">
                        {next !== 'sync' && action('sync')}
                        {receipts.semantic && action('semantic')}
                        {verified && action('verify')}
                      </div>
                    </details>
                  </>
                )}
              </>
            ))}
        </div>
      </dialog>
    </>
  )
}

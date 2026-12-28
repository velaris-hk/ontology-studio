import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  Box,
  Check,
  ClipboardCheck,
  Copy,
  Database,
  History,
  KeyRound,
  Layers,
  Lock,
  Play,
  Plus,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react'
import { active, api, published, type Data, type Write } from './data.ts'
import { Empty, Modal, Status } from './ui.tsx'
import { Input } from './forms.tsx'

type PlaygroundOutput = {
  resolved: {
    bindingId: string
    snapshotId: string
    modelRelease: string
    validUntil: string
    traceId: string
    facts: unknown[]
  }
  verified: {
    valid: boolean
    validUntil: string
    traceId: string
  }
}

export function Platform({
  d,
  write,
  busy,
  go,
  openWorkspace,
  switchSpace,
}: {
  d: Data
  write: Write
  busy: boolean
  go: (page: string) => void
  openWorkspace: () => void
  switchSpace: (id: string) => void
}) {
  const m = published(d)
  const owner = d.actor.role === 'owner'
  const visitor = d.actor.role === 'viewer'
  const pubSources = d.sources.filter((s) => s.state === 'published').length
  const pendingSources = d.sources.filter((s) => s.state === 'pending').length
  const activeBindings = d.platform?.bindingsActive ?? 0
  const totalBindings = d.platform?.bindingsTotal ?? 0
  const apps = d.platform?.apps ?? []

  // Playground state
  const defaultObj =
    d.objects.find((o) => active(d, o).length > 0) ?? d.objects[0]
  const [objId, setObjId] = useState(defaultObj?.id ?? '')
  const target = d.objects.find((o) => o.id === objId) ?? defaultObj
  const targetType = m.types.find((t) => t.key === target?.kind)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [purpose, setPurpose] = useState('studio.playground')
  const [running, setRunning] = useState(false)
  const [playResult, setPlayResult] = useState<PlaygroundOutput>()
  const [playError, setPlayError] = useState('')
  const [copiedCurl, setCopiedCurl] = useState(false)

  // App issuance modal state
  const [issueOpen, setIssueOpen] = useState(false)
  const [minted, setMinted] = useState<{ id: string; purpose: string; token: string }>()
  const [copiedToken, setCopiedToken] = useState(false)

  useEffect(() => {
    if (!target || !targetType) {
      setSelectedPaths([])
      return
    }
    const pubProps = [...new Set(active(d, target).map((f) => f.property))]
    const initial = pubProps.length
      ? pubProps.slice(0, 3)
      : targetType.fields.slice(0, 2).map((f) => f.key)
    setSelectedPaths(initial)
    setPlayResult(undefined)
    setPlayError('')
  }, [target?.id, d.space.id, d.space.model_rev])

  const togglePath = (key: string) => {
    setSelectedPaths((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    )
  }

  const payload =
    target && d.space.model_rev > 0
      ? {
          purpose: purpose.trim() || 'studio.playground',
          consumerRef: 'playground/' + target.code,
          object: {
            type: target.kind,
            namespace: target.namespace,
            key: target.code,
          },
          paths: selectedPaths.length ? selectedPaths : targetType?.fields.slice(0, 1).map((f) => f.key) ?? [],
          modelRelease: 'v' + d.space.model_rev,
        }
      : null

  const curlSnippet = payload
    ? `curl -sS -X POST "${window.location.origin}/v1/resolve?space=${d.space.id}" \\\n  -H "Authorization: Bearer <app_id>.<app_key>" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(payload)}'`
    : `curl -sS -X POST "${window.location.origin}/v1/resolve?space=${d.space.id}" \\\n  -H "Authorization: Bearer <app_id>.<app_key>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"purpose":"app.read","consumerRef":"app/item-1","object":{"type":"TypeKey","namespace":"${d.space.id}","key":"CODE-1"},"paths":["fieldKey"],"modelRelease":"v1"}'`

  const runPlayground = async () => {
    if (!payload || !payload.paths.length) return
    setRunning(true)
    setPlayError('')
    setPlayResult(undefined)
    try {
      const out = (await api('/api/playground/resolve', d.space.id, payload)) as PlaygroundOutput
      setPlayResult(out)
    } catch (e) {
      setPlayError(e instanceof Error ? e.message : '取证试跑失败')
    } finally {
      setRunning(false)
    }
  }

  const submitApp = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const id = String(form.get('id') ?? '').trim()
    const appPurpose = String(form.get('purpose') ?? '').trim()
    void write('/api/apps', { id, purpose: appPurpose }, (res) => {
      setIssueOpen(false)
      setCopiedToken(false)
      setMinted({ id: res.id, purpose: res.purpose, token: res.token })
    })
  }

  const capabilities = [
    {
      icon: Layers,
      title: '多工作区隔离',
      metric: `${d.workspaces.length} 个工作区`,
      detail: `当前空间 ${d.space.id}。不同工作区的模型版本、对象图谱、证据与审计流完全物理隔离。`,
      action: owner ? '新建空白工作区' : undefined,
      onClick: openWorkspace,
    },
    {
      icon: Box,
      title: '可演进本体模型',
      metric: d.space.model_rev ? `v${d.space.model_rev} · ${m.types.length} 类型` : '未发布',
      detail: `草稿编辑带乐观锁控制，支持 ${m.links.length} 种关系定义与向前兼容发布校验。`,
      action: '管理本体模型',
      onClick: () => go('model'),
    },
    {
      icon: ClipboardCheck,
      title: '事实溯源与双人复核',
      metric: `${pubSources} 已发布` + (!visitor ? ` · ${pendingSources} 待审` : ''),
      detail: '数据库级约束禁止提交人自审，保留字段原文摘录，撤销后立即使关联绑定失效。',
      action: !visitor ? '进入资料审核' : undefined,
      onClick: () => go('review'),
    },
    {
      icon: ShieldCheck,
      title: '时效取证绑定引擎',
      metric: visitor ? '按需签发快照' : `${activeBindings} 生效 · ${totalBindings} 累计`,
      detail: '外部读取自动签发独立 bindingId 与 snapshotId（最长 15 分钟），策略或事实变更即触发复核失败。',
      action: '查看对象图谱',
      onClick: () => go('graph'),
    },
    {
      icon: Database,
      title: '结构化导入与预检',
      metric: `${m.types.length} 类动态模板`,
      detail: '按任意工作区已发布类型自动生成 UTF-8 CSV 模板，支持事务回滚预检与来源幂等去重。',
      action: !visitor ? '进入数据接入' : undefined,
      onClick: () => go('sources'),
    },
    {
      icon: History,
      title: '事务级审计与可见域',
      metric: visitor ? '仅业务可见域' : `${d.history.length} 条审计记录`,
      detail: '区分 business 与 finance 两级可见范围，所有建模、审批、绑定与查证操作同事务留痕。',
      action: !visitor ? '查看变更记录' : undefined,
      onClick: () => go('audit'),
    },
  ]

  const hasBusinessPack = d.scenarios.length > 0 || !!d.integration

  return (
    <div className="platform">
      {/* Architecture & Business Decoupling Overview */}
      <section className="panel platformArch">
        <div className="actions">
          <div>
            <h2>通用本体核心基座与业务解耦架构</h2>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              底层本体服务不依赖任何特定行业或流程代码。任意工作区均可独立完成建模、事实治理、CSV 预检与标准 API 取证，业务场景包与外部连接器按工作区按需挂载。
            </p>
          </div>
          {owner && (
            <button className="primary" onClick={openWorkspace}>
              <Plus size={15} />
              新建空白工作区
            </button>
          )}
        </div>

        <div className="archLayers">
          <div className="archLayer archUpper">
            <div className="archLabel">
              <strong>上层业务挂载（按工作区可选插拔）</strong>
              <small>工作区{' · '}{d.space.title} ({d.space.id})</small>
            </div>
            <div className="archItems">
              {hasBusinessPack ? (
                <>
                  <div className="archSlot mounted">
                    <span>示例领域包</span>
                    <strong>
                      {d.space.title} · {d.scenarios.length} 个合成演练场景
                    </strong>
                  </div>
                  <div className="archSlot mounted">
                    <span>外部流程连接器</span>
                    <strong>
                      {d.integration
                        ? `${d.integration.name}（${d.integration.online ? '已连接' : '待核对'}）`
                        : '未连接（独立模式）'}
                    </strong>
                  </div>
                </>
              ) : (
                <div className="archSlot clean">
                  <span>纯独立基座模式</span>
                  <strong>当前工作区未挂载任何外部业务包或流程连接器，零业务耦合运行</strong>
                </div>
              )}
              <div className="archSlot">
                <span>工作区切换验证</span>
                <div className="wsSwitchRow">
                  {d.workspaces.map((w) => (
                    <button
                      key={w.id}
                      className="wsChip"
                      translate={['studio', 'haohu'].includes(w.id) ? 'yes' : 'no'}
                      aria-pressed={w.id === d.space.id}
                      onClick={() => {
                        if (w.id !== d.space.id) switchSpace(w.id)
                      }}
                    >
                      {w.title}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="archBoundary">
            <span>标准业务无关契约边界</span>
            <code>POST /v1/resolve</code>
            <code>POST /v1/bindings/check</code>
            <code>POST /v1/evidence/open</code>
            <code>POST /api/import/preview</code>
          </div>

          <div className="archLayer archCore">
            <div className="archLabel">
              <strong>底层本体核心基座（零业务耦合，所有工作区共享）</strong>
              <small>src/catalog · src/bindings · src/csv · src/apps · db/001-core.sql</small>
            </div>
            <div className="coreModules">
              <span>多空间隔离 (spaces)</span>
              <span>模型版本发布 (releases)</span>
              <span>实体与关系图谱 (objects / links)</span>
              <span>双人审核与证据 (sources / evidence)</span>
              <span>时效快照绑定 (bindings)</span>
              <span>全链路事务审计 (audit)</span>
            </div>
          </div>
        </div>
      </section>

      {/* 6 Core Capabilities Live Matrix */}
      <section className="capGrid" aria-label="核心平台能力">
        {capabilities.map(({ icon: Icon, title, metric, detail, action, onClick }) => (
          <div className="capCard" key={title}>
            <div className="capHead">
              <span className="capIcon">
                <Icon size={18} />
              </span>
              <div>
                <h3>{title}</h3>
                <strong className="capMetric">{metric}</strong>
              </div>
            </div>
            <p>{detail}</p>
            {action && onClick && (
              <button className="text capAction" onClick={onClick}>
                {action}
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        ))}
      </section>

      {/* Open API Interactive Playground & Standard Contract */}
      <div className="platformSplit">
        <section className="panel playground">
          <div className="actions">
            <div>
              <h2>开放取证引擎在线试跑</h2>
              <p className="hint" style={{ margin: '3px 0 0' }}>
                按外部只读应用权限（仅 business 可见域）直接调用当前工作区的真实取证与绑定校验引擎。
              </p>
            </div>
          </div>

          {d.objects.length && d.space.model_rev > 0 ? (
            <div className="playForm">
              <div className="pair">
                <label>
                  目标对象（当前工作区）
                  <select value={target?.id ?? ''} onChange={(e) => setObjId(e.target.value)}>
                    {d.objects.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title} · {o.code} ({o.kind})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  调用用途 (purpose)
                  <input
                    value={purpose}
                    maxLength={80}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="如 order.read"
                  />
                </label>
              </div>

              {targetType && (
                <div>
                  <span className="fieldPickLabel">请求取证字段 (paths)</span>
                  <div className="fieldPicks">
                    {targetType.fields.map((f) => (
                      <label className="check fieldCheck" key={f.key}>
                        <input
                          type="checkbox"
                          checked={selectedPaths.includes(f.key)}
                          onChange={() => togglePath(f.key)}
                        />
                        {f.label}
                        <code>{f.key}</code>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="actions">
                {owner ? (
                  <button
                    className="primary"
                    disabled={running || busy || !selectedPaths.length}
                    onClick={() => void runPlayground()}
                  >
                    <Play size={14} />
                    {running ? '正在取证并核验…' : '试跑 /v1/resolve + check'}
                  </button>
                ) : (
                  <small>切换至「建模管理员」可在线执行实时取证试跑。</small>
                )}
                {payload && (
                  <small>
                    模型 {payload.modelRelease} · 命名空间 {payload.object.namespace}
                  </small>
                )}
              </div>

              {playError && (
                <div className="warning" role="alert">
                  取证拦截：{playError}（提示：若所选字段无已发布依据或仅限财务可见，外部应用接口会按策略拒绝返回）
                </div>
              )}

              {playResult && (
                <div className="playOut">
                  <div className="playBadges">
                    <Status value="published" />
                    <span>
                      绑定 <code>{playResult.resolved.bindingId.slice(0, 8)}…</code>
                    </span>
                    <span>
                      快照 <code>{playResult.resolved.snapshotId.slice(0, 8)}…</code>
                    </span>
                    <span>校验 {playResult.verified.valid ? '有效' : '失效'}</span>
                  </div>
                  <pre>{JSON.stringify(playResult.resolved, null, 2)}</pre>
                </div>
              )}
            </div>
          ) : (
            <Empty>
              当前工作区尚无已发布模型或业务对象，请先在「本体模型」发布类型并创建对象后试跑取证接口。
            </Empty>
          )}
        </section>

        <section className="panel contract">
          <div className="actions">
            <div>
              <h2>标准只读取证契约</h2>
              <p className="hint" style={{ margin: '3px 0 0' }}>
                任何外部系统、报表服务或 AI Agent 均可凭最小权限 Bearer 凭证直接接入。
              </p>
            </div>
          </div>

          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>接口路径</th>
                  <th>核心能力</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code>POST /v1/resolve</code>
                  </td>
                  <td>按对象键与模型版本解析已发布事实，返回字段级证据并签发时效绑定与快照</td>
                </tr>
                <tr>
                  <td>
                    <code>POST /v1/bindings/check</code>
                  </td>
                  <td>校验绑定是否在有效期内、模型版本及引用证据与策略是否发生漂移</td>
                </tr>
                <tr>
                  <td>
                    <code>POST /v1/evidence/open</code>
                  </td>
                  <td>核验绑定有效后按 evidenceId 查阅授权原文摘录并记录审计 traceId</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="curlBlock">
            <div className="actions">
              <span className="inline" style={{ gap: 6 }}>
                <Terminal size={14} />
                <strong>当前工作区调用示例</strong>
              </span>
              <button
                className="text"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(curlSnippet)
                    setCopiedCurl(true)
                    setTimeout(() => setCopiedCurl(false), 1600)
                  } catch {
                    /* ignore clipboard errors */
                  }
                }}
              >
                {copiedCurl ? <Check size={14} /> : <Copy size={14} />}
                {copiedCurl ? '已复制' : '复制 curl'}
              </button>
            </div>
            <pre>{curlSnippet}</pre>
          </div>
        </section>
      </div>

      {/* External Read-Only App Credentials Management */}
      {owner && (
        <section className="panel">
          <div className="actions">
            <div>
              <h2>外部只读应用凭证</h2>
              <p className="hint" style={{ margin: '3px 0 0' }}>
                按工作区与授权用途签发独立凭证，仅授权读取当前空间 business 范围事实，停用后下次请求立即拦截（401）。
              </p>
            </div>
            <button onClick={() => setIssueOpen(true)}>
              <KeyRound size={15} />
              签发应用凭证
            </button>
          </div>

          {minted && (
            <div className="tokenBanner" role="status">
              <div className="actions">
                <strong className="inline" style={{ gap: 6 }}>
                  <Lock size={15} />
                  已为 {minted.id}（{minted.purpose}）签发凭证，密钥仅展示一次
                </strong>
                <button className="icon" aria-label="关闭提示" onClick={() => setMinted(undefined)}>
                  <X size={15} />
                </button>
              </div>
              <div className="ticket">
                <code>Authorization: Bearer {minted.token}</code>
                <button
                  className="icon"
                  aria-label="复制凭证"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText('Bearer ' + minted.token)
                      setCopiedToken(true)
                    } catch {
                      /* ignore */
                    }
                  }}
                >
                  {copiedToken ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
            </div>
          )}

          {apps.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>应用标识</th>
                    <th>授权用途 (purpose)</th>
                    <th>隔离空间</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {apps.map((app) => (
                    <tr key={app.id}>
                      <td>
                        <strong>{app.id}</strong>
                      </td>
                      <td>
                        <code>{app.purpose}</code>
                      </td>
                      <td>
                        <code>{app.space}</code>
                      </td>
                      <td>
                        <Status value={app.enabled ? 'enabled' : 'disabled'} />
                      </td>
                      <td>
                        {app.enabled ? (
                          <button
                            className="text"
                            disabled={busy}
                            onClick={() => void write('/api/apps/disable', { id: app.id })}
                          >
                            停用凭证
                          </button>
                        ) : (
                          <span className="muted">已停用</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              当前工作区尚未签发外部只读应用凭证。点击右上角「签发应用凭证」即可为分析工具或外部 Agent 授权。
            </Empty>
          )}
        </section>
      )}

      {issueOpen && (
        <Modal title="签发外部只读应用凭证" close={() => setIssueOpen(false)}>
          <form onSubmit={submitApp}>
            <p>
              为工作区「{d.space.title}」（{d.space.id}）签发仅可调用 <code>/v1/*</code> 只读取证接口的应用凭证。
            </p>
            <Input
              title="应用标识（2–51 位小写英文、数字、横线或下划线）"
              name="id"
              pattern="[a-z0-9][a-z0-9_\-]{1,50}"
              placeholder="如 bi-analyst"
            />
            <Input title="授权用途 (purpose)" name="purpose" placeholder="如 order.read" />
            <p className="hint">凭证仅授予当前工作区 business 范围只读权限，不可访问管理接口或其他工作区。</p>
            <footer>
              <button type="button" onClick={() => setIssueOpen(false)}>
                取消
              </button>
              <button className="primary" disabled={busy}>
                确认签发
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  )
}

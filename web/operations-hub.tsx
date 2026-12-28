import { askForConfirmation, language, searchText } from './i18n/locale.ts'
import { RuntimeDesk } from './runtime-desk.tsx'
import { ReleaseDesk, LimitsDesk, Launch } from './release-desk.tsx'
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  ChevronRight,
  Clock3,
  FileJson,
  FlaskConical,
  GitBranch,
  Hand,
  Layers3,
  Play,
  RotateCw,
  ShieldCheck,
} from 'lucide-react'
import type { TaskView } from '../src/flow-tasks.ts'
import type { Diagram } from '../modules/flow.ts'
import type { CatalogView } from '../src/developer.ts'
import type { LabResult } from '../src/compatibility.ts'
import type { Assessment } from '../src/tuning.ts'
import { examples } from '../solutions/market.ts'
import { api } from './data.ts'
type Common = { space: string; wait: (task: () => Promise<void>) => Promise<void>; say: (text: string) => void }
const names = {
  queued: '等待执行',
  running: '后台执行中',
  manual: '人工接管',
  question: '需要回答',
  failed: '执行中断',
  ready: '已完成',
  approval: '等待审核',
  cancelled: '已结束',
}
const stages = {
  draft: '待提交',
  pending: '待审核',
  published: '已发布',
  rejected: '已退回',
  archived: '已归档',
}
const when = (t: string) =>
  new Date(t).toLocaleString(language(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const label = (t: TaskView) =>
  t.state === 'ready' && t.kind === 'plan' && t.release
    ? stages[t.release as keyof typeof stages]
    : names[t.state]

export function Operations({
  space,
  wait,
  say,
  initial,
  open,
  edit,
  start,
}: Common & {
  initial: string
  open: (k: string) => Promise<void>
  edit: (g: Diagram) => void
  start: () => void
}) {
  const [runtime, showRuntime] = useState<string | null>(null)
  const [desk, setDesk] = useState<string | null>(initial.startsWith('rollout:') ? initial.slice(8) : null)
  const [tasks, set] = useState<TaskView[]>([]),
    [selected, pick] = useState(initial.replace(/^metrics:/, '')),
    [answer, reply] = useState('')
  const [data, stats] = useState<{ model: boolean; items: Assessment[] }>({ model: false, items: [] })
  const [metrics, show] = useState(initial.startsWith('metrics:')),
    [model, allow] = useState(false),
    [filter, search] = useState('')
  const sequence = useRef(0)
  const visible = tasks.filter((t) => (t.summary + label(t) + t.id).includes(filter))
  const task = visible.find((t) => t.id === selected) ?? visible[0]
  useEffect(() => {
    if (!selected && task && !metrics) pick(task.id)
  }, [task?.id, metrics, selected])
  const reports = data.items.filter((i) => i.title.includes(filter))
  const item = reports.find((i) => i.id === selected) ?? reports[0]
  const call = (x: object) => api('/api/flow-tasks', space, x)
  const load = async () => {
    const seq = ++sequence.current
    if (metrics) {
      const value = await api('/api/tuning', space, { action: 'status' })
      if (sequence.current === seq) stats(value)
    } else {
      const value = await call({ action: 'status' })
      if (sequence.current === seq) set(value.tasks)
    }
  }
  useEffect(() => {
    void wait(load)
    const timer =
      metrics || desk !== null
        ? undefined
        : setInterval(() => {
            if (!document.hidden) void load().catch(() => say('任务更新中断，请刷新'))
          }, 2000)
    return () => {
      sequence.current++
      clearInterval(timer)
    }
  }, [metrics, space, desk])
  const select = (id: string) => {
    pick(id)
    reply('')
    say('')
  }
  const act = (action: string) =>
    wait(async () => {
      const r = await call({
        action,
        id: task.id,
        revision: task.revision,
        ...(action === 'resume' && answer.trim() ? { question: answer.trim() } : {}),
      })
      if (r.graph) {
        edit(r.graph)
        return
      }
      reply('')
      await load()
    })
  const trial = () =>
    wait(async () => {
      const r = await api('/api/tuning', space, {
        action: 'trial',
        id: item.id,
        evidence: item.evidence,
        model,
      })
      await open(r.flow + '-' + r.version)
      say('优化方案已试跑并提交独立审核，原版本仍然生效')
    })
  if (runtime !== null)
    return (
      <RuntimeDesk
        key={space}
        space={space}
        initialTrace={runtime}
        owner
        wait={wait}
        say={say}
        back={() => showRuntime(null)}
      />
    )
  if (desk !== null)
    return (
      <ReleaseDesk
        owner
        space={space}
        wait={wait}
        say={say}
        initial={desk}
        back={() => {
          setDesk(null)
          say('')
        }}
      />
    )
  const running = task && ['queued', 'running'].includes(task.state)
  const mine = task && ['question', 'manual', 'failed'].includes(task.state)
  return (
    <div className="oh">
      <div className="oh-title">
        <div>
          <h2>实施运营</h2>
          <p>跟踪后台进度，处理需要判断的问题，验证改进是否有效。</p>
        </div>
        <button onClick={() => void wait(load)}>
          <RotateCw size={15} />
          刷新
        </button>
        <button
          onClick={() => {
            setDesk('')
            say('')
          }}
        >
          <ShieldCheck size={15} />
          持续运营
        </button>
        <button
          onClick={() => {
            say('')
            showRuntime('')
          }}
        >
          <Activity size={15} />
          企业运行
        </button>
        <button className="fc-main" onClick={start}>
          新建编排
          <ArrowRight size={16} />
        </button>
      </div>
      <div className="oh-nav">
        {['实施任务', '运行优化'].map((name, i) => (
          <button
            key={name}
            aria-pressed={metrics === !!i}
            onClick={() => {
              show(!!i)
              search('')
              select('')
            }}
          >
            {name}
          </button>
        ))}
        <input
          type="search"
          aria-label="筛选任务或编排"
          placeholder="搜索名称或状态"
          value={filter}
          onChange={(e) => {
            search(e.target.value)
            reply('')
          }}
        />
      </div>
      <div className="oh-grid">
        <div className="oh-inbox" aria-label="运行列表">
          {metrics
            ? reports.map((m) => (
                <button key={m.id} aria-pressed={m === item} onClick={() => select(m.id)}>
                  <Activity />
                  <span>
                    <b>
                      {m.title} · V{m.version}
                    </b>
                    <small>
                      {m.count} 次运行 · {m.tips.length ? m.tips.length + ' 项建议' : '跟踪中'}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))
            : visible.map((t) => (
                <button key={t.id} aria-pressed={task === t} onClick={() => select(t.id)}>
                  {t.kind === 'run' ? <Play /> : <GitBranch />}
                  <span>
                    <b>{t.summary}</b>
                    <small>
                      {when(t.changed_at)} · {t.id.slice(0, 6)}
                    </small>
                  </span>
                  <em data-attention={['question', 'failed'].includes(t.state)}>{label(t)}</em>
                </button>
              ))}
        </div>
        {metrics ? (
          item ? (
            <section className="oh-sheet">
              <div className="oh-caption">
                <Activity size={16} />
                发布版 · V{item.version}　/　最近 {item.count} 次正式运行
              </div>
              <h3>{item.title}</h3>
              <p>
                成功 {item.count - item.failed} 次，失败 {item.failed} 次。试跑不计入运行指标。
                {item.count < 5 ? '当前样本较少，建议仅供试跑。' : ''}
              </p>
              {item.previous && (
                <div className="oh-table">
                  <table>
                    <thead>
                      <tr>
                        <th>实际效果</th>
                        <th>成功 / 运行</th>
                        <th>每次告警</th>
                        <th>平均执行</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[item.previous, item].map((row, i) => (
                        <tr key={i}>
                          <td>V{i ? item.version : item.previous?.source}</td>
                          <td>
                            {row.count - row.failed} / {row.count}
                          </td>
                          <td>{row.count ? (row.warnings / row.count).toFixed(1) : '—'}</td>
                          <td>{row.meanMs === undefined || !row.count ? '—' : row.meanMs + ' ms'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <small>原版为提交试跑时的基线。输入及检查项可能不同，结果仅供比较。</small>
                </div>
              )}
              <div className="oh-suggest">
                <b>优化建议</b>
                {(!item.tips.length || !!item.failed) && <p>{item.signal}</p>}
                {item.tips.length ? (
                  <>
                    {item.tips.map((t) => (
                      <p key={t}>{t}</p>
                    ))}
                    {data.model && (
                      <label>
                        <input type="checkbox" checked={model} onChange={(e) => allow(e.target.checked)} />
                        由模型选择方案，仅发送匿名统计和改进类型
                      </label>
                    )}
                    {!item.watching && (
                      <div className="oh-actions">
                        <button className="fc-main" onClick={trial}>
                          试跑并提交审核
                          <ArrowRight size={15} />
                        </button>
                        <small>通过后自动运行一次</small>
                      </div>
                    )}
                  </>
                ) : (
                  <p>{item.reason}</p>
                )}
              </div>
              {(item.monitorable || (item.watching && item.tips.length > 0)) && (
                <Launch
                  key={item.id}
                  space={space}
                  item={item}
                  model={model}
                  wait={wait}
                  done={(id) => {
                    setDesk(id)
                    say('申请已提交，等待另一位审核人确认')
                  }}
                />
              )}
              <h4>模块表现</h4>
              <div className="oh-table">
                <table>
                  <thead>
                    <tr>
                      <th>模块</th>
                      <th>成功 / 调用</th>
                      <th>平均耗时</th>
                      <th>告警</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.metrics.map((m) => (
                      <tr key={m.id}>
                        <td>
                          {m.title}
                          <small> v{m.version}</small>
                        </td>
                        <td>
                          {m.n - m.errors} / {m.n}
                        </td>
                        <td>{m.ms} ms</td>
                        <td>{m.warnings}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : (
            <p>运行已发布的编排后，可在这里查看效果。</p>
          )
        ) : task ? (
          <section className="oh-sheet" key={task.id}>
            <div className="oh-caption">
              <Clock3 size={16} />
              {task.kind === 'plan' ? '后台自主编排' : '已审优化执行'}　/　{label(task)}
            </div>
            <h3>{task.summary}</h3>
            <div className="oh-track" aria-label="执行进度" data-running={running}>
              {Array.from({ length: task.total || 5 }, (_, i) => (
                <i key={i} data-on={i < task.completed} data-active={i === task.completed} />
              ))}
            </div>
            <div className="oh-split">
              <small>
                {task.total
                  ? task.completed + ' / ' + task.total + ' 个节点'
                  : running
                    ? '正在准备编排'
                    : '尚未生成编排'}{' '}
                · 执行 {task.attempts} 次
              </small>
              <small>{when(task.changed_at)}</small>
            </div>
            <div className="oh-suggest" aria-live="polite">
              <b>{task.state === 'question' ? '请确认业务要求' : label(task)}</b>
              <p>
                {task.kind === 'plan' && task.state === 'ready' && task.release !== 'draft'
                  ? '已交给编排版本管理。'
                  : task.note || '任务已入队，关闭页面后仍会继续。'}
              </p>
              {mine && task.kind === 'plan' && (
                <>
                  <button
                    onClick={() =>
                      void wait(async () => {
                        const r = await call({ action: 'read', id: task.id, revision: task.revision })
                        reply(r.question)
                        if (!r.question) say('这次只提交了附件，请直接补充需求')
                      })
                    }
                  >
                    载入原要求
                  </button>
                  <textarea
                    aria-label="补充完整需求"
                    placeholder="填写完整的新要求后重新规划，保留原附件。留空可按原断点继续。"
                    maxLength={1500}
                    value={answer}
                    onChange={(e) => reply(e.target.value)}
                  />
                  <small>更改要求将清除旧断点。涉及已发布数据时，续跑会重新读取业务记录。</small>
                </>
              )}
              <div className="oh-actions">
                {task.kind === 'plan' && (running || task.state === 'failed' || task.state === 'question') && (
                  <button onClick={() => act('take')}>
                    <Hand size={15} />
                    人工接管
                  </button>
                )}
                {mine && (
                  <button
                    className="fc-main"
                    disabled={task.state === 'question' && !answer.trim()}
                    onClick={() => act('resume')}
                  >
                    <Play size={15} />
                    {answer.trim() ? '按新要求继续' : '从断点继续'}
                  </button>
                )}
                {task.can_edit && task.state === 'manual' && (
                  <button onClick={() => act('handoff')}>转到画布手动编辑</button>
                )}
                {(mine || (running && task.kind === 'plan')) && (
                  <button
                    onClick={() => {
                      if (askForConfirmation('结束该任务并清除暂存的资料和断点？')) void act('cancel')
                    }}
                  >
                    取消任务
                  </button>
                )}
                {task.attempts > 0 && task.trace_id && (
                  <button onClick={() => showRuntime(task.trace_id)}>查看调用链</button>
                )}
                {task.release && task.release !== 'archived' && (
                  <button
                    className="fc-main"
                    onClick={() => void wait(() => open(task.flow + '-' + task.edition))}
                  >
                    查看编排
                    <ArrowRight size={15} />
                  </button>
                )}
              </div>
            </div>
            <p>
              {task.kind === 'plan'
                ? '后台执行会复核工作区权限与版本。任务完成或取消后清除加密暂存，人工审核前不会发布。'
                : '优化基于实际运行记录。通过独立审核后，系统按绑定版本执行一次，并将结果计入后续评估。'}
            </p>
          </section>
        ) : (
          <div className="oh-sheet">
            <h3>暂无匹配的实施任务</h3>
            <p>在「智能编排」勾选后台自主实施，之后可以离开页面。</p>
          </div>
        )}
      </div>
    </div>
  )
}

const states: Record<string, string> = {
  certified: '已认证',
  pending: '待认证',
  open: '待测试',
  stale: '需重测',
  rejected: '已退回',
}
function Evidence({ value: v }: { value: LabResult }) {
  return (
    <div className="oh-evidence">
      <b>
        沙箱结果 · {v.tests.length} 项通过，{v.warnings} 条提示
      </b>
      <div>
        {v.tests.map((t) => (
          <span key={t}>
            <Check size={14} />
            {t}
          </span>
        ))}
      </div>
      <details>
        <summary>测试明细与版本摘要</summary>
        {v.items.map((t, i) => (
          <p key={i}>
            {t.label}　{t.value}
          </p>
        ))}
        <code>{v.digest}</code>
      </details>
    </div>
  )
}
export function Developer({ owner, space, wait, say, back }: Common & { owner: boolean; back: () => void }) {
  const [data, set] = useState<{ items: CatalogView[]; required: boolean; revoked: string[] }>({
    items: [],
    required: false,
    revoked: [],
  })
  const [quota, manage] = useState(false)
  const [preview, show] = useState(false),
    [digest, pick] = useState(''),
    [remote, allow] = useState(false),
    [note, reason] = useState(''),
    [query, filter] = useState('')
  const [sample, source] = useState(() => JSON.stringify(examples()[0], null, 2))
  const [tested, result] = useState<{
    test: LabResult
    receipt?: string
    changes?: string[]
    issues?: string[]
  }>()
  const call = (x: object) => api('/api/developer', space, x)
  const load = async () => set(await call({ action: 'status' }))
  useEffect(() => {
    void wait(load)
  }, [space])
  const list = data.items.filter((i) =>
    searchText(i.title, i.family, i.version, i.author).includes(query.toLowerCase()),
  )
  const v = list.find((i) => i.digest === digest) ?? list.find((i) => i.pending) ?? list[0]
  const clear = () => {
    allow(false)
    reason('')
    result(undefined)
    say('')
  }
  const run = (action: string, extra: object = {}) =>
    wait(async () => {
      if (action === 'preview') {
        result(undefined)
        let doc
        try {
          doc = JSON.parse(sample)
        } catch {
          throw Error('请检查清单的 JSON 格式')
        }
        result(await call({ action, source: doc }))
        return
      }
      const response = await call({ action, ...extra })
      if (action === 'probe') {
        result(response)
        return
      }
      clear()
      await load()
      say(
        action === 'submit'
          ? '认证申请已提交，请由另一位审核人核对'
          : action === 'withdraw'
            ? '申请已撤回'
            : response.state === 'certified'
              ? '版本已认证，安装仍需单独审核'
              : '版本已退回',
      )
    })
  if (quota)
    return (
      <LimitsDesk
        owner={owner}
        space={space}
        wait={wait}
        say={say}
        back={() => {
          manage(false)
          say('')
          void wait(load)
        }}
      />
    )
  const change = (value: string) => {
    source(value)
    result(undefined)
    say('')
  }
  return (
    <div className="oh">
      <div className="oh-title">
        <div>
          <h2>开发者中心</h2>
          <p>验证发布清单，查看升级影响，按工作区认证版本。</p>
        </div>
        <button
          onClick={() => {
            manage(true)
            clear()
          }}
        >
          <ShieldCheck size={15} />
          运行治理
        </button>
        <button onClick={back}>
          <ArrowLeft size={16} />
          返回能力市场
        </button>
      </div>
      <div className="oh-nav">
        <button
          aria-pressed={!preview}
          onClick={() => {
            clear()
            show(false)
          }}
        >
          版本认证
        </button>
        {owner && (
          <button
            aria-pressed={preview}
            onClick={() => {
              clear()
              show(true)
            }}
          >
            在线沙箱
          </button>
        )}
        {!preview && (
          <input
            type="search"
            aria-label="搜索发行版本"
            value={query}
            placeholder="搜索发布方、模块或版本"
            onChange={(e) => {
              clear()
              filter(e.target.value)
            }}
          />
        )}
      </div>
      {data.revoked.map((id) => (
        <button key={id} onClick={() => run('withdraw', { id })}>
          撤回已失效申请 {id.slice(0, 6)}
        </button>
      ))}
      {preview ? (
        <div className="oh-grid">
          <div className="oh-sheet">
            <div className="oh-caption">
              <FileJson size={16} />
              发行清单 · JSON
            </div>
            <div className="oh-actions">
              <button onClick={() => change(JSON.stringify(examples()[2], null, 2))}>模块示例</button>
              <button onClick={() => change(JSON.stringify(examples()[3], null, 2))}>行业包示例</button>
              <label className="oh-file">
                导入清单
                <input
                  type="file"
                  aria-label="导入清单"
                  accept=".json"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f)
                      void wait(async () => {
                        if (f.size > 3000000) throw Error('清单不能超过 3 MB')
                        change(await f.text())
                      })
                  }}
                />
              </label>
            </div>
            <textarea
              className="oh-code"
              aria-label="发行清单"
              spellCheck={false}
              value={sample}
              onChange={(e) => change(e.target.value)}
            />
            <button className="fc-main" onClick={() => run('preview')}>
              <FlaskConical size={16} />
              运行沙箱
            </button>
          </div>
          <section className="oh-sheet">
            <div className="oh-caption">
              <Layers3 size={16} />
              兼容性测试
            </div>
            <h3>隔离试跑</h3>
            <p>仅使用合成样本或清单中的示例。此处不访问业务数据，不装载第三方代码，也不写入市场。</p>
            {tested && (
              <>
                <Evidence value={tested.test} />
                {tested.changes?.map((c, i) => (
                  <p key={i}>{c}</p>
                ))}
                {tested.issues?.map((c, i) => (
                  <p className="fc-warning" key={i}>
                    {c}
                  </p>
                ))}
              </>
            )}
            <p>独立服务清单只能在版本认证时连接平台登记的地址。签名与发布请在本地完成，切勿上传私钥。</p>
            <a
              href="https://github.com/velaris-hk/ontology-studio/blob/main/docs/autonomy.md"
              target="_blank"
              rel="noreferrer"
            >
              查看合作伙伴指南 ↗
            </a>
          </section>
        </div>
      ) : (
        <div className="oh-grid">
          <select
            className="oh-release"
            aria-label="检查版本"
            value={v?.digest ?? ''}
            onChange={(e) => {
              clear()
              pick(e.target.value)
            }}
          >
            {list.map((i) => (
              <option key={i.digest} value={i.digest}>
                {i.title} · {i.version} · {states[i.status]}
              </option>
            ))}
          </select>
          <div className="oh-inbox oh-versions">
            {list.map((i) => (
              <button
                key={i.digest}
                aria-label={'检查 ' + i.title + ' ' + i.version}
                aria-pressed={v === i}
                onClick={() => {
                  clear()
                  pick(i.digest)
                }}
              >
                <Boxes />
                <span>
                  <b>
                    {i.title} · {i.version}
                  </b>
                  <small>{i.author}</small>
                </span>
                <em>{states[i.status]}</em>
              </button>
            ))}
          </div>
          {v ? (
            <section className="oh-sheet">
              <div className="oh-caption">
                <ShieldCheck size={16} />
                {v.family} · {states[v.status]}
              </div>
              <h3>
                {v.title}　{v.version}
              </h3>
              <p>{v.detail}</p>
              <div className="oh-split">
                <b>升级影响</b>
                <small>
                  {v.baseline ? '已安装 ' + v.baseline : '首次接入'} → {v.version}
                </small>
              </div>
              <p>
                {v.affected.length} 个已发布编排引用当前版，{v.users.length}{' '}
                个已安装版本依赖本产品。升级保留旧版。
              </p>
              {v.affected.concat(v.users, v.changes).map((c, i) => (
                <p key={i}>· {c}</p>
              ))}
              {v.issues.map((c, i) => (
                <p className="fc-warning" key={i}>
                  {c}
                </p>
              ))}
              {v.blocked && <p className="fc-warning">{v.blocked}</p>}
              <div className="oh-suggest">
                <b>{data.required ? '安装前须通过认证' : '独立版本认证'}</b>
                <p>认证范围为本工作区、此版本和当前服务绑定。认证通过后仍需申请安装。</p>
                {(tested?.test ?? v.report?.test) && <Evidence value={(tested?.test ?? v.report?.test)!} />}
                {v.reason && <p>审核意见 · {v.reason}</p>}
                {v.stale && <p>当前绑定、授权或受影响的编排已变化，请重新测试。</p>}
                {owner && !v.pending && (
                  <>
                    {v.remote && (
                      <label>
                        <input
                          type="checkbox"
                          checked={remote}
                          onChange={(e) => {
                            allow(e.target.checked)
                            result(undefined)
                          }}
                        />
                        授权向绑定服务发送固定合成样本，重复两次核对一致性
                      </label>
                    )}
                    <div className="oh-actions">
                      <button
                        disabled={v.remote && !remote}
                        onClick={() => run('probe', { digest: v.digest, remote })}
                      >
                        <FlaskConical size={16} />
                        兼容性测试
                      </button>
                      {!!tested?.receipt && !v.blocked && v.status !== 'certified' && (
                        <button
                          className="fc-main"
                          onClick={() =>
                            run('submit', {
                              id: crypto.randomUUID(),
                              digest: v.digest,
                              remote,
                              receipt: tested.receipt,
                            })
                          }
                        >
                          提交认证
                        </button>
                      )}
                    </div>
                  </>
                )}
                {v.pending && owner && v.own && (
                  <button onClick={() => run('withdraw', { id: v.pending })}>撤回认证</button>
                )}
                {v.pending && !owner && (
                  <>
                    <textarea
                      aria-label="认证意见"
                      value={note}
                      maxLength={120}
                      onChange={(e) => reason(e.target.value)}
                      placeholder="说明兼容性和升级范围"
                    />
                    <div className="oh-actions">
                      {[false, true].map((approve) => (
                        <button
                          key={String(approve)}
                          className={approve ? 'fc-main' : ''}
                          disabled={v.own || !note.trim() || (approve && (v.stale || !!v.blocked))}
                          onClick={() => run('review', { id: v.pending, approve, reason: note })}
                        >
                          {approve ? '通过认证' : '退回认证'}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </section>
          ) : (
            <p>暂无符合条件的发行版。</p>
          )}
        </div>
      )}
    </div>
  )
}

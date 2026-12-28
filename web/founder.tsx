import { assistantText } from './i18n/dialogue.ts'
import type { Pair } from '../src/response-language.ts'
import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  CornerDownRight,
  Database,
  Layers3,
  MessageSquarePlus,
  Network,
  RefreshCw,
  SlidersHorizontal,
  Square,
} from 'lucide-react'
import { api } from './data.ts'
import type { FounderView } from '../src/founder.ts'
import type { FounderMessage } from '../integrations/engines/founder.ts'
import './founder.css'

const states = {
  held: '等待上一轮结束',
  queued: '已排队',
  running: '正在核对图谱',
  failed: '分析中断，请重试或缩小查询范围',
  cancelled: '已停止回答',
  done: '回答完成',
}
const active = (m?: FounderMessage) => !!m && ['held', 'running', 'queued'].includes(m.status)
export function useFounder(space: string, enabled: boolean) {
  const [view, show] = useState<FounderView>(),
    [message, tell] = useState<{ text: string; display?: Pair }>(),
    [error, warn] = useState(''),
    [waiting, lock] = useState(false)
  const op = useRef(0)
  const failed = useRef<{ key: string; body: object } | undefined>(undefined)
  const last = view?.messages.at(-1)
  const running = active(last)
  const request = async (command: object, quiet = false) => {
    const ticket = ++op.current
    if (!quiet) lock(true)
    try {
      const key = JSON.stringify(command, (k, v) => (['token', 'background'].includes(k) ? undefined : v))
      const body = failed.current?.key === key ? failed.current.body : command
      const response = await api('/api/center/founder', space, body)
      if (ticket !== op.current) return
      warn('')
      if (!quiet) {
        failed.current = undefined
        tell(undefined)
      }
      if (response.route === 'clarify') tell({ text: response.question, display: response.display })
      if (!response.route) show(response)
      return response
    } catch (e) {
      if (ticket !== op.current) return
      if (!quiet && 'token' in command)
        failed.current = {
          key: JSON.stringify(command, (k, v) => (['token', 'background'].includes(k) ? undefined : v)),
          body: command,
        }
      warn((e as Error).message)
      if (quiet) show(undefined)
    } finally {
      if (!quiet && ticket === op.current) lock(false)
    }
  }
  const reload = () => request({ action: 'status' }, true)
  useEffect(() => {
    if (enabled) void reload()
    else {
      show(undefined)
      tell(undefined)
      warn('')
      lock(false)
      failed.current = undefined
    }
    return () => {
      op.current++
    }
  }, [enabled, space])
  useEffect(() => {
    if (!enabled || !running || waiting || error) return
    const handle = setTimeout(() => {
      void reload()
    }, 2100)
    return () => clearTimeout(handle)
  }, [view, enabled, running, waiting, error])
  const send = (text: string, background: boolean) =>
    request({
      action: 'send',
      text,
      cursor: view?.cursor,
      token: crypto.randomUUID(),
      background: background ? crypto.randomUUID() : undefined,
    })
  return {
    view,
    send,
    reload,
    running,
    last,
    message,
    error,
    waiting,

    answer: (answers: { questionId: string; text: string }[]) =>
      request({ action: 'answer', answers, token: crypto.randomUUID(), cursor: view?.cursor }),
    control: (action: 'new' | 'stop') => request({ action, cursor: view?.cursor }),
  }
}
type Assistant = ReturnType<typeof useFounder>
function Motif() {
  return (
    <svg viewBox="0 0 242 94" fill="none" aria-hidden="true" className="fa-landscape">
      {Array.from({ length: 20 }, (_, i) => {
        const x = i / 19
        return (
          <path
            key={i}
            d={`M2 ${26 + x * 39} C50 ${26 + x * 76} 68 ${7 + x * 49} 121 ${15 + 65 * x} S200 ${99 - 90 * x} 240 ${44 - 21 * x}`}
            stroke={i === 6 ? '#af6336' : 'currentColor'}
            strokeWidth={i === 6 ? 1.8 : 0.8}
            opacity={i === 6 ? 1 : 0.25 + x * 0.55}
          />
        )
      })}
      <circle cx="121" cy="35.5" r="5" fill="white" stroke="#af6336" strokeWidth="1.9" />
    </svg>
  )
}
function Response({ m, view }: { m: FounderMessage; view?: FounderView }) {
  return (
    <article className="fa-turn">
      <p className="fa-user" translate="no">
        {m.question}
      </p>
      <div className="fa-steps">
        {m.steps.map((step, i) => (
          <span key={i}>
            <Check size={13} />
            {step}
          </span>
        ))}
        {m.status !== 'done' && (
          <strong role="status">
            {states[m.status]}
            {m.attempts > 1 ? ' · 第 ' + m.attempts + ' 次尝试' : ''}
          </strong>
        )}
      </div>
      {view?.comparison && (
        <div className="fa-verdict">
          <table aria-label="已发布图谱的经营贡献">
            <caption>经营贡献 · 按入口独立重算（元）</caption>
            <thead>
              <tr>
                <th>场景</th>
                <th>原生工作流</th>
                <th>Agent</th>
                <th>差额</th>
              </tr>
            </thead>
            <tbody>
              {view.comparison.map((v) => (
                <tr key={v.title}>
                  <th scope="row">{v.title}</th>
                  <td>{(v.native / 100).toFixed(2)}</td>
                  <td>{(v.agent / 100).toFixed(2)}</td>
                  <td>{((v.native - v.agent) / 100).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <small>来自已发布图谱。原生工作流和 Agent 按同一场景配对，金额不合计。</small>
        </div>
      )}
      {view?.comparisonIssue && <p role="alert">{view.comparisonIssue}</p>}
      {view?.comparison && (
        <p className="fa-answer">
          {view.comparison.every((v) => v.native === v.agent)
            ? '逐案重算后，两个入口的经营贡献一致。'
            : '两个入口的经营贡献存在差异，请核对上表中的差额和图谱依据。'}
        </p>
      )}
      {m.reply &&
        (view?.comparison ? (
          <details className="fa-proof">
            <summary>
              查看模型解读
              <ChevronDown size={14} />
            </summary>
            <p>{assistantText(m.reply, m.display)}</p>
          </details>
        ) : (
          <p className="fa-answer">{assistantText(m.reply, m.display)}</p>
        ))}
      {m.proofs.map((x, i) => (
        <details className="fa-proof" key={i} open={!i && !view?.comparison}>
          <summary>
            <Database size={14} />
            图谱依据{x.citations ? ' · ' + x.citations + ' 条引用' : ''}
            <ChevronDown size={14} />
          </summary>
          <p translate="no">{x.text}</p>
        </details>
      ))}
      {m.status === 'done' && !m.reply && !m.proofs.length && !m.questions.length && (
        <p>本次没有可显示的分析结果，请换一种问法。</p>
      )}
    </article>
  )
}
function Questions({ chat }: { chat: Assistant }) {
  const [values, set] = useState<Record<string, string>>({})
  const list = chat.last!.questions
  const replies = list
    .filter((q) => values[q.id]?.trim())
    .map((q) => ({ questionId: q.id, text: values[q.id].trim() }))
  return (
    <section className="fa-follow">
      <h2>还需要你确认</h2>
      {list.map((q) => (
        <div key={q.id}>
          <p>{assistantText(q.text, q.display)}</p>
          <div className="cc-actions">
            {q.options.map((o) => (
              <button
                type="button"
                key={o.label}
                title={o.hint && assistantText(o.hint.text, o.hint.display)}
                aria-pressed={values[q.id] === o.label}
                onClick={() => set({ ...values, [q.id]: o.label })}
              >
                {assistantText(o.caption.text, o.caption.display)}
                {q.recommended === o.label ? ' · 建议' : ''}
              </button>
            ))}
          </div>
          <input
            aria-label={assistantText(q.text, q.display)}
            maxLength={900}
            placeholder="输入你的回答"
            value={values[q.id] ?? ''}
            onChange={(e) => set({ ...values, [q.id]: e.target.value })}
          />
        </div>
      ))}
      <button
        className="primary"
        disabled={chat.waiting || !replies.length || list.some((q) => q.blocking && !values[q.id]?.trim())}
        onClick={() => void chat.answer(replies)}
      >
        回答并继续
      </button>
    </section>
  )
}

export function FounderChat({
  chat,
  linked,
  children,
  prompt,
  model,
  busy,
  expanded,
}: {
  chat: Assistant
  linked: boolean
  children: ReactNode
  prompt: (s: string) => void
  model: () => void
  busy: boolean
  expanded: boolean
}) {
  const { view, last, running, waiting, error, message } = chat
  const has = !!last
  return (
    <section className={'fa' + (has ? ' fa-active' : '')} aria-label="业务关系助手">
      <header>
        <div>
          <h1>业务关系助手</h1>
          <p>
            {view?.workspace || '选择资料，定义有哪些业务对象、字段和关联'}
            {view?.published ? '　·　已发布图谱 ' + view.release?.slice(0, 8) : ''}
          </p>
        </div>
        {!has ? (
          <Motif />
        ) : (
          <button
            disabled={busy || running || waiting}
            title="开始新的图谱对话，历史消息仍保留在原服务中"
            onClick={() => void chat.control('new')}
          >
            <MessageSquarePlus size={16} />
            新对话
          </button>
        )}
      </header>
      {view && view.messages.length > 1 && (
        <details className="fa-previous">
          <summary>前面的 {view.messages.length - 1} 轮对话</summary>
          {view.messages.slice(0, -1).map((m, i) => (
            <Response m={m} key={i} />
          ))}
        </details>
      )}
      {last && <Response key={view!.cursor} m={last} view={view} />}
      {error && (
        <div className="cc-warning" role="alert">
          {error}{' '}
          <button disabled={waiting || busy} onClick={() => void chat.reload()}>
            <RefreshCw size={14} />
            重新核对
          </button>
        </div>
      )}
      {message && (
        <p className="fa-clarify">
          <CornerDownRight size={16} />
          {assistantText(message.text, message.display)}
        </p>
      )}
      {waiting && <p role="status">正在核对需求和工作区…</p>}
      {running ? (
        <button disabled={waiting} onClick={() => void chat.control('stop')}>
          <Square size={14} />
          停止回答
        </button>
      ) : last?.questions.length ? (
        <Questions key={view!.cursor} chat={chat} />
      ) : (
        children
      )}
      {!expanded && !running && !last?.questions.length && (
        <div className="fa-actions">
          <button disabled={busy || waiting} onClick={model}>
            <Network size={16} />
            用资料生成图谱
          </button>
          {view?.published && (
            <button
              disabled={busy || waiting}
              onClick={() =>
                prompt(
                  linked
                    ? '分析已发布图谱中，三个场景的原生工作流与 Agent 经营贡献是否一致，按场景列出依据。'
                    : '查询已发布图谱，每种对象有多少条记录？它们如何关联？',
                )
              }
            >
              <Layers3 size={16} />
              {linked ? '分析经营贡献' : '查询图谱'}
            </button>
          )}
          <button
            disabled={busy || waiting}
            onClick={() =>
              prompt(
                linked
                  ? '查询退货物流、退款到账和成本分摊差异的审核岗位与当前规则上限。'
                  : '查询已发布的对象类型与属性。',
              )
            }
          >
            <SlidersHorizontal size={16} />
            查询现有配置
          </button>
        </div>
      )}
    </section>
  )
}

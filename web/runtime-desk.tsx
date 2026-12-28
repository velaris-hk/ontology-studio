import { count, language } from './i18n/locale.ts'
import { useState, useEffect, useRef } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  RotateCw,
  Network,
  Gauge,
  Layers3,
  Clock3,
  CircleCheck,
  CircleAlert,
  Server,
} from 'lucide-react'
import type { RuntimeStatus, TraceRow } from '../src/runtime.ts'
import type { ServiceRules } from '../src/runtime-metrics.ts'
import { api } from './data.ts'
import './runtime-desk.css'

type Props = {
  space: string
  initialTrace?: string
  owner: boolean
  back: () => void
  wait: (task: () => Promise<void>) => Promise<void>
  say: (s: string) => void
}
const labels: Record<string, string> = {
  'flow-validate': '校验编排',
  'flow-save': '保存编排',
  'flow-submit': '提交编排审核',
  'flow-withdraw': '撤回编排',
  'flow-review': '审核编排',
  'flow-prepare': '准备初始化',
  'flow-simulate': '试跑编排',
  'flow-run': '执行编排',
  'flow-stage': '预览初始化',
  plan: '后台编排',
  run: '执行已审版本',
  native: '智脉原生工作流',
  agent: '智脉 Agent',
  rule: '调用规则',
  recompute: '重算',
  probe: '定时巡检',
  partner: '合作伙伴能力',
  remote: '独立服务',
  thread: '隔离线程',
  container: '容器沙箱',
  blocked: '镜像未配置',
  developer: '开发者中心',
  market: '能力市场',
  modules: '模块配置',
  compositions: '编排操作',
  tuning: '优化试验',
  governance: '持续运营',
  'compose-ai': '智能编排',
  center: '工作室',
  workspace: '企业本体',
  compare: '双入口对账',
  knowledge: '知识检查',
  helix: '核对 Helix 装载',
  rules: '规则校验',
  feeds: '数据源检查',
  summary: '汇总',
  semantic: '语义建模',
  graph: '图谱构建',
  coverage: '关联覆盖',
  quality: '质量检查',
  impact: '影响评估',
  simulation: '模拟验证',
  objective: '经营目标巡检',
  access: '身份配置',
  pack: '方案包',
  upload: '资料导入',
  gate: '告警判断',
  extract: '提取结构',
  ok: '成功',
  lost: '执行中断',
  failed: '失败',
  question: '待补充',
  running: '执行中',
  cancelled: '已停止',
}
const fieldNames: Record<keyof ServiceRules, string> = {
  slots: '并发任务上限',
  queue: '排队上限',
  success: '成功率目标（%）',
  waitSeconds: '排队目标（秒）',
  durationSeconds: '执行目标（秒）',
  tokenMicros: '每百万 Token（元）',
  callMicros: '每万次模块调用（元）',
  dailyYuan: '24 小时费用提醒（元）',
}
const fields = Object.keys(fieldNames) as (keyof ServiceRules)[]
const bounds: Record<keyof ServiceRules, [number, number]> = {
  slots: [1, 32],
  queue: [1, 500],
  success: [80, 100],
  waitSeconds: [1, 3600],
  durationSeconds: [1, 7200],
  tokenMicros: [0, 100000],
  callMicros: [0, 1000000],
  dailyYuan: [0, 10000000],
}
const unit = (k: keyof ServiceRules, v: number) => (k === 'callMicros' ? v / 100 : v)
const ms = (n: number | null) => (n === null ? '—' : n < 1000 ? n + ' ms' : (n / 1000).toFixed(2) + ' 秒')
const money = (n: string) => '¥' + (Number(n) / 1000000).toLocaleString(language(), { maximumFractionDigits: 6 })
const clock = (d: string) => new Date(d).toLocaleTimeString(language(), { hour12: false })
const title = (d: TraceRow) => labels[d.label.replace(/^studio-/, '')] ?? d.label
const price = (r: TraceRow) =>
  r.micros ? money(r.micros) : r.kind === 'model' || r.kind === 'module' ? '未计价' : ''
function ServiceForm({ v, owner, send }: { v: RuntimeStatus; owner: boolean; send: (cmd: object) => void }) {
  const [rules, set] = useState(v.pending ?? v.rules),
    [reason, note] = useState('')
  const changed = fields.filter((k) => v.rules[k] !== rules[k])
  const decision = (approve: boolean) => send({ action: 'review', reason, approve })
  return (
    <section className="oh-sheet">
      <div className="gv-split">
        <b>{v.pending ? '服务等级待审' : '服务等级与计价'}</b>
        <small>{v.active ? '生效版本 V' + v.active : '使用平台默认值'}</small>
      </div>
      <p>新策略只影响后续调度和计价。降低并发不会停止正在执行的任务。</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!v.pending && owner && changed.length) send({ action: 'propose', rules })
        }}
      >
        <fieldset disabled={!owner || !!v.pending}>
          <div className="gv-form">
            {fields.map((k) => (
              <label key={k}>
                {fieldNames[k]}
                <input
                  type="number"
                  required
                  min={bounds[k][0]}
                  max={bounds[k][1]}
                  step={k === 'success' || k === 'callMicros' ? 0.01 : 1}
                  defaultValue={unit(k, rules[k])}
                  onChange={(e) =>
                    set({
                      ...rules,
                      [k]:
                        k === 'callMicros' ? Math.round(e.target.valueAsNumber * 100) : e.target.valueAsNumber,
                    })
                  }
                />
              </label>
            ))}
          </div>
        </fieldset>
        <p>按模型返回的总 Token 数及实际发起的模块调用计量。单价填 0 表示未计价。费用提醒填 0 表示关闭提醒。</p>
        {!!changed.length && (
          <div className="rt-diff">
            {changed.map((k) => (
              <span key={k}>
                {fieldNames[k]}　{unit(k, v.rules[k])} → <b>{unit(k, rules[k])}</b>
              </span>
            ))}
          </div>
        )}
        {v.stale && <p>授权已变化，请撤回或退回后重新申请。</p>}
        {owner && !v.pending && (
          <button disabled={!changed.length} className="fc-main" type="submit">
            提交服务等级审核
          </button>
        )}
      </form>
      {v.pending &&
        (owner ? (
          <button onClick={() => send({ action: 'withdraw' })}>撤回申请</button>
        ) : (
          <div className="gv-review">
            <label>
              服务等级审核意见
              <input maxLength={120} value={reason} onChange={(e) => note(e.target.value)} />
            </label>
            <div className="oh-actions">
              <button className="fc-main" disabled={!reason.trim() || v.stale} onClick={() => decision(true)}>
                批准服务等级
              </button>
              <button disabled={!reason.trim()} onClick={() => decision(false)}>
                退回修改
              </button>
            </div>
          </div>
        ))}
      {v.reason && <p>最近审核意见　{v.reason}</p>}
    </section>
  )
}
function Trace({ rows }: { rows: TraceRow[] }) {
  const times = rows.map((d) => Date.parse(d.started))
  const start = Math.min(...times),
    range = Math.max(1, ...rows.map((d, i) => times[i] + (d.ms ?? 0) - start))
  return (
    <section className="oh-sheet rt-trace">
      <div className="gv-split">
        <b>{language() === 'en' ? 'Trace · ' + count(rows.length, 'step') : '调用明细 · ' + rows.length + ' 个步骤'}</b>
        <small>时间跨度 {ms(range)}</small>
      </div>
      <p>{rows[0].trace_id}</p>
      {rows.map((r, i) => (
        <div key={r.id} className="rt-span" data-child={!!r.parent}>
          <div>
            <b>{title(r)}</b> <small data-state={r.state}>{labels[r.state]}</small>
            <small>
              {clock(r.started)}
              {r.kind === 'model' && r.evidence ? ' · ' + r.evidence : ''}
              {r.worker ? ' · 执行器 ' + r.worker : ''}
              {r.wait_ms !== null ? ' · 等待 ' + ms(r.wait_ms) : ''}
              {r.kind === 'model' ? ' · ' + (r.tokens ? r.tokens + ' Token' : '用量未返回') : ''} {price(r)}
              {r.micros ? ' · V' + r.revision : ''}
            </small>
          </div>
          <div className="rt-ruler">
            <i
              style={{
                left: ((times[i] - start) / range) * 100 + '%',
                width: ((r.ms ?? 0) / range) * 100 + '%',
              }}
              data-state={r.state}
            />
          </div>
          <span>{ms(r.ms)}</span>
        </div>
      ))}
      {rows.length === 500 && <p>当前显示最早 500 个步骤。</p>}
    </section>
  )
}
export function RuntimeDesk({ space, owner, wait, back, say, initialTrace = '' }: Props) {
  const [v, set] = useState<RuntimeStatus>(),
    [edit, configure] = useState(false),
    [trace, select] = useState(initialTrace),
    [offset, page] = useState(0)
  const seq = useRef(0)
  const load = async () => {
    const key = ++seq.current
    const data = await api('/api/runtime', space, { action: 'status', offset, trace: trace || undefined })
    if (key === seq.current) set(data)
  }
  useEffect(() => {
    void wait(load)
    const timer = setInterval(() => {
      if (!document.hidden && !edit && !trace && !offset)
        void load().catch(() => say('运行数据刷新失败，请重试'))
    }, 8000)
    return () => {
      seq.current++
      clearInterval(timer)
    }
  }, [space, offset, trace, edit])
  if (!v)
    return (
      <div className="oh">
        <button onClick={back}>返回</button>
        <p>正在读取运行记录…</p>
      </div>
    )
  const { metrics: m, lane: l, rules: r } = v
  const send = (cmd: object) =>
    wait(async () => {
      await api('/api/runtime', space, { ...cmd, revision: v.revision })
      await load()
      say('服务等级记录已更新')
    })
  const en = language() === 'en'
  const rated = m.models + m.modules - m.unpriced
  const chosen = trace && v.detail[0]?.trace_id === trace
  return (
    <div className="oh gv rt">
      <div className="oh-title">
        <div>
          <h2>企业运行</h2>
          <p>当前工作区 · 最近 24 小时</p>
        </div>
        <button onClick={back}>
          <ArrowLeft size={15} />
          返回
        </button>
        <button onClick={() => void wait(load)}>
          <RotateCw size={15} />
          刷新
        </button>
      </div>
      <div className="oh-nav">
        <button aria-pressed={!edit} onClick={() => configure(false)}>
          运行概览
        </button>
        <button aria-pressed={edit} onClick={() => configure(true)}>
          服务等级{v.pending ? ' · 待审' : ''}
        </button>
      </div>
      {edit ? (
        <ServiceForm key={v.revision + ':' + !!v.pending} v={v} owner={owner} send={send} />
      ) : (
        <>
          <section className="rt-load">
            <div>
              <span>
                <Server />
                在线执行器
              </span>
              <strong>
                {v.workers} <small>{en ? 'online' : '个'}</small>
              </strong>
              <small>
                {en ? 'Active slots' : '已启用'} {v.slots} / {v.capacity}{!en && ' 个执行位'}
              </small>
            </div>
            <div>
              <span>
                <Layers3 />
                企业任务
              </span>
              <strong>
                {l.running} <small>{en ? 'running' : '运行中'}</small>　{l.queued} <small>排队</small>
              </strong>
              <small>
                最多并发 {r.slots} 个 · {labels[v.sandbox]}
              </small>
            </div>
            <div>
              <span>
                <Gauge />
                任务成功率
              </span>
              <strong>{m.total ? ((m.ok / m.total) * 100).toFixed(1) + '%' : '—'}</strong>
              <small>
                {m.ok} / {m.total} 次 · 目标 {r.success}%
              </small>
            </div>
            <div>
              <span>
                <Clock3 />
                执行耗时 P95
              </span>
              <strong>{ms(m.duration)}</strong>
              <small>排队 P95　{ms(m.wait)}</small>
            </div>
          </section>
          {v.alerts.length > 0 && (
            <p className="rt-alert" role="status">
              <CircleAlert size={17} />
              {v.alerts.join(' · ')}
            </p>
          )}
          <div className="rt-cost">
            <div>
              <b>调用估算</b>
              <strong>{rated ? money(m.micros) : '未计价'}</strong>
            </div>
            <span>
              {en ? count(m.models, 'model call') + ' · ' + count(m.tokens, 'token')
                : '模型 ' + m.models + ' 次 · ' + m.tokens.toLocaleString(language()) + ' Token'}
            </span>
            <span>
              {en ? count(m.modules, 'module call') : '模块 ' + m.modules + ' 次'}
              {!!m.containers && (en ? ' · ' + m.containers + ' in containers' : ' · 容器完成 ' + m.containers + ' 次')}
            </span>
            {m.failedCalls > 0 && <span data-state="failed">调用失败 {m.failedCalls} 次</span>}
            <span>
              {m.unpriced} 次未计价 · {m.unknown} 次用量未知
            </span>
          </div>
          <div className="oh-grid">
            <div>
              <div className="gv-split">
                <b>最近调用</b>
                {trace && <button onClick={() => select('')}>收起明细</button>}
                <small>{en ? 'Page ' + (offset / 12 + 1) : '第 ' + (offset / 12 + 1) + ' 页'}</small>
              </div>
              <div className="oh-inbox" aria-label="最近调用">
                {v.traces.map((d) => (
                  <button key={d.id} aria-pressed={trace === d.trace_id} onClick={() => select(d.trace_id)}>
                    {d.state === 'ok' ? <CircleCheck /> : <Network />}
                    <span>
                      <b>{title(d)}</b>
                      <small>
                        {clock(d.started)} · {ms(d.ms)} · {d.trace_id.slice(0, 6)}
                      </small>
                    </span>
                    <em data-attention={['lost', 'failed'].includes(d.state)}>{labels[d.state]}</em>
                    <ChevronRight />
                  </button>
                ))}
              </div>
              {!v.traces.length && <p>运行一次编排后可查看调用记录。</p>}
              {(!!offset || v.more) && (
                <div className="oh-actions">
                  <button
                    disabled={!offset}
                    onClick={() => {
                      page(offset - 12)
                      select('')
                    }}
                  >
                    上一页
                  </button>
                  <button
                    disabled={!v.more}
                    onClick={() => {
                      page(offset + 12)
                      select('')
                    }}
                  >
                    下一页
                  </button>
                </div>
              )}
            </div>
            {chosen ? (
              <Trace rows={v.detail} />
            ) : (
              <section className="oh-sheet rt-info">
                <div className="oh-caption">
                  <Network size={17} /> 服务目标
                </div>
                <h3>
                  {v.alerts.length ? '请核对运行告警' : m.total ? '当前符合服务目标' : '等待后台任务样本'}
                </h3>
                <p>任务成功率按每次执行统计。中断计入失败，等待用户补充和取消的任务不计入。</p>
                {(
                  [
                    ['排队时间', m.wait, r.waitSeconds],
                    ['执行时间', m.duration, r.durationSeconds],
                  ] as const
                ).map(([label, n, limit]) => (
                  <div key={label} className="gv-meter">
                    <div className="gv-split">
                      <b>{label} P95</b>
                      <span>
                        {ms(n)} / {limit} 秒
                      </span>
                    </div>
                    <div className="gv-bar">
                      <i
                        data-over={(n ?? 0) > limit * 1000}
                        style={{ width: Math.min(100, (n ?? 0) / limit / 10) + '%' }}
                      />
                    </div>
                  </div>
                ))}
                <p>
                  中断 {m.lost} 次 · 等待接管 {l.expired} 个 · 当前最长排队 {l.oldest} 秒
                </p>
                <small>选择一条最近调用，查看每一步的耗时和费用。费用按调用时的服务等级估算。</small>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  )
}

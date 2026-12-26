import { usePage } from './page-list.tsx'
import { RecoveryPanel } from './recovery.tsx'
import { ReceiptPanel } from './supplement.tsx'
import { CallTrace } from './rules.tsx'
import { useState } from 'react'
import { ArrowUpRight, CheckCheck, ChevronRight, FileClock, Play, ChevronDown } from 'lucide-react'
import { money, stamp, roles, type Data, type Run, type Scenario } from './data.ts'
import { Approval, entryLabel } from './entry.tsx'
import { Journey } from './journey.tsx'
import type { Write } from './data.ts'
import { CopyKey, Empty, Status } from './ui.tsx'

type StartProps = { d: Data; sc?: Scenario; choose: (id: string) => void; start: () => void }
export function SelectOrder({ d, sc, choose }: Omit<StartProps, 'start'>) {
  if (!sc) return null
  return (
    <div className="selectWrap">
      <strong>{sc.code}</strong>
      <span className="orderLabel">{sc.label}</span>
      <ChevronDown className="selectChevron" size={14} aria-hidden="true" />
      <select
        className="order"
        aria-label="选择联调订单"
        value={sc.code}
        onChange={(e) => choose(e.target.value)}
      >
        {d.scenarios.map((s) => (
          <option key={s.code} value={s.code}>
            {s.code}　{s.label}
          </option>
        ))}
      </select>
    </div>
  )
}
export function Start({ d, sc, choose, start }: StartProps) {
  const inProgress = d.runs.find((r) => r.scenario === sc?.code && ['running', 'waiting'].includes(r.state))
  return (
    <div className="inline">
      <SelectOrder d={d} sc={sc} choose={choose} />
      {d.actor.role === 'owner' &&
        d.access.current.menus.includes('runs') &&
        d.access.current.entries.some((e) => d.access.current.actions.includes(e as 'native' | 'agent')) &&
        sc && (
          <button className="primary" onClick={start} disabled={!inProgress && !d.integration?.online}>
            <Play size={15} />
            {inProgress ? (inProgress.state === 'waiting' ? '继续核验' : '查看进度') : '发起联调'}
          </button>
        )}
    </div>
  )
}
export function Reason({ run: r }: { run: Run }) {
  if (r.state === 'running') return <span>{r.current_step || '建案'} · 正在等待智脉回执</span>
  if (r.state === 'waiting' && !r.invalid) return <span>{r.pending?.code} · 等待看板人员核验</span>
  if (r.state === 'stopped') return <span>已停止办理</span>
  if (r.invalid) return <span>关联依据发生变化，请重新核对</span>
  if (r.error) return <span>{r.error}</span>
  if (r.state === 'manual') return <span>O02 · 维修诉求已转人工，未发起退款</span>
  if (r.state === 'need')
    return (
      <span>
        {r.current_step} · {r.current_step === 'O09' ? '回执与核准单不匹配，暂停核销' : '等待补充材料'}
      </span>
    )
  if (!r.summary) return <span>等待智脉回执</span>
  return null
}
export function Footer({ run, onOpen }: { run?: Run; onOpen: () => void }) {
  const r = run?.summary
  return (
    <div className="result">
      <div>
        <span className="plugin">
          <FileClock size={17} />
          智脉回执
        </span>
        {run && <Status value={run.invalid ? 'invalid' : run.state} />}
      </div>
      {r ? (
        <div className="figures">
          <span>
            退款 <b>{money(r.refund)}</b>
          </span>
          <span>
            商品毛利 <b>{money(r.gross)}</b>
          </span>
          <span>
            经营贡献 <b>{money(r.contribution)}</b>
          </span>
        </div>
      ) : run ? (
        <Reason run={run} />
      ) : (
        <span className="muted">发起联调后可查看核验与经营贡献结果</span>
      )}
      {run && (
        <button className="text" onClick={onOpen}>
          查看案件
          <ArrowUpRight size={15} />
        </button>
      )}
    </div>
  )
}
export function Runs({
  write,
  busy,
  d,
  sc,
  choose,
  start,
  selected,
  pick,
  jump,
  rule,
}: StartProps & {
  rule: (rev: number, step: string) => void
  write: Write
  busy: boolean
  selected: string
  pick: (id: string) => void
  jump: (id: string) => void
}) {
  const [position, mark] = useState<number | null>(null)
  const [all, filter] = useState(false)
  const rows = d.runs.filter((r) => all || r.scenario === sc?.code)
  const r = rows.find((r) => r.id === selected) ?? rows[0],
    summary = r?.summary
  const cases = usePage(
    rows,
    '近期案件',
    (x) => [x.scenario, x.case_id, entryLabel[x.entry], 'R' + x.rule_rev, stamp(x.created_at)].join(' '),
    6,
    all ? 'all' : sc?.code,
    rows.findIndex((x) => x.id === selected),
  )
  const actions: Record<string, string> = {
    rule_need: '规则补证',
    awaiting: '待裁定',
    stop: '停止',
    draft: '起草',
    supply: '补充',
    confirm: '确认',
    deliver: '签收',
  }
  const integration = d.integration
  return (
    <>
      <div className="actions">
        <Start
          d={d}
          sc={sc}
          choose={(id) => {
            filter(false)
            choose(id)
          }}
          start={start}
        />
        <small>
          {integration?.version} · {integration?.steps.length} 个流程节点
        </small>
      </div>
      {r && <Journey key={r.id} r={r} d={d} onStep={mark} />}
      <div className="split cases">
        <div className="picker">
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => filter(e.target.checked)} />
            显示全部订单
          </label>
          {cases.controls}
          {cases.rows.map((x) => (
            <button key={x.id} className="pick" aria-pressed={x.id === r?.id} onClick={() => pick(x.id)}>
              <span>
                {x.scenario}
                <small>
                  {entryLabel[x.entry]} · {stamp(x.created_at).slice(-5)}
                  {x.rule_rev ? ` · R${x.rule_rev}` : ''}
                  {x.org_version ? ' · 组织 V' + x.org_version : ''}
                </small>
              </span>
              <Status value={x.invalid ? 'invalid' : x.state} />
            </button>
          ))}
          {!rows.length && <p className="hint">该订单暂无案件。</p>}
        </div>
        <section>
          {r ? (
            <>
              <div className="actions">
                <h2>
                  {r.scenario} · {d.scenarios.find((s) => s.code === r.scenario)?.label}
                </h2>
                <Status value={r.invalid ? 'invalid' : r.state} />
              </div>
              <div className="meta">
                <b>{entryLabel[r.entry]}</b> · 智脉案件 <code>{r.case_id || '暂无回执'}</code>{' '}
                {r.case_id && <CopyKey value={r.case_id} />} · rev {r.external_rev ?? '—'}
              </div>
              {r.guidance?.map((t) => (
                <Guidance key={r.id + t.id} run={r.id} t={t} write={write} busy={busy} />
              ))}
              {r.state === 'waiting' && (
                <Approval key={r.id + r.external_rev} r={r} d={d} busy={busy} write={write} />
              )}
              {summary ? (
                <>
                  <div className="totals">
                    <div>
                      <small>核验退款</small>
                      <b>{money(summary.refund)}</b>
                    </div>
                    <div>
                      <small>商品毛利</small>
                      <b>{money(summary.gross)}</b>
                    </div>
                    <div>
                      <small>经营贡献</small>
                      <b>{money(summary.contribution)}</b>
                    </div>
                  </div>
                  <details className="math">
                    <summary>
                      <CheckCheck size={15} /> 智脉两项交接凭据已匹配 · 复算明细
                    </summary>
                    <p>
                      {summary.period} · {summary.tax} · {summary.allocation} · 退款成熟度 {summary.maturity} ·
                      暂估 {summary.estimate}
                    </p>
                    <p>
                      商品毛利 = 实付 {money(summary.paid)} − 退款 {money(summary.refund)} + 补贴{' '}
                      {money(summary.subsidy)} − 销售成本 {money(summary.cost)} = {money(summary.gross)}
                    </p>
                    <p>
                      经营贡献 = 毛利 {money(summary.gross)} − 变动费用 {money(summary.variable)} ={' '}
                      {money(summary.contribution)}。另列未分摊 {money(summary.unallocated)}。
                    </p>
                    <code>
                      R10 · {summary.R10}　R12 · {summary.R12}
                    </code>
                  </details>
                </>
              ) : r.state === 'waiting' && !r.invalid ? null : (
                <p className="warning">
                  <Reason run={r} />
                </p>
              )}
              {r.recovery ? (
                <RecoveryPanel
                  d={d}
                  r={r}
                  write={write}
                  busy={busy}
                  key={[r.id, r.attempt, r.supplements.length, d.actor.id, r.state].join(':')}
                />
              ) : (
                <ReceiptPanel
                  r={r}
                  d={d}
                  busy={busy}
                  write={write}
                  key={r.id + ':' + r.attempt + ':' + r.supplements.length + ':' + d.actor.role}
                />
              )}
              <CallTrace key={r.id} r={r} open={(step) => rule(r.rule_rev!, step)} />
              <h3>办理记录</h3>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>步骤</th>
                      <th>岗位</th>
                      <th>操作</th>
                      <th>结果</th>
                      <th>依据</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.steps.map((t, i) => (
                      <tr key={i} aria-current={position === i ? 'step' : undefined}>
                        <td>
                          <code>{t.step === 'deliver' ? 'END' : t.step}</code>{' '}
                          {integration?.steps.find((s) => s.code === t.step)?.name ?? '交付签收'}
                        </td>
                        <td>
                          {roles[t.role]}
                          <code>
                            {t.heartbeat_id
                              ? 'Agent'
                              : t.actor_ref === 'local-board'
                                ? '看板'
                                : t.action === 'awaiting'
                                  ? '待签'
                                  : '—'}
                          </code>
                        </td>
                        <td>
                          {actions[t.action]}
                          {t.attempt > 0 && <small> · 续办 {t.attempt}</small>}
                        </td>
                        <td>
                          {t.decision === 'accept'
                            ? '已签收'
                            : (t.decision ?? (t.next_step === t.step ? '待处理' : t.next_step || '完成'))}
                        </td>
                        <td>
                          {t.binding_id || t.heartbeat_id ? (
                            <details>
                              <summary>
                                {t.binding_id ? 'v' + t.rev + ' · ' + t.paths.length + ' 项' : '运行号'}
                              </summary>
                              <p>{t.paths?.join('、')}</p>
                              <code>{t.binding_id}</code>
                              {t.heartbeat_id && (
                                <p>
                                  运行号 <code>{t.heartbeat_id}</code>
                                </p>
                              )}
                              {t.object_id && (
                                <button className="text" onClick={() => jump(t.object_id)}>
                                  查看当前对象
                                  <ChevronRight size={13} />
                                </button>
                              )}
                            </details>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {r.handoff?.issue && (
                <p className="hint">
                  智脉追踪单 <code>{r.handoff.issue}</code>
                </p>
              )}
              <p className="hint">
                案件使用 {r.version}。
                {r.entry === 'agent' ? '岗位使用智脉进程，人工核验由看板确认。' : '由隔离组织看板办理。'}
                回读状态 {r.handoff?.lastState ?? '未确认'}
                {r.handoff?.decision === 'accept' ? ' · 签收已确认' : ''}
              </p>
            </>
          ) : (
            <Empty>选择订单并发起联调，查看智脉办理记录。</Empty>
          )}
        </section>
      </div>
    </>
  )
}

function Guidance({
  run,
  t,
  write,
  busy,
}: {
  run: string
  t: NonNullable<Run['guidance']>[number]
  write: Write
  busy: boolean
}) {
  const [reason, edit] = useState('')
  const [explain, open] = useState(false)
  const submit = (adopted: boolean) =>
    write('/api/knowledge/feedback', {
      id: run,
      lesson: t.id,
      revision: t.revision,
      adopted,
      reason: adopted ? '' : reason,
    })
  return (
    <details className="ws-run-note">
      <summary>
        办理时引用的企业知识 · {t.title} · 第 {t.edition} 版 ·{' '}
        {t.adopted === null ? (t.canRespond ? '可反馈' : '未反馈') : t.adopted ? '已采纳' : '未采纳'}
      </summary>
      {t.arm && (
        <small>
          知识试用 · 第 {t.phase} 阶段 · {t.arm === 'variant' ? '新版组' : '原版组'} · 本案沿用发起时的版本
        </small>
      )}
      <p>{t.guidance}</p>
      <small>依据　{t.evidence}　·　仅供核对，审批与计算按生效规则执行。</small>
      {t.canRespond && (
        <div className="ws-actions">
          {!explain ? (
            <>
              <button disabled={busy} onClick={() => void submit(true)}>
                本案采纳
              </button>
              <button disabled={busy} onClick={() => open(true)}>
                未采纳
              </button>
            </>
          ) : (
            <>
              <input
                aria-label="未采纳的原因"
                placeholder="哪些地方不适用？"
                maxLength={180}
                value={reason}
                onChange={(e) => edit(e.target.value)}
              />
              <button disabled={busy || reason.trim().length < 3} onClick={() => void submit(false)}>
                确认未采纳
              </button>
              <button disabled={busy} onClick={() => open(false)}>
                取消
              </button>
            </>
          )}
          <small>每个案件只能反馈一次，不影响办理。</small>
        </div>
      )}
    </details>
  )
}

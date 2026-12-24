import { useState } from 'react'
import { ExternalLink, Layers, RotateCcw } from 'lucide-react'
import { targetNames } from '../examples/recovery.ts'
import { money, short, time, type Details, type Outcome, type Alert } from './ops-data.ts'
function Result({ data }: { data: Outcome }) {
  return (
    <div className="op-check">
      <b>{data.message}</b>
      {data.sources.map((x) => (
        <div key={x.node}>
          {x.node}　台账 {short(x.oldBatch)} → {short(x.newBatch)}　
          <span title={x.digest}>原件 {short(x.digest)}</span>
        </div>
      ))}
      {data.targets.map((t) => (
        <div key={t.step}>
          {t.step}　{targetNames[t.step]}　{money(t.before)} → {money(t.after)}
        </div>
      ))}
      {data.rule && (
        <small>
          规则 R{data.rule} · 智脉签收修订 {data.remoteRev}
        </small>
      )}
    </div>
  )
}
const states: Record<string, string> = { queued: '待重验', verified: '一致', blocked: '需处理' }
export function CaseReview({
  value,
  alert,
  owner,
  enabled,
  run,
}: {
  value: Details
  alert: Alert
  owner: boolean
  enabled: boolean
  run: (ids: string[]) => void
}) {
  const [entry, filter] = useState(''),
    [picked, select] = useState<string[]>([]),
    [outstanding, only] = useState(false)
  const list = value.cases.filter(
    (c) => (!entry || entry === c.entry) && (!outstanding || c.state !== 'verified'),
  )
  const available = list.filter((c) => c.state !== 'verified' && c.status === 'accepted')
  const ready = owner && !!alert.recovered_at && !alert.closed_at
  const names = Array.from(new Set(list.filter((t) => picked.includes(t.id)).flatMap((t) => t.targets))).map(
    (n) => targetNames[n],
  )
  const count = value.cases.filter((c) => c.status !== 'accepted').length
  return (
    <>
      <div className="op-line between op-cases-head">
        <h3>
          受影响案件 <span>{value.cases.length}</span>
        </h3>
        {value.cases.length > 0 && (
          <div className="op-line">
            <label>
              <input
                type="checkbox"
                checked={outstanding}
                onChange={(e) => {
                  only(e.target.checked)
                  select([])
                }}
              />
              仅待处理
            </label>
            <select
              aria-label="案件入口"
              value={entry}
              onChange={(e) => {
                filter(e.target.value)
                select([])
              }}
            >
              <option value="">两个入口</option>
              <option value="native">原生工作流</option>
              <option value="agent">Agent</option>
            </select>
          </div>
        )}
      </div>
      {!alert.recovered_at && <p>先恢复数据源，再对已签收案件重验与重算。</p>}
      {ready && !enabled && <p>请检查智脉连接、同步状态和数据有效期后重试。</p>}
      {count > 0 && <p>{count} 案未签收，请先回到原案按指定岗位完成补证审核。</p>}
      {ready && (
        <div className="op-line between op-bulk">
          <label>
            <input
              type="checkbox"
              aria-label="选中可重验案件"
              disabled={!enabled || !available.length}
              checked={picked.length > 0 && picked.length === Math.min(25, available.length)}
              onChange={(e) => select(e.target.checked ? available.slice(0, 25).map((r) => r.id) : [])}
            />
            已选 {picked.length} 案{available.length > 25 ? ' · 每批最多 25 案' : ''}
          </label>
          <small>{names.join('、')}</small>
          <button className="primary" disabled={!enabled || !picked.length} onClick={() => run(picked)}>
            <RotateCcw size={15} />
            批量重验与重算
          </button>
        </div>
      )}
      {!list.length ? (
        <p>{value.cases.length ? '当前筛选没有匹配案件。' : '本次未影响任何案件。'}</p>
      ) : (
        <div className="op-cases">
          {list.map((r) => {
            const native = r.entry === 'native'
            return (
              <div className="op-case" key={r.id}>
                <div className="op-case-top">
                  <div className="op-line">
                    {ready && (
                      <input
                        aria-label={'选择 ' + r.scenario + ' ' + r.entry + ' ' + short(r.case_id)}
                        type="checkbox"
                        disabled={
                          !enabled ||
                          r.status !== 'accepted' ||
                          r.state === 'verified' ||
                          (!picked.includes(r.id) && picked.length >= 25)
                        }
                        checked={picked.includes(r.id)}
                        onChange={(e) =>
                          select(e.target.checked ? [...picked, r.id] : picked.filter((i) => i !== r.id))
                        }
                      />
                    )}
                    <div>
                      <b>{r.scenario}</b>
                      <small>
                        {native ? '原生工作流' : 'Agent'} · R{r.rule_rev}
                      </small>
                    </div>
                  </div>
                  <div>
                    {r.targets.map((t) => targetNames[t]).join('、')}
                    <small>
                      {r.detail?.targets.map((x) => money(x.after)).join(' · ') ||
                        (r.status === 'accepted' ? '已签收' : '待原案办理')}
                    </small>
                  </div>
                  <span className="op-tag" data-state={states[r.state]}>
                    {states[r.state]}
                  </span>
                  {r.case_id && (
                    <a
                      href={'/?case=' + r.case_id + '#runs'}
                      target="_blank"
                      rel="noreferrer"
                      title={'查看原案 ' + r.case_id}
                    >
                      {short(r.case_id)}
                      <ExternalLink size={13} />
                    </a>
                  )}
                </div>
                {r.detail && (
                  <details open={r.state === 'blocked'}>
                    <summary>{r.state === 'blocked' ? r.detail.message : '查看核对明细'}</summary>
                    <Result data={r.detail} />
                  </details>
                )}
              </div>
            )
          })}
        </div>
      )}
      {!!value.history.length && (
        <div className="op-history">
          <h3>
            <Layers size={16} />
            重验记录
          </h3>
          {value.history.map((x) => (
            <details key={x.id}>
              <summary>
                {time(x.created_at, true)} · {x.author} ·{' '}
                {x.results.filter((t) => t.state === 'verified').length}/{x.results.length} 案一致
              </summary>
              <p>
                任务 {short(x.id)} · 台账 {short(x.batch)} · {x.reason}
              </p>
              {x.results.map((t) => {
                const c = value.cases.find((v) => v.id === t.id)
                return (
                  <div key={t.id}>
                    <b>
                      {c?.scenario} · {c?.entry === 'native' ? '原生工作流' : 'Agent'} · {short(c?.case_id)}
                    </b>
                    <Result data={t} />
                  </div>
                )
              })}
            </details>
          ))}
        </div>
      )}
    </>
  )
}

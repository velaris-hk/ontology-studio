import { assistantText } from './i18n/dialogue.ts'
import { language } from './i18n/locale.ts'
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Control } from './workspace.tsx'
import { api } from './data.ts'
import type { Report } from '../examples/governance.ts'
import {
  defaultAssumptions,
  type Measures,
  type Entry,
  type Impact,
  type FollowUp,
  type ImpactPreview,
} from '../examples/knowledge-impact.ts'
import './knowledge-impact.css'

type Field = Exclude<keyof Measures, 'cases'>
export const labels: Record<Field, string> = {
  reworkPct: '返工率',
  seconds: '处理时长',
  reviews: '审核次数',
  costFen: '审核成本',
  contributionFen: '经营贡献',
}
function number(n: number) {
  return String(Number(n.toFixed(2)))
}
export function value(field: Field, n: number | null, delta = false) {
  if (n === null) return '—'
  const sign = delta && n > 0 ? '+' : ''
  if (field === 'reworkPct') return sign + number(n) + (delta ? ' 点' : '%')
  if (field === 'seconds') return sign + (Math.abs(n) < 120 ? number(n) + ' 秒' : number(n / 60) + ' 分')
  if (field === 'reviews') return sign + String(Number(n.toFixed(3))) + ' 次'
  return sign + '¥' + (n / 100).toFixed(2)
}
const names = { all: '全部', native: '工作流', agent: 'Agent' }
type Slice = Entry | 'all'

export function Comparison({ i, follow }: { i: Impact; follow?: FollowUp }) {
  const [scope, select] = useState<Slice>('all')
  const { before, projected } = scope === 'all' ? i : i.byEntry[scope]
  const actual = scope === 'all' ? follow?.actual : follow?.byEntry[scope]
  return (
    <section className="ki" aria-label={follow ? '发布后效果' : '修订影响回放'}>
      <div className="ki-title">
        <strong>{follow ? '发布后效果' : '历史案件回放'}</strong>
        {i.synthetic && <span>演练数据</span>}
        {(!!i.before.cases || !!follow?.actual.cases) && (
          <select aria-label="按办理入口比较" value={scope} onChange={(e) => select(e.target.value as Slice)}>
            {(Object.keys(names) as Slice[]).map((k) => (
              <option key={k} value={k}>
                {names[k]}
              </option>
            ))}
          </select>
        )}
      </div>
      <small>
        V{i.edition} 回放 {before.cases} 案
        {actual ? ' · V' + (i.edition + 1) + ' 已签收 ' + actual.cases + ' 案' : ' · 预计 V' + (i.edition + 1)}
        {before.cases > 0 ? ' · 可覆盖退回 ' + (scope === 'all' ? i : i.byEntry[scope]).covered + ' 案' : ''}
      </small>
      {before.cases > 0 || !!actual?.cases ? (
        <>
          <table aria-label="新旧知识效果对比">
            <thead>
              <tr>
                <th scope="col">每案均值</th>
                <th scope="col">原版</th>
                <th scope="col">新版估算</th>
                <th scope="col">{actual ? '新版观察' : '预计变化'}</th>
              </tr>
            </thead>
            <tbody>
              {(Object.keys(labels) as Field[]).map((field) => {
                const a = before[field],
                  b = projected[field],
                  d = actual ? actual[field] : a === null || b === null ? null : b - a
                const worse =
                  actual && b !== null && d !== null && (field === 'contributionFen' ? d < b : d > b)
                return (
                  <tr key={field}>
                    <th scope="row">{labels[field]}</th>
                    <td>{value(field, a)}</td>
                    <td>{value(field, b)}</td>
                    <td data-caution={worse || undefined}>{value(field, d, !actual)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {before.cases > 0 && (
            <small>
              假设可避免 {i.settings.prevention}% 的匹配退回，每案增加 {i.settings.checkSeconds} 秒核对。
              {i.settings.unitCostFen === null
                ? '未填单价，仅统计审核次数。'
                : '每次审核按 ' + value('costFen', i.settings.unitCostFen) + ' 估算。'}
            </small>
          )}
          <details className="ki-detail">
            <summary>
              回放依据与口径
              <ChevronDown size={14} />
            </summary>
            <p>新增前置核对　{i.added.join('、') || '未识别到'}</p>
            {!!i.removed.length && <p>移除的核对　{i.removed.join('、')}</p>}
            <p>
              只统计本版已签收、凭证有效且完成指定重算的案件。返工率按至少退回过一次的案件占比计算。仅当新增检查覆盖该案全部退回原因时，才估算返工率下降。
            </p>
            <p>
              处理时长从发起到办结。按假设比例扣减匹配退回从提交到重交的时间，并计入新增检查。审核成本按本节点审核次数乘单价估算。经营贡献沿用签收值，审核费用另列。
            </p>
            <p>
              全部入口共排除 {i.excluded} 条旧版记录{follow ? '、' + follow.excluded + ' 条新版记录' : ''}
              。样本构成与处理条件可能变化，不能据此推断因果。
            </p>
          </details>
        </>
      ) : (
        <p>暂无可比的已签收案件，无法估算变化。</p>
      )}
      {follow ? (
        <div className="ki-tips">
          {follow.alerts.length > 0 && <b>全部入口 · {follow.alerts.join('、')}</b>}
          <p>{follow.next}</p>
          {follow.actual.cases > 0 && follow.actual.cases < 10 && (
            <small>新版不足 10 案，请结合样本构成核对。</small>
          )}
        </div>
      ) : (
        <div className="ki-tips">
          {i.suggestions.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </div>
      )}
    </section>
  )
}

type Result = { key: string; data?: ImpactPreview; error?: string }
export function useReplay(w: Control, r: Report, wording: string) {
  const [prevention, setPrevention] = useState(defaultAssumptions.prevention)
  const [seconds, setSeconds] = useState('0')
  const [price, setPrice] = useState('')
  const [attempt, retry] = useState(0)
  const [result, set] = useState<Result>()
  const [ai, advise] = useState<{ key: string } & Pick<ImpactPreview, 'advice' | 'display'>>()
  const space = w.d.space.id,
    cursor = w.board!.cursor
  const badPrice = price !== '' && (!/^\d+(?:\.\d{1,2})?$/.test(price) || Number(price) > 1000000)
  const invalid = badPrice
    ? '单价需为非负金额，最多两位小数。'
    : !/^\d+$/.test(seconds) || Number(seconds) > 86400
      ? '请填写 0 到 86400 之间的整数秒。'
      : wording.trim().length < 6
        ? '请先补充修订内容。'
        : ''
  const settings = {
    prevention,
    checkSeconds: Number(seconds),
    unitCostFen: price === '' ? null : Math.round(Number(price) * 100),
  }
  const body = JSON.stringify({
    action: 'previewImpact',
    cursor,
    id: r.id,
    token: r.token,
    wording: wording.trim(),
    settings,
  })
  const key = space + '|' + attempt + '|' + body
  const current = result?.key === key && !invalid ? result : undefined
  const impact = current?.data?.impact
  useEffect(() => {
    if (invalid) return
    let active = true
    const timer = setTimeout(
      () =>
        void api('/api/workspace', space, JSON.parse(body))
          .then((res) => {
            if (active) set({ key, data: res.memory.governance.preview })
          })
          .catch((e) => {
            if (active) set({ key, error: e.message })
          }),
      320,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [body, key, space, invalid])
  const optimize = w.board?.memory?.ai && impact?.before.cases ? impact.stamp : undefined
  useEffect(() => {
    if (!optimize) return
    let active = true
    const timer = setTimeout(
      () =>
        void api('/api/workspace', space, { ...JSON.parse(body), optimize })
          .then((res) => {
            if (active) {
              const { advice, display } = res.memory.governance.preview
              advise({ key, advice, display })
            }
          })
          .catch(() => {
            if (active) advise({ key })
          }),
      900,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [body, key, space, optimize])
  const advice = optimize && ai?.key === key ? ai.advice : undefined
  const panel = (
    <div className="ki-draft">
      {r.scenario && (
        <details className="ki-detail">
          <summary>
            调整估算条件 <ChevronDown size={14} />
          </summary>
          <p>在修订内容中写明“提交前核对「字段名」”，系统会匹配同一节点的退回意见。</p>
          <div className="ki-inputs">
            <label>
              假设避免的退回比例 {prevention}%
              <input
                type="range"
                aria-label="假设避免的退回比例"
                min="0"
                max="100"
                step="5"
                value={prevention}
                onChange={(e) => setPrevention(Number(e.target.value))}
              />
            </label>
            <label>
              新增核对用时（秒/案）
              <input inputMode="numeric" value={seconds} onChange={(e) => setSeconds(e.target.value)} />
            </label>
            <label>
              审核单价（元/次）
              <input
                inputMode="decimal"
                value={price}
                placeholder="选填"
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
          </div>
        </details>
      )}
      {invalid ? (
        <small role="alert">{invalid}</small>
      ) : current?.error ? (
        <div role="alert">
          {current.error} <button onClick={() => retry(attempt + 1)}>重新回放</button>
        </div>
      ) : impact ? (
        <Comparison i={impact} />
      ) : (
        <small role="status">正在回放历史案件…</small>
      )}
      {optimize && (
        <p role="status" className="ki-model">
          {ai?.key !== key
            ? 'AI 正在核对估算结果…'
            : advice
              ? (language() === 'en' ? 'AI recommendation · ' : 'AI 优化建议　') +
                assistantText(advice, ai.display)
              : 'AI 暂时不可用，已保留本地回放结果。'}
        </p>
      )}
    </div>
  )
  return { panel, advice, impactStamp: impact?.stamp, settings }
}

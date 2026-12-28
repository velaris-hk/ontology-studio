import { language, count } from './i18n/locale.ts'
import { memo } from 'react'
import { ArrowRight, ChevronDown, CornerDownLeft, X } from 'lucide-react'
import type { Reading, Difference, FactRow } from '../src/studio-contract.ts'
import { usePage } from './page-list.tsx'

const scenes = [
  ['O04', '退货物流', 18, 62],
  ['O09', '退款到账', 50, 29],
  ['R12', '成本分摊', 83, 56],
] as const

// One survey line per elevation. The coordinates also locate the three focusable route labels.
const Survey = memo(function Survey() {
  return (
    <svg viewBox="0 0 480 156" preserveAspectRatio="none" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth=".8">
        {Array.from({ length: 33 }, (_, i) => {
          const n = i / 32
          return (
            <path
              key={i}
              opacity={0.36 + 0.46 * Math.sin(n * Math.PI)}
              d={`M-20 ${119 + n * 46} C50 ${120 - n * 86} 77 ${39 + n * 56} 146 ${66 + n * 55} S231 ${41 - n * 88} 303 ${29 + n * 40} S395 ${114 + n * 50} 510 ${8 + 146 * n}`}
            />
          )
        })}
      </g>
      <path
        className="survey-path"
        d="M86 97 C154 97 153 45 240 45 S328 87 398 87"
        pathLength="1"
        stroke="currentColor"
        fill="none"
        strokeWidth="1.6"
      />
    </svg>
  )
})
export function StudioHeader({
  linked,
  prompt,
  disabled,
}: {
  linked: boolean
  prompt: (text: string) => void
  disabled: boolean
}) {
  return (
    <div className="studio-heading">
      <div>
        <h1>业务关系助手</h1>
        <p>查记录、找依据，或描述想调整的业务规则。</p>
      </div>
      {linked && (
        <div className="survey" role="group" aria-label="按场景提问">
          <Survey />
          {scenes.map(([key, title, x, y]) => (
            <button
              type="button"
              key={key}
              disabled={disabled}
              style={{ left: x + '%', top: y + '%' }}
              onClick={() => prompt('查询' + title + '的双入口补证规则、验真来源和审核岗位。')}
              aria-label={'询问' + title + '配置'}
            >
              <i />
              <span>{title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function MoreFacts({ name, items }: { name: string; items: FactRow[] }) {
  const { rows, controls } = usePage(items, name + '明细', (t) => [t.name, t.ref, t.value].join(' '), 6)
  return (
    <div>
      {controls}
      {rows.map((t, i) => (
        <p key={i}>
          <b>{t.name}</b>　{t.value}
        </p>
      ))}
    </div>
  )
}

export function ReadingPanel({ value, clear }: { value: Reading; clear: () => void }) {
  const groups = new Map<string, FactRow[]>()
  for (const r of value.rows) {
    const scene = scenes.find(([k]) => k === r.node)
    const group = scene ? scene[1] : r.topic + ' · ' + r.name
    const items = groups.get(group) ?? []
    if (r.topic === '规则绑定' && r.name !== '字段映射') items.unshift(r)
    else items.push(r)
    groups.set(group, items)
  }
  const order = (title: string) => scenes.findIndex(([, name]) => name === title)
  const page = usePage(
    [...groups].sort(([a], [b]) => order(a) - order(b)),
    '查询结果',
    ([title, rows]) => title + ' ' + rows.map((t) => t.ref + t.name + t.value).join(' '),
    5,
  )
  return (
    <section className="studio-reading" aria-label="当前配置">
      <div className="cc-line">
        <h2 translate="no">{value.question}</h2>
        <button type="button" className="icon" aria-label="结束查询" onClick={clear}>
          <X size={16} />
        </button>
      </div>
      <p role="status">
        {language() === 'en'
          ? value.rows.length
            ? `Found ${count(value.rows.length, 'matching setting')} in this workspace.`
            : 'No matches in your scope. Try another name or specify a workflow step.'
          : value.answer}
      </p>
      {page.controls}
      {page.rows.map(([name, rows]) => {
        const [first, ...rest] = rows
        const sync = rest
          .find((t) => t.value.startsWith('已绑定 · '))
          ?.value.match(/每 \d+ 分钟|手动同步|暂停/)?.[0]
        const summary = (
          <>
            <b>{name}</b>
            <span>
              {first.topic === '验真数据源' ? first.name + ' · ' : ''}
              {first.value}
            </span>
            {sync && <small>{sync}</small>}
          </>
        )
        if (!rest.length)
          return (
            <div className="read-line" key={name}>
              {summary}
            </div>
          )
        return (
          <details key={name}>
            <summary className="read-line">
              {summary}
              <ChevronDown size={16} />
            </summary>
            <MoreFacts name={name} items={rest} />
          </details>
        )
      })}
      <small>
        {language() === 'en'
          ? value.versions.replace('本体', 'Model').replace('规则', 'Rules').replace('权限', 'Access') +
            ' · Read only. No settings changed.'
          : value.versions + '　·　仅查询，未修改任何配置'}
      </small>
    </section>
  )
}
export function Comparison({ items }: { items: Difference[] }) {
  return (
    <div className="studio-diff" aria-label="变更对照">
      <div className="diff-head">
        <span>变更项</span>
        <span>原值</span>
        <span />
        <span>拟调整为</span>
      </div>
      {items.map((t, i) => (
        <div key={i}>
          <span>
            {t.target}
            <small>{t.field}</small>
          </span>
          <span>{t.before || '无'}</span>
          <ArrowRight size={14} />
          <strong>{t.after || '无'}</strong>
        </div>
      ))}
    </div>
  )
}
export function Question({ questions, answer }: { questions: string[]; answer: () => void }) {
  return (
    <div className="studio-question">
      <h3>还需确认</h3>
      {questions.map((q) => (
        <p key={q}>{q}</p>
      ))}
      <button onClick={answer}>
        <CornerDownLeft size={15} />
        补充条件
      </button>
    </div>
  )
}

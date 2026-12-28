import { count, language, t } from './i18n/locale.ts'
import { useRef, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  FilePlus2,
  LoaderCircle,
  Paperclip,
  ScanLine,
  Route,
  X,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import type { Directory, Edition, Planning } from '../modules/flow.ts'
import { api } from './data.ts'
import { asFile } from './material-file.ts'

export type Mode = 'board' | 'auto' | 'market' | 'operations' | 'developer'
type Props = {
  space: string
  directory: Directory
  busy: boolean
  question: string
  ask: (s: string) => void
  files: File[]
  attach: (v: File[]) => void
  wait: (f: () => Promise<void>) => Promise<void>
  done: (id: string) => Promise<void>
  change: (mode: Mode, digest?: string) => void
}
function Signal({ busy }: { busy: boolean }) {
  return (
    <svg viewBox="0 0 330 150" className="au-map" aria-hidden="true" data-active={busy}>
      {[0, 1, 2, 3].map((i) => {
        const a = 18 + i * 37,
          b = 33 + i * 28
        const path = `M15 ${a} H${55 - i * 6} C100 ${a},90 75,140 75 H177 C218 75,215 ${b},255 ${b} H315`
        return (
          <g key={i}>
            <path d={path} />
            <path className="au-ray" d={path} pathLength={100} style={{ animationDelay: i * 0.2 + 's' }} />
            <circle cx="15" cy={a} r="4" />
            <rect x="307" y={b - 4} width="8" height="8" rx="2" />
          </g>
        )
      })}
      <g transform="translate(155,75) rotate(45)">
        <rect x="-28" y="-28" width="56" height="56" rx="12" />
        <rect x="-16" y="-16" width="32" height="32" rx="6" />
        <rect x="-6" y="-6" width="12" height="12" rx="2" />
      </g>
    </svg>
  )
}

export function Automate({
  space,
  directory: d,
  busy,
  question,
  ask,
  files,
  attach,
  wait,
  done,
  change,
}: Props) {
  const [ai, model] = useState(d.ai),
    [prepare, remember] = useState(false)
  const [background, schedule] = useState(false)
  const [external, select] = useState<string[]>([])
  const request = useRef({ key: '', id: '' })
  const available = d.capabilities.filter((c) => !c.disabled)
  const services = available.filter((c) => c.remote)
  const suggestion =
    d.offers.find((o) => question.includes(o.title)) ??
    d.offers.find((o) => o.tags.some((t) => question.includes(t)))
  // Keep the local planner's original request until the user edits the example.
  const [example, choose] = useState('')
  const sources = [
    ...(available.some((c) => c.key === 'native')
      ? [['核对双入口', '用原生工作流和 Agent 做双入口对账，核对当前规则、数据源、知识采纳与 Helix 装载。']]
      : []),
    ...(available.some((c) => c.key === 'workspace')
      ? [['巡检本体', '巡检已发布本体，评估关联覆盖情况、知识过期和采纳情况。']]
      : []),
    ['从零建模', '设备包含编号、名称和累计工时，设备属于车间，检查字段完整性和关联覆盖率。'],
    ...d.packs
      .slice(0, 2)
      .map((p) => [
        p.title + '试算',
        '使用' + p.title + '方案包的示例数据，试算规则，检查关联覆盖情况。',
        `Test rules and link coverage using sample data from ${t(p.title)}.`,
      ]),
  ]
  const start = () =>
    wait(async () => {
      if (files.length > 6 || files.reduce((n, f) => n + f.size, 0) > 7000000)
        throw Error('请选择最多 6 份资料，合计不超过 7 MB')
      const input = {
        question,
        files: await Promise.all(files.map(asFile)),
        external,
        useModel: ai,
        prepare: d.blank && prepare,
      }
      const key = JSON.stringify(input)
      if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() }
      if (background) {
        const task = await api('/api/flow-tasks', space, {
          action: 'enqueue',
          input: { action: 'generate', id: request.current.id, ...input },
        })
        ask('')
        attach([])
        change('operations', task.id)
        return
      }
      const r = await api('/api/compose-ai', space, { action: 'generate', id: request.current.id, ...input })
      await done(r.id + '-' + r.version)
    })
  return (
    <div className="au-page">
      <div className="au-wrap">
        <div className="au-lead">
          <div>
            <div className="au-over">
              <Route size={16} />
              智能编排　/　{available.length} 项可用能力
            </div>
            <h2>这次想解决什么问题？</h2>
            <p>描述目标或上传资料，系统会选择能力、连接步骤，并试跑验证。</p>
          </div>
          <Signal busy={busy} />
        </div>
        <div className="au-editor" data-busy={busy}>
          <textarea
            aria-label="编排需求"
            maxLength={1500}
            value={
              language() === 'en' && example && question === example
                ? (sources.find(([, body]) => body === example)?.[2] ?? t(example))
                : question
            }
            onChange={(e) => {
              choose('')
              ask(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && (question.trim() || files.length)) {
                e.preventDefault()
                void start()
              }
            }}
            placeholder="例如，按附件建立设备和车间的关系，检查遗漏字段，超过 2 条告警就停止。"
          />
          {files.length > 0 && (
            <div className="au-files">
              {files.map((f, i) => (
                <button key={i} onClick={() => attach(files.filter((_, j) => i !== j))}>
                  <Paperclip size={14} />
                  {f.name}
                  <X size={14} />
                </button>
              ))}
            </div>
          )}
          <div className="au-submit">
            <label className="au-upload">
              <FilePlus2 size={17} /> 添加资料
              <input
                type="file"
                aria-label="智能编排资料"
                multiple
                accept=".xlsx,.xls,.csv,.tsv,.doc,.docx,.pptx,.txt,.md,.pdf"
                onChange={(e) => {
                  attach([...files, ...Array.from(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
            {d.ai ? (
              <label className="au-model">
                <input type="checkbox" checked={ai} onChange={(e) => model(e.target.checked)} />
                模型规划
              </label>
            ) : (
              <span className="au-local">本地规划</span>
            )}
            <button
              className="fc-main"
              disabled={!question.trim() && !files.length}
              onClick={() => void start()}
            >
              {busy ? (
                <>
                  <LoaderCircle size={16} />
                  正在规划与试跑
                </>
              ) : (
                <>
                  {background ? '提交后台任务' : '生成并试跑'} <ArrowRight size={17} />
                </>
              )}
            </button>
          </div>
        </div>
        <label className="au-note au-model">
          <input type="checkbox" checked={background} onChange={(e) => schedule(e.target.checked)} />
          后台自主实施
          {background
            ? ' · 关闭页面仍会执行，暂存资料加密保存，最多 7 天。'
            : ' · 可离开页面，在「实施运营」继续处理。'}
        </label>
        <div className="au-note">
          <ShieldCheck size={15} />
          {ai ? '模型只接收需求文字、是否有附件和通用能力标识。' : '工作区内解析资料。'}
          {language() === 'en' && ' '}发布前需要独立审核。
        </div>
        {d.blank && (
          <label className="au-note au-model">
            <input type="checkbox" checked={prepare} onChange={(e) => remember(e.target.checked)} />
            保留图谱候选用于首次安装，7 天内可用。含记录值，审核后无需重复上传。
          </label>
        )}
        {!!services.length && (
          <details className="au-services">
            <summary>授权独立服务 · 已选择 {external.length} 项</summary>
            <p>在需求中点名已授权的服务时，它会收到相应节点的输入，可能包含表格内容。</p>
            {services.map((s) => (
              <label key={s.key}>
                <input
                  type="checkbox"
                  checked={external.includes(s.key)}
                  onChange={(e) =>
                    select(e.target.checked ? [...external, s.key] : external.filter((k) => k !== s.key))
                  }
                />
                {s.title} · {s.version}
              </label>
            ))}
          </details>
        )}
        <div className="au-examples">
          <h3>从示例开始</h3>
          <div>
            {sources.slice(0, 4).map(([title, body]) => (
              <button
                key={title}
                onClick={() => {
                  choose(body)
                  ask(body)
                }}
              >
                {title}
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        </div>
        <div className="au-end">
          {suggestion ? (
            <>
              <span>另有相关能力，需先审核安装</span>
              <button onClick={() => change('market', suggestion.digest)}>
                查看「{suggestion.title}」<ArrowRight size={14} />
              </button>
            </>
          ) : (
            <>
              <span>需要更多能力？</span>
              <button onClick={() => change('market')}>
                浏览能力市场
                <ArrowRight size={14} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export function Impact({ value: p, entry }: { value: Planning; entry: Edition }) {
  const i = p.impact,
    failed = entry.latest?.state === 'failed' && !entry.active
  return (
    <section className="au-impact">
      <h3>
        {failed ? <TriangleAlert size={19} /> : <CheckCircle2 size={19} />}
        {failed ? '试跑未通过' : '变更影响'}
        <small>{language() === 'en' ? count(p.attempts, 'test run') : `试跑 ${p.attempts} 次`}</small>
      </h3>
      <p>
        {p.engine} ·{' '}
        {language() === 'en'
          ? `Searched ${count(p.searched, 'capability', 'capabilities')} · Selected ${count(entry.graph.nodes.length, 'node')}`
          : `检索 ${p.searched} 项 · 选用 ${entry.graph.nodes.length} 个节点`}
      </p>
      {failed ? (
        <p className="fc-warning">
          {entry.latest?.error}{' '}
          {language() === 'en' ? 'Fix the failed step before submitting.' : '修正前不能提交。'}
        </p>
      ) : (
        <>
          <div className="fc-data">
            {(i.mode === 'workspace'
              ? [
                  ['授权记录', i.records],
                  ['一致场景', i.scenarios],
                  ['独立服务', i.services],
                  ['告警', i.warnings],
                ]
              : [
                  ['新增对象类型', i.types],
                  ['新增或变化字段', i.fields],
                  ['新增关联类型', i.links],
                  ['候选记录', i.records],
                ]
            ).map(([k, v]) => (
              <div key={k}>
                <span>{k}</span>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <p>
            {language() === 'en'
              ? `${i.baseline ? 'Compared with model V' + i.baseline : 'Blank model'} · ${count(i.warnings, 'alert')}. Publishing enables the workflow and leaves business records unchanged.`
              : `${i.baseline ? '对照本体 V' + i.baseline : '空白本体'} · ${i.warnings} 条告警。发布启用编排，不写入业务记录。`}
          </p>
        </>
      )}
      {p.reasons.map((r, j) => (
        <p className="au-reason" key={j}>
          {r}
        </p>
      ))}
      {p.corrections.map((r, j) => (
        <p className="fc-warning" key={j}>
          {r}
        </p>
      ))}
      {i.mode === 'upload' && (
        <p>
          <ScanLine size={14} />{' '}
          {language() === 'en' ? `The test used ${count(p.files, 'file')}. ` : `试跑使用 ${p.files} 份资料。`}
          {entry.prepared ? '已保留初始化候选，可用于独立安装审核。' : '后续运行可重新选择。'}
        </p>
      )}
    </section>
  )
}

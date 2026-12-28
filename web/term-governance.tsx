import { useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, BookOpenCheck, FileUp, Languages, ScanSearch } from 'lucide-react'
import {
  concept,
  type Assessment,
  type Candidate,
  type Counts,
  type Learning,
  type Sample,
  type Source,
} from '../examples/learning.ts'
import { semanticOperationsQuestion } from '../examples/semantic-operations.ts'
import { OperationsDesk } from './semantic-operations.tsx'
import { TuningDesk, Review } from './semantic-tuning.tsx'
import {
  optimizeQuestion,
  governanceQuestion,
  localizedName,
  normalize,
  phrases,
  type Asset,
} from '../examples/semantics.ts'
import { language, t } from './i18n/locale.ts'
import { asFile } from './material-file.ts'
import { usePage } from './page-list.tsx'
import type { Control } from './workspace.tsx'
import './term-governance.css'

const sources = { document: '业务文档', sheet: '表格', conversation: '历史提问' }
function rate(hits: number, all: number) {
  return all ? Math.round((hits * 100) / all) + '% (' + hits + '/' + all + ')' : '—'
}
const measures = [
  ['识别覆盖率', 'resolved', 'total'],
  ['识别准确率', 'correct', 'labeled'],
  ['知识召回率', 'retrieved', 'relevant'],
] as const
function Scores({ counts }: { counts: Counts }) {
  return (
    <div className="learn-scores">
      {measures.map(([name, n, d]) => (
        <div key={name}>
          <small>{name}</small>
          <strong>{rate(counts[n], counts[d])}</strong>
          {counts[d] > 0 && <progress aria-label={name} max={counts[d]} value={counts[n]} />}
        </div>
      ))}
    </div>
  )
}
function Origins({ items }: { items: Source[] }) {
  return <small>{items.map((s) => t(sources[s])).join(' · ')}</small>
}
export function Impact({ report: r }: { report: Assessment }) {
  return (
    <section className="learn-impact" aria-label="查询回放结果">
      <div className="gl-top">
        <BookOpenCheck size={17} />
        <h4>查询回放结果</h4>
        <Origins items={r.sources} />
      </div>
      {!!r.contributed && <small>含主动分享的短语回放 · {r.contributed}</small>}
      {r.ai && <small>含本机模型建议，请核对业务含义。</small>}
      {r.conflicting && <p>来源中存在不同口径，请对照原定义核实。</p>}
      {r.collisions > 0 && (
        <p role="alert">
          {r.candidate
            ? '新增词义和现有资产冲突，请调整后重试'
            : '其他资产也使用了这些词。查询时需要确认具体含义。'}
        </p>
      )}
      {r.before.total ? (
        <>
          <div className="learn-counts">
            <span>
              已回放 <b>{r.before.total}</b>
            </span>
            <span>
              结果变化 <b>{r.changed}</b>
            </span>
            <span>
              新增识别 <b>{r.gained}</b>
            </span>
            <span>
              原命中丢失 <b>{r.lost}</b>
            </span>
            <span>
              新增知识命中 <b>{r.addedArticles}</b>
            </span>
            <span>
              知识命中丢失 <b>{r.lostArticles}</b>
            </span>
          </div>
          <div className="learn-line">
            <small>衡量指标</small>
            <small>当前版本</small>
            <small>拟发布版本</small>
          </div>
          {measures.map(([name, n, d]) => (
            <div className="learn-line" key={name}>
              <span>{name}</span>
              <b>{rate(r.before[n], r.before[d])}</b>
              <b>{rate(r.after[n], r.after[d])}</b>
            </div>
          ))}
          <small>
            {r.contributed
              ? '用个人提问和分享的短语回放。破折号表示没有可评分样本。'
              : '同一批个人提问在当前授权知识上回放。破折号表示没有可评分样本。'}
          </small>
        </>
      ) : (
        <p>还没有可回放的历史提问，暂时无法估算影响。</p>
      )}
    </section>
  )
}

function ReviewSamples({ w, view, assets }: { w: Control; view: Learning; assets: Asset[] }) {
  const [selected, select] = useState('')
  const rows = view.samples.toReversed()
  const sample = rows.find((s) => s.id === selected) ?? rows[0]
  return (
    <>
      <p>近 30 天本企业当前权限版本的最近 1,000 次提问。准确率仅统计已标注提问，召回率按预期知识条目计算。</p>
      <Scores counts={view.metrics} />
      <details>
        <summary>按术语发布批次查看</summary>
        {view.trend.map((row) => (
          <div key={row.edition}>
            <h4>
              发布批次 <span>{row.edition}</span>
            </h4>
            <Scores counts={row.counts} />
          </div>
        ))}
        {!view.trend.length && <p>暂无提问记录。</p>}
      </details>
      <h4>标注我的提问</h4>
      {sample ? (
        <>
          <label>
            最近的提问
            <select value={sample.id} onChange={(e) => select(e.target.value)}>
              {rows.map((s) => (
                <option key={s.id} value={s.id} translate="no">
                  {s.expected ? '✓ ' : ''}
                  {s.question}
                </option>
              ))}
            </select>
          </label>
          <LabelSample key={sample.id} w={w} assets={assets} sample={sample} />
        </>
      ) : (
        <p>暂无提问记录。</p>
      )}
    </>
  )
}
export function LabelSample({
  w,
  assets,
  sample: s,
  feedback,
}: {
  w: Control
  assets: Asset[]
  sample: Sample
  feedback?: boolean
}) {
  const phrase = feedback ? w.board?.terms?.feedback?.shareable : undefined
  const [share, consent] = useState(!!s.contributed)
  const [expected, set] = useState(s.expected ?? [])
  const [relevant, add] = useState(s.relevant ?? [])
  const [none, mark] = useState(s.expected?.length === 0)
  const name = (id: string) => {
    const a = assets.find((a) => a.id === id)
    return a ? localizedName(a, language()) : id
  }
  const choices = (knowledge: boolean, values: string[], change: (ids: string[]) => void) => {
    const options = assets.filter(
      (a) => (a.kind !== 'concept' || a.text) && (!knowledge || a.kind === 'knowledge'),
    )
    const ref = (a: Asset) => (knowledge ? a.key : a.id)
    const label = knowledge ? '预期知识' : '预期资产'
    return (
      <div className="learn-choices">
        <label>
          {label}
          <select
            value=""
            disabled={w.busy || (!knowledge && none)}
            onChange={(e) => {
              if (e.target.value) change([...values, e.target.value])
            }}
          >
            <option value="">选择后可继续添加</option>
            {options
              .filter((a) => !values.includes(ref(a)))
              .map((a) => (
                <option translate="no" key={a.id} value={ref(a)}>
                  {name(a.id)} · {a.key}
                </option>
              ))}
          </select>
        </label>
        {values.map((id) => (
          <button key={id} disabled={w.busy} onClick={() => change(values.filter((x) => x !== id))}>
            <span translate="no">{name(knowledge ? 'knowledge:' + id : id)}</span> ×
          </button>
        ))}
      </div>
    )
  }
  return (
    <>
      <p>
        当时识别 <strong translate="no">{s.predicted.map(name).join(' · ') || '—'}</strong>{' '}
        {s.ambiguous ? '含歧义' : ''}
      </p>
      <p>
        当时召回{' '}
        <strong translate="no">{s.recalled.map((id) => name('knowledge:' + id)).join(' · ') || '—'}</strong>
      </p>
      <div className="gl-columns">
        {choices(false, expected, set)}
        {choices(true, relevant, add)}
      </div>
      <label className="learn-check">
        <input
          type="checkbox"
          checked={none}
          onChange={(e) => {
            mark(e.target.checked)
            set([])
          }}
        />
        这次不应识别到资产
      </label>
      {phrase && (
        <label className="learn-check">
          <input type="checkbox" checked={share} onChange={(e) => consent(e.target.checked)} />
          <span>
            向术语管理员分享这条短语和标注 · <b translate="no">{phrase}</b>
          </span>
        </label>
      )}
      <div className="ws-actions">
        <button
          className="primary"
          disabled={w.busy || (!expected.length && !none)}
          onClick={() =>
            void w.run({
              ...(feedback
                ? { action: 'rateLookup', contribute: !!phrase && share }
                : { action: 'labelQuery' }),
              id: s.id,
              expected,
              relevant,
            })
          }
        >
          保存标注
        </button>
        {s.expected && <small>已标注</small>}
      </div>
    </>
  )
}

function Intake({ w, view }: { w: Control; view: Learning }) {
  const [files, upload] = useState<File[]>([]),
    [history, include] = useState(true),
    [model, use] = useState(view.modelAvailable)
  const [error, warn] = useState('')
  const tooLarge = files.length > 6 || files.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024
  const available = w.board!.history.some(
    (h) => !governanceQuestion(h.question) && !/^(业务术语表|Business glossary)$/i.test(h.question),
  )
  return (
    <div className="learn-intake">
      <p>从制度、术语表和我的最近八次提问发现新表达。普通数据表只读取表头。</p>
      <label className="learn-file">
        <FileUp size={20} />
        <strong>选择业务资料</strong>
        <span translate="no">
          {files.map((f) => f.name).join(' · ') || 'Word / PDF / Excel / CSV / TXT / Markdown'}
        </span>
        <input
          type="file"
          aria-label="选择业务资料"
          multiple
          accept=".txt,.md,.doc,.docx,.pdf,.pptx,.xlsx,.xls,.csv,.tsv"
          disabled={w.busy}
          onChange={(e) => {
            upload(Array.from(e.target.files ?? []))
            warn('')
          }}
        />
      </label>
      <div className="gl-top">
        <label className="learn-check">
          <input
            type="checkbox"
            disabled={w.busy || !available}
            checked={history && available}
            onChange={(e) => include(e.target.checked)}
          />
          包含我的历史提问
        </label>
        {view.modelAvailable ? (
          <label className="learn-check">
            <input type="checkbox" disabled={w.busy} checked={model} onChange={(e) => use(e.target.checked)} />
            本机 AI 补全双语定义
          </label>
        ) : (
          <small>未安装本机模型，将按原文提取。</small>
        )}
        <button
          className="primary"
          disabled={w.busy || tooLarge || (!files.length && !(history && available))}
          onClick={async () => {
            try {
              warn('')
              const docs = await Promise.all(files.map(asFile))
              await w.run({ action: 'discoverTerms', files: docs, history: history && available, model })
            } catch {
              warn('请重新选择文件')
            }
          }}
        >
          <ScanSearch size={16} />
          {w.busy ? '正在提取…' : '发现术语'}
        </button>
      </div>
      {tooLarge && <p role="alert">每批最多 6 份文件，合计不超过 8 MB。</p>}
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>提取范围与隐私</summary>
        <p>
          Excel
          术语表可包含中文名称、英文名称、别名和定义。新一批候选会替换上一批。清除提问记录会一并删除个人候选和标注。
        </p>
        <p>本机模型辅助前四条内容，其他新词可以单独生成定义。候选须由另一位审核人确认后才会生效。</p>
      </details>
    </div>
  )
}

type RenderEditor = (a: Asset, c: Candidate, done: () => void) => ReactNode
function Proposal({
  w,
  c,
  editor,
  done,
  assets,
}: {
  w: Control
  c: Candidate
  editor: RenderEditor
  done: () => void
  assets: Asset[]
}) {
  const [target, set] = useState(
    c.targets.length === 1 ? c.targets[0] : !c.targets.length ? 'concept:' + c.id : '',
  )
  const a =
    assets.find((a) => a.id === target) ??
    (target === 'concept:' + c.id ? concept(target, c.words[0], c.newStamp!, true) : undefined)
  const options = assets
    .filter((a) => a.editable)
    .sort((a, b) => Number(c.targets.includes(b.id)) - Number(c.targets.includes(a.id)))
  return (
    <>
      <div className="gl-top">
        <button onClick={done} disabled={w.busy}>
          <ArrowLeft size={16} />
          返回候选
        </button>
        <h4 translate="no">{c.words.join(' · ')}</h4>
      </div>
      <label>
        关联到
        <select aria-label="关联到" disabled={w.busy} value={target} onChange={(e) => set(e.target.value)}>
          <option value="">请选择已有资产</option>
          {!c.targets.length && <option value={'concept:' + c.id}>新建独立术语</option>}
          {options.map((item) => (
            <option key={item.id} value={item.id} translate="no">
              {localizedName(item, language())} · {item.id}
            </option>
          ))}
        </select>
      </label>
      {!!c.conflicting && <p role="alert">来源中存在不同口径，请对照原定义核实。</p>}
      <details open={c.conflicting}>
        <summary>查看提取依据</summary>
        {c.sources.map((r, i) => (
          <p key={i}>
            {sources[r.kind]} <span>{[r.file, r.sheet, r.line].filter(Boolean).join(' / ')}</span>
          </p>
        ))}
        {[...new Set([...Object.values(c.definitions), ...(c.alternatives ?? [])])].map((d) => (
          <p key={d} translate="no">
            {d}
          </p>
        ))}
        {c.suggested && (
          <>
            <small>含本机模型建议，请核对业务含义。</small>
            <p translate="no">{c.suggested.zh.definition}</p>
            <p translate="no">{c.suggested.en.definition}</p>
          </>
        )}
      </details>
      {a?.pending ? <p>该术语已有待审核的修改</p> : a?.editable && editor(a, c, done)}
    </>
  )
}

export function Governance({
  w,
  back,
  editor,
  inspect,
}: {
  w: Control
  back: () => void
  editor: RenderEditor
  inspect: (id: string) => void
}) {
  const { assets, learning } = w.board!.terms!,
    view = learning!,
    batch = view.batch
  const [tab, open] = useState(
    semanticOperationsQuestion(w.board!.history.at(-1)?.question ?? '')
      ? 'operations'
      : optimizeQuestion(w.board!.history.at(-1)?.question ?? '')
        ? 'optimize'
        : view.editor
          ? 'discover'
          : 'quality',
  )
  const [editing, choose] = useState('')
  const selected = batch?.items.find((c) => c.id === editing)
  const [rerun, upload] = useState(false)
  const options =
    batch?.items.filter((c) => {
      const target = assets.find((a) => a.id === (c.targets[0] ?? 'concept:' + c.id))
      return c.conflicting || !target?.text || c.words.some((s) => !phrases(target).includes(normalize(s)))
    }) ?? []
  const page = usePage(options, '术语候选', (row) => row.words.join(' '), 5, batch?.id)
  const issues = usePage(view.issues, '冲突与重复', (row) => [row.word, ...row.ids].join(' '), 6)
  const done = () => choose('')
  return (
    <section className="gl learn" aria-label="术语治理">
      {selected ? (
        <Proposal w={w} c={selected} assets={assets} editor={editor} done={done} />
      ) : (
        <>
          <div className="gl-top">
            <Languages size={19} />
            <h3>术语治理</h3>
            <button className="gl-compare" disabled={w.busy} onClick={back}>
              返回术语表
            </button>
          </div>
          <div className="learn-tabs">
            {view.editor && (
              <button disabled={w.busy} aria-pressed={tab === 'discover'} onClick={() => open('discover')}>
                发现候选
              </button>
            )}
            <button disabled={w.busy} aria-pressed={tab === 'issues'} onClick={() => open('issues')}>
              冲突与重复 <span>{view.issues.length}</span>
            </button>
            <button disabled={w.busy} aria-pressed={tab === 'quality'} onClick={() => open('quality')}>
              识别与召回
            </button>
            <button disabled={w.busy} aria-pressed={tab === 'optimize'} onClick={() => open('optimize')}>
              持续优化
            </button>
            <button disabled={w.busy} aria-pressed={tab === 'operations'} onClick={() => open('operations')}>
              语义运营
            </button>
          </div>
          {tab === 'operations' && view.tuning?.operations ? (
            <OperationsDesk
              w={w}
              data={view.tuning}
              review={(r) => (
                <Review
                  w={w}
                  trial={r}
                  key={r.id + r.revision}
                  impact={(report) => <Impact report={report} />}
                />
              )}
            />
          ) : tab === 'optimize' && view.tuning ? (
            <TuningDesk w={w} data={view.tuning} impact={(report) => <Impact report={report} />} />
          ) : tab === 'quality' ? (
            <ReviewSamples w={w} view={view} assets={assets} />
          ) : tab === 'issues' ? (
            <>
              <p>同一表达可能对应多项资产。请核对适用范围，系统不会自动合并对象。</p>
              {issues.rows.map((row, i) => (
                <div className="learn-issue" key={i}>
                  <small>
                    {row.kind === 'shape'
                      ? '对象结构相同'
                      : row.kind === 'duplicate'
                        ? '疑似重复对象'
                        : '同词多义'}
                  </small>
                  <strong translate="no">{row.word}</strong>
                  {row.ids.map((id) => (
                    <button key={id} disabled={w.busy} onClick={() => inspect(id)}>
                      <code translate="no">{id}</code>
                      <ArrowRight size={13} />
                    </button>
                  ))}
                </div>
              ))}
              {!issues.rows.length && <p>没有发现匹配的冲突。</p>}
              {issues.controls}
            </>
          ) : (
            <>
              {(!batch || rerun) && <Intake key={batch?.id} w={w} view={view} />}
              {batch && (
                <>
                  <div className="gl-top">
                    <h4>
                      术语候选 <span>{options.length}</span>
                    </h4>
                    <small>
                      {batch.model === 'used'
                        ? '已使用本机 AI'
                        : batch.model === 'fallback'
                          ? '本机模型未返回可核对的定义'
                          : '按原文提取'}
                    </small>
                    <button disabled={w.busy} onClick={() => upload(!rerun)}>
                      {rerun ? '收起资料' : '重新提取'}
                    </button>
                    <button
                      disabled={w.busy}
                      onClick={() => {
                        upload(false)
                        void w.run({ action: 'discardTerms', batch: batch.id })
                      }}
                    >
                      清除候选
                    </button>
                  </div>
                  {batch.limited && <p>候选已达上限，请拆分资料后继续。</p>}
                  {!options.length && <p>未发现待补充的新术语。</p>}
                  {page.rows.map((c) => {
                    const match = assets.find((a) => c.targets.length === 1 && a.id === c.targets[0])
                    const novel = c.words.filter((s) => !match || !phrases(match).includes(normalize(s)))
                    return (
                      <div key={c.id} className="learn-row">
                        <button disabled={w.busy} className="learn-item" onClick={() => choose(c.id)}>
                          <strong translate="no">{(novel.length ? novel : c.words).join(' · ')}</strong>
                          <small>
                            {match && (
                              <>
                                <span translate="no">{localizedName(match, language())}</span> ·{' '}
                              </>
                            )}
                            <Origins items={[...new Set(c.sources.map((s) => s.kind))]} />
                          </small>
                          <span className="learn-status">
                            {c.conflicting
                              ? '需核对口径'
                              : match?.pending
                                ? '待审核'
                                : c.targets.length
                                  ? '建议补充别名'
                                  : '待关联'}
                          </span>
                          <ArrowRight size={15} />
                        </button>
                        {!c.ai && !match?.text && view.modelAvailable && (
                          <button
                            disabled={w.busy}
                            onClick={() => void w.run({ action: 'enrichTerm', candidate: c.id })}
                          >
                            生成双语定义
                          </button>
                        )}
                      </div>
                    )
                  })}
                  {page.controls}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

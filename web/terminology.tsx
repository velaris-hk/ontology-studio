import { useState } from 'react'
import { Governance, Impact } from './term-governance.tsx'
import { wordingFor, type Candidate, type Assessment } from '../examples/learning.ts'
import { ArrowLeft, ArrowRight, BookOpen, Check, Languages, PencilLine, Search } from 'lucide-react'
import {
  aliasRequest,
  assetKinds,
  localizedName,
  normalize,
  phrases,
  type Asset,
  type Translation,
  type Wording,
} from '../examples/semantics.ts'
import { language, t } from './i18n/locale.ts'
import { useUnsaved } from './edit-guard.ts'
import { usePage } from './page-list.tsx'
import type { Control } from './workspace.tsx'
import './terminology.css'

const languages = ['zh', 'en'] as const
const names = { zh: '简体中文', en: '英文术语' }
const empty = { name: '', definition: '', aliases: [], terms: [] }
function initial(a: Asset, lang: 'zh' | 'en'): Wording {
  return (
    a.text?.[lang] ?? { ...empty, name: /\p{Script=Han}/u.test(a.label) === (lang === 'zh') ? a.label : '' }
  )
}
const list = (text: string) =>
  text
    .split(/[,，、;；|]/u)
    .map((s) => s.trim())
    .filter(Boolean)
function draft(a: Asset, request?: ReturnType<typeof aliasRequest>, candidate?: Candidate) {
  const seed = candidate ? wordingFor(a, candidate) : undefined
  const wording = (lang: 'zh' | 'en') => {
    const data = seed?.[lang] ?? initial(a, lang)
    const items = [...data.aliases]
    if (request?.lang === lang && !phrases(a).includes(normalize(request.name))) items.push(request.name)
    return { ...data, aliases: items.join(', '), terms: data.terms.join(', ') }
  }
  return { zh: wording('zh'), en: wording('en') }
}
function Editor({
  w,
  a,
  request,
  candidate,
  close,
}: {
  w: Control
  a: Asset
  request?: ReturnType<typeof aliasRequest>
  candidate?: Candidate
  close: (submitted?: boolean) => void
}) {
  const [values, set] = useState(() => draft(a, request, candidate))
  const [report, save] = useState<Assessment>()
  const [id, reset] = useState(() => crypto.randomUUID())
  const [sent, attempt] = useState(false)
  useUnsaved(JSON.stringify(values) !== JSON.stringify(draft(a)))
  const parse = (lang: 'zh' | 'en') => ({
    ...values[lang],
    name: values[lang].name.trim(),
    definition: values[lang].definition.trim(),
    aliases: list(values[lang].aliases),
    terms: list(values[lang].terms),
  })
  const text = { zh: parse('zh'), en: parse('en') }
  const words = (item: Wording) => [item.name, ...item.aliases, ...item.terms].map(normalize)
  const warn = /\p{Script=Han}/u.test(JSON.stringify(text.en))
    ? '英文栏请使用英文。'
    : languages.some((l) => !text[l].name || text[l].definition.length < 2)
      ? '请填写两种语言的名称和定义。'
      : languages.some((l) => new Set(words(text[l])).size !== words(text[l]).length)
        ? '同一种语言的名称、别名和行业术语应互不重复。'
        : languages.some(
              (l) =>
                text[l].terms.length > 16 ||
                text[l].aliases.length > 16 ||
                words(text[l]).some((s) => s.length > 120 || !/[\p{L}\p{N}]/u.test(s)),
            )
          ? '每组最多 16 个词，每个词最多 120 个字符。'
          : ''
  const all = languages.flatMap((l) => words(text[l]))
  const collisions =
    w.board?.terms?.assets.filter((x) => x.id !== a.id && phrases(x).some((s) => all.includes(s))) ?? []
  return (
    <form
      className="gl-edit"
      onSubmit={async (e) => {
        e.preventDefault()
        attempt(true)
        if (warn) return
        const body = { target: a.id, stamp: a.stamp, version: a.version, text, candidate: candidate?.id }
        if (candidate && !report) {
          const result = await w.run({ action: 'previewTerm', ...body })
          save(result?.terms?.learning?.preview)
          return
        }
        if (await w.run({ action: 'submitTerm', id, ...body, impact: report?.digest })) close(true)
        else save(undefined)
      }}
    >
      <p>用逗号分隔多个词。发布后，两种语言都能查到同一项资产。</p>
      <div className="gl-columns">
        {languages.map((l) => {
          const edit = (k: string, s: string) => {
            reset(crypto.randomUUID())
            save(undefined)
            set({ ...values, [l]: { ...values[l], [k]: s } })
          }
          return (
            <fieldset key={l} disabled={w.busy}>
              <legend>{names[l]}</legend>
              {(['name', 'definition', 'aliases', 'terms'] as const).map((k) => {
                const label = { name: '业务名称', definition: '业务定义', aliases: '别名', terms: '行业术语' }[
                  k
                ]
                const props = {
                  value: values[l][k],
                  lang: l === 'zh' ? 'zh-CN' : 'en',
                  'aria-label': t(names[l]) + ' · ' + t(label),
                }
                return (
                  <label key={k}>
                    {label}
                    {k === 'definition' ? (
                      <textarea
                        {...props}
                        rows={3}
                        maxLength={600}
                        onChange={(e) => edit(k, e.target.value.replace(/\s*\n\s*/g, ' '))}
                      />
                    ) : (
                      <input
                        {...props}
                        maxLength={k === 'name' ? 120 : 1935}
                        onChange={(e) => edit(k, e.target.value)}
                      />
                    )}
                  </label>
                )
              })}
            </fieldset>
          )
        })}
      </div>
      {sent && warn && <p role="alert">{warn}</p>}
      {!!collisions.length && (
        <p>
          其他资产也使用了这些词。查询时需要确认具体含义。{' '}
          <code translate="no">{collisions.map((c) => c.key).join(' / ')}</code>
        </p>
      )}
      {report && <Impact report={report} />}
      <div className="ws-actions">
        <button disabled={w.busy || !!report?.collisions} className="primary" type="submit">
          {candidate && !report ? '回放历史查询' : '提交术语审核'}
        </button>
        <button type="button" onClick={() => close()} disabled={w.busy}>
          取消
        </button>
      </div>
    </form>
  )
}
function Copy({ text, compare = true }: { text: Translation; compare?: boolean }) {
  return (
    <div className={compare ? 'gl-columns' : 'gl-columns gl-single'}>
      {languages
        .filter((l) => compare || l === (language() === 'en' ? 'en' : 'zh'))
        .map((l) => {
          const value = text[l]
          return (
            <section key={l} lang={l === 'en' ? 'en' : 'zh-CN'}>
              <small>{names[l]}</small>
              <h4 translate="no">{value.name}</h4>
              <p translate="no">{value.definition}</p>
              {(['aliases', 'terms'] as const).map(
                (k) =>
                  !!value[k].length && (
                    <p className="gl-words" key={k}>
                      <small>{k === 'aliases' ? '别名' : '行业术语'}</small>
                      {value[k].map((word) => (
                        <span translate="no" key={word}>
                          {word}
                        </span>
                      ))}
                    </p>
                  ),
              )}
            </section>
          )
        })}
    </div>
  )
}
function Item({ a, w, back }: { a: Asset; w: Control; back: () => void }) {
  const request = w.board?.terms?.match?.ids.includes(a.id)
    ? aliasRequest(w.board?.history.at(-1)?.question ?? '')
    : undefined
  const [edit, start] = useState(
    !!request && a.editable && !a.pending && !phrases(a).includes(normalize(request.name)),
  )
  const [note, write] = useState('')
  const pending = a.pending
  const [compare, both] = useState(false)
  useUnsaved(!!note)
  const decide = (decision: string) => void w.run({ action: 'decideTerm', id: pending?.id, note, decision })
  return (
    <section data-asset={a.id}>
      <div className="gl-top">
        {!edit && (
          <button onClick={back}>
            <ArrowLeft size={15} />
            全部术语
          </button>
        )}
        <span>{assetKinds[a.kind]}</span>
        <code translate="no">{a.key}</code>
        <small>{a.version ? 'v' + a.version : a.text ? '方案包术语' : '待补充'}</small>
      </div>
      <div className="gl-top">
        <h3 translate="no">{localizedName(a, language())}</h3>
        {!pending && !!a.text && !edit && (
          <button className="gl-compare" aria-pressed={compare} onClick={() => both(!compare)}>
            <Languages size={15} />
            {compare ? '仅显示当前语言' : '中英文对照'}
          </button>
        )}
      </div>
      {a.context && (
        <code className="gl-context" translate="no">
          {a.context}
        </code>
      )}
      {a.stale && <p>原始定义已变化，请重新核对术语。</p>}
      {a.returned && (
        <p>
          退回意见　<span translate="no">{a.returned}</span>
        </p>
      )}
      {edit ? (
        <Editor w={w} a={a} request={request} close={() => start(false)} />
      ) : (
        <>
          {a.text &&
            (pending ? (
              <details open>
                <summary>当前术语</summary>
                <Copy text={a.text} />
              </details>
            ) : (
              <Copy text={a.text} compare={compare} />
            ))}
          {!a.text && (
            <p>
              原始名称　<span translate="no">{a.label}</span>
            </p>
          )}
          {pending ? (
            <>
              <h4>待审核的术语</h4>
              <Copy text={pending.text} />
              {pending.assessment && <Impact report={pending.assessment} />}
              {pending.stale && <p>业务定义、权限或术语版本已变化，请退回重提</p>}
              {(pending.canReview || pending.mine) && (
                <fieldset disabled={w.busy}>
                  <label>
                    处理意见
                    <input
                      aria-label="术语审核意见"
                      maxLength={240}
                      value={note}
                      onChange={(e) => write(e.target.value)}
                    />
                  </label>
                  <div className="ws-actions">
                    {pending.canReview && (
                      <>
                        <button
                          className="primary"
                          disabled={pending.stale || note.trim().length < 3}
                          onClick={() => decide('published')}
                        >
                          <Check size={16} />
                          审核并发布术语
                        </button>
                        <button disabled={note.trim().length < 3} onClick={() => decide('returned')}>
                          退回修改
                        </button>
                      </>
                    )}
                    {pending.mine && (
                      <button disabled={note.trim().length < 3} onClick={() => decide('withdrawn')}>
                        撤回术语申请
                      </button>
                    )}
                  </div>
                </fieldset>
              )}
            </>
          ) : (
            <div className="ws-actions">
              {a.editable && (
                <button className="primary" disabled={w.busy} onClick={() => start(true)}>
                  <PencilLine size={15} />
                  编辑双语术语
                </button>
              )}
              {['type', 'field', 'link'].includes(a.kind) && (
                <button
                  disabled={w.busy}
                  onClick={() => void w.ask((language() === 'en' ? 'Show records for ' : '查记录 ') + a.id)}
                >
                  查看关联记录 <ArrowRight size={15} />
                </button>
              )}
              {a.kind === 'knowledge' && (
                <button
                  disabled={w.busy}
                  onClick={() =>
                    void w.ask((language() === 'en' ? 'Find shared knowledge ' : '查询企业知识 ') + a.id)
                  }
                >
                  <BookOpen size={15} />
                  查看知识原文
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
export function TermPane({ w }: { w: Control }) {
  const { assets, match } = w.board!.terms!
  const ids = match?.ids ?? []
  const [study, change] = useState(!!w.board?.terms?.learning)
  const [selected, choose] = useState(ids.length === 1 ? ids[0] : '')
  const [onlyHits, limit] = useState(!!ids.length)
  const [query, search] = useState('')
  const [kind, filter] = useState('')
  const current = assets.find((a) => a.id === selected)
  const rows = assets
    .filter(
      (a) =>
        (!onlyHits || ids.includes(a.id)) &&
        (!kind || (kind === 'pending' ? !!a.pending : kind === a.kind)) &&
        (!query.trim() ||
          [a.id, ...phrases(a), a.text?.zh.definition ?? '', a.text?.en.definition ?? ''].some((s) =>
            normalize(s).includes(normalize(query)),
          )),
    )
    .sort((a, b) => Number(!!b.pending) - Number(!!a.pending))
  const page = usePage(rows, '业务术语', undefined, 6, [query, kind, onlyHits].join('/'))
  const back = () => {
    choose('')
    limit(false)
    filter('')
    search('')
  }
  if (study && w.board!.terms!.learning)
    return (
      <Governance
        w={w}
        inspect={(id) => {
          change(false)
          choose(id)
        }}
        back={() => {
          change(false)
          back()
        }}
        editor={(asset, c, done) => (
          <Editor
            w={w}
            key={c.id + asset.id}
            a={asset}
            candidate={c}
            close={(sent) => {
              if (sent) {
                change(false)
                choose(asset.id)
              } else done()
            }}
          />
        )}
      />
    )
  return (
    <section className="gl" aria-label="业务术语">
      {current ? (
        <Item a={current} w={w} key={current.id + (current.pending?.id ?? '') + current.version} back={back} />
      ) : (
        <>
          <div className="gl-top">
            <Languages size={18} />
            <h3>业务术语</h3>
            {w.board?.terms?.canLearn && (
              <button
                className="gl-compare"
                disabled={w.busy}
                onClick={async () => {
                  if (await w.run({ action: 'learning' })) change(true)
                }}
              >
                术语治理
              </button>
            )}
            {onlyHits && <button onClick={back}>全部术语</button>}
          </div>
          {onlyHits && match?.ambiguous && <p role="status">这个词有多种含义，请选择要查看或维护的资产。</p>}
          {!onlyHits &&
            !ids.length &&
            !/^(业务术语表|Business glossary)$/i.test(w.board?.history.at(-1)?.question ?? '') && (
              <p>没有识别出对应术语。请搜索资产名称或标识。</p>
            )}
          <div className="gl-filter">
            <label>
              <Search size={16} />
              <input
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                aria-label="查找业务术语"
                placeholder="搜索名称、定义、别名或行业术语"
              />
            </label>
            <select aria-label="资产分类" value={kind} onChange={(e) => filter(e.target.value)}>
              <option value="">全部资产</option>
              <option value="pending">待审核的术语</option>
              {Object.entries(assetKinds).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="gl-list">
            {page.rows.map((a) => (
              <button key={a.id} data-ref={a.id} disabled={w.busy} onClick={() => choose(a.id)}>
                <span>{assetKinds[a.kind]}</span>
                <strong translate="no">{localizedName(a, language())}</strong>
                <code translate="no">{a.key}</code>
                <small>
                  {a.pending
                    ? '待审核'
                    : a.stale
                      ? '待核对'
                      : a.version
                        ? 'v' + a.version
                        : a.text
                          ? '方案包术语'
                          : '待补充'}
                </small>
                <ArrowRight size={15} />
              </button>
            ))}
          </div>
          {!rows.length && (
            <p>{assets.length ? '没有匹配的术语。' : '发布本体或共享知识后，就能在这里维护术语。'}</p>
          )}
          {page.controls}
        </>
      )}
    </section>
  )
}

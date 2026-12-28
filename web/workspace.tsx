import { TrackOutcome } from './semantic-operations.tsx'
import { LabelSample } from './term-governance.tsx'
import { TermPane } from './terminology.tsx'
import { localizedName } from '../examples/semantics.ts'
import { language, searchText } from './i18n/locale.ts'
import { GoalBoard } from './objectives.tsx'
import { goalQuestion } from '../examples/objectives.ts'
import { MemoryPane, Related } from './knowledge.tsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Languages,
  ArrowRight,
  ChartNoAxesCombined,
  Target,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardList,
  History,
  Link2,
  ListChecks,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react'
import { api, type Data, type Write } from './data.ts'
import { Forms } from './forms.tsx'
import { Review } from './review.tsx'
import { usePage } from './page-list.tsx'
import { useUnsaved } from './edit-guard.ts'
import {
  hasWorkspace,
  roleName,
  stepNames,
  toolsFor,
  type Desk,
  type RequestItem,
} from '../examples/workspace.ts'
import type { ConnectionDraft } from '../src/workspace-data.ts'
import './workspace.css'

export function useDesk(d: Data, changed: () => void, write?: Write) {
  const enabled = hasWorkspace(d.access.current)
  const [board, set] = useState<Desk>(),
    [active, expand] = useState(false),
    [busy, lock] = useState(false)
  const [error, warn] = useState(''),
    [notice, tell] = useState('')
  const pending = useRef(false),
    epoch = useRef(0)
  const run = async (body: Record<string, unknown>, quiet = false) => {
    if (pending.current || !enabled) return
    const current = ++epoch.current
    pending.current = true
    lock(true)
    warn('')
    tell('')
    if (!quiet) expand(true)
    try {
      const data: Desk = await api(
        '/api/workspace',
        d.space.id,
        {
          ...body,
          ...(body.action === 'status' ? {} : { cursor: board?.cursor }),
        },
        body.action === 'forget',
      )
      if (current !== epoch.current) return
      if (body.action !== 'preview') set(data)
      if (body.action === 'move') {
        tell(
          (
            {
              prepare: '已送审。请由其他人独立审核。',
              approve: '已通过审核，等待建模管理员发布。',
              return: '已退回，提交人可查看原因。',
              publish: '关联已发布，可以查询最新记录。',
            } as Record<string, string>
          )[String(body.step)],
        )
        if (body.step === 'publish') changed()
      }
      if (body.action === 'submitTerm') tell('术语已送审，审核通过前继续使用当前版本。')
      if (body.action === 'decideTerm' && body.decision === 'published') changed()
      if (body.action === 'decideTerm')
        tell(
          body.decision === 'published'
            ? '术语已发布，原始数据保持不变。'
            : body.decision === 'returned'
              ? '术语已退回。'
              : '术语申请已撤回。',
        )
      if (body.action === 'propose') tell('已提交建议。管理者核对后会送审。')
      if (body.action === 'forget') tell('已清除当前身份的记录查询历史。')
      if (body.action === 'requestTrial') tell('已提交试用决定，等待另一位审核人确认。')
      if (body.action === 'decideTrial')
        tell(
          body.step === 'approve'
            ? '试用决定已执行，既有案件保留原版本。'
            : body.step === 'cancel'
              ? '已撤回试用决定。'
              : '已退回试用决定。',
        )
      if (body.action === 'proposeRevision') tell('修订已提交，等待另一位审核人确认。')
      if (body.action === 'reviewRevision')
        tell(
          body.step === 'approve'
            ? body.rolloutStamp
              ? '已通过试用审核，按确认范围分配新案件。'
              : '已发布新版。新案件将引用新版本。'
            : body.step === 'reject'
              ? '修订已退回，原版本保持不变。'
              : '修订已撤回。',
        )
      if (body.action === 'submitKnowledge') tell('建议已提交，等待另一位审核人确认。')
      if (body.action === 'reviewKnowledge')
        tell(
          body.step === 'approve'
            ? '已按指定岗位共享。'
            : body.step === 'withdraw'
              ? '已停止引用这条知识。'
              : '建议已退回。',
        )
      return data
    } catch (e) {
      if (current === epoch.current) warn((e as Error).message)
    } finally {
      if (current === epoch.current) {
        pending.current = false
        lock(false)
      }
    }
  }
  useEffect(() => {
    if (enabled) void run({ action: 'status' }, true)
    return () => {
      epoch.current++
      pending.current = false
    }
  }, [enabled, d.space.id, d.access.version, d.access.current.key])
  // An authorized workspace can start a draft before the user opens the report.
  // Merge only the keyed advice. A model response must never replace edits or a newer session.
  const batch = board?.memory?.governance?.operations.briefs
    .filter((b) => !b.draft)
    .slice(0, 4)
    .map((b) => b.key)
    .join(',')
  const [planError, failPlan] = useState('')
  useEffect(() => {
    if (!enabled || !board || busy || error || !batch) return
    const current = epoch.current
    let live = true
    const timer = setTimeout(() => {
      failPlan('')
      api('/api/workspace', d.space.id, {
        action: 'planExperiments',
        keys: batch.split(','),
        cursor: board.cursor,
      })
        .then((data: Desk) => {
          if (!live || current !== epoch.current || data.cursor !== board.cursor) return
          const g = board.memory!.governance!
          const ready = data.memory?.governance?.operations.briefs
          const briefs = g.operations.briefs.map(
            (b) => ready?.find((item) => item.key === b.key && item.id === b.id) ?? b,
          )
          if (!briefs.some((b, i) => b.draft && !g.operations.briefs[i].draft)) {
            failPlan('实验依据已变化，请刷新收益。')
            return
          }
          set({
            ...board,
            memory: { ...board.memory!, governance: { ...g, operations: { ...g.operations, briefs } } },
          })
        })
        .catch(() => {
          if (live && current === epoch.current) failPlan('实验草案暂不可用，请刷新收益重试。')
        })
    }, 900)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [enabled, board, batch, busy, error, d.space.id])
  const ask = (question: string) => run({ action: 'ask', question })
  const tools = board?.tools ?? toolsFor(d.access.current)
  const todo = board?.requests.filter((r) => r.next || r.canReturn).length ?? 0
  const save: Write = async (path, body, done) => {
    if (!write) return false
    const success = await write(path, body, done)
    if (success) tell(path === '/api/sources' ? '已提交，等待资料审核。' : '资料状态已更新。')
    return success
  }
  return {
    d,
    enabled,
    board,
    active,
    busy,
    error,
    notice,
    run,
    planError,
    ask,
    tools,
    todo,
    save,
    close: () => expand(false),
  }
}
export type Control = ReturnType<typeof useDesk>
const tasks = '查看我的关联待办'
const shortcuts: Record<string, string> = {
  业务术语表: 'Business glossary',
  目标与巡检: 'Goals and monitoring',
  待审核企业知识: 'Company knowledge awaiting review',
  企业知识: 'Company knowledge',
  业务优化运营中心: 'Business optimization',
  知识治理: 'Knowledge governance',
  查记录: 'Show all records',
  查资料: 'Show sources',
  补充资料: 'Attach evidence',
  审核资料: 'Review sources',
  查关联完整性: 'Which records are missing links?',
  补充关联: 'Suggest a link',
  [tasks]: 'My tasks',
}
function nameFor(w: Control, id: string | undefined, fallback: string) {
  const asset = id && w.board?.terms?.assets.find((a) => a.id === id)
  return asset ? localizedName(asset, language()) : fallback
}
function Arrow({ from, label, to }: { from: string; label: string; to: string }) {
  return (
    <div className="ws-edge">
      <b>{from}</b>
      <span>
        {label}
        <ArrowRight size={15} />
      </span>
      <b>{to}</b>
    </div>
  )
}
function Editor({ w }: { w: Control }) {
  const { d, board, run, busy } = w
  const model = d.releases[0]?.definition
  const [draft, set] = useState<ConnectionDraft>(
    board?.result?.suggestion ?? {
      fromId: d.objects.some(
        (o) => o.id === board?.result?.focus && model?.links.some((l) => l.from === o.kind),
      )
        ? board!.result!.focus!
        : '',
      toId: '',
      relation: '',
      basis: '',
    },
  )
  const [preview, show] = useState<Desk['preview']>()
  const [id] = useState(() => crypto.randomUUID())
  const [term, filter] = useState('')
  const patch = (delta: Partial<ConnectionDraft>) => {
    set({ ...draft, ...delta })
    show(undefined)
  }
  const first = d.objects.find((r) => r.id === draft.fromId)
  const choices = model?.links.filter((l) => !first || l.from === first.kind) ?? []
  const rule = choices.find((l) => l.key === draft.relation)
  const options = (source: boolean) =>
    d.objects
      .filter((o) =>
        source
          ? model?.links.some((l) => l.from === o.kind)
          : rule && o.kind === rule.to && o.id !== draft.fromId,
      )
      .filter(
        (o) =>
          [draft.fromId, draft.toId].includes(o.id) ||
          !term.trim() ||
          searchText(o.title, o.code).includes(term.toLowerCase().trim()),
      )
      .map((o) => (
        <option key={o.id} value={o.id}>
          {o.title} · {o.code}
        </option>
      ))
  useUnsaved(!!(draft.basis || draft.toId))
  if (!model?.links.length || !d.objects.length)
    return <p>请先由建模管理员发布关联方式，并在「记录与关联」中添加业务记录。</p>
  return (
    <fieldset className="ws-edit" disabled={busy}>
      {d.objects.length > 18 && (
        <input
          aria-label="筛选可选记录"
          value={term}
          placeholder="按名称或编号缩小选择范围"
          onChange={(e) => filter(e.target.value)}
        />
      )}
      <div className="ws-fields">
        <label>
          要维护的记录
          <select
            aria-label="要维护的记录"
            value={draft.fromId}
            onChange={(e) => patch({ fromId: e.target.value, relation: '', toId: '' })}
          >
            <option value="">选择要维护的记录</option>
            {options(true)}
          </select>
        </label>
        <label>
          关联方式
          <select
            aria-label="关联方式"
            disabled={!first}
            value={draft.relation}
            onChange={(e) => patch({ relation: e.target.value, toId: '' })}
          >
            <option value="">选择关联方式</option>
            {choices.map((l) => (
              <option key={l.key} value={l.key}>
                {nameFor(w, 'link:' + l.key, l.label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          关联到的记录
          <select
            aria-label="关联到的记录"
            disabled={!rule}
            value={draft.toId}
            onChange={(e) => patch({ toId: e.target.value })}
          >
            <option value="">选择要关联的记录</option>
            {options(false)}
          </select>
        </label>
      </div>
      <label>
        业务依据
        <input
          aria-label="业务依据"
          value={draft.basis}
          maxLength={120}
          placeholder="例如，交接单第 3 行注明了设备所属车间"
          onChange={(e) => patch({ basis: e.target.value })}
        />
      </label>
      {preview && (
        <>
          <Arrow {...preview} />
          <p>{preview.impact}</p>
        </>
      )}
      <button
        className="primary"
        disabled={busy || !draft.toId || draft.basis.trim().length < 3}
        onClick={async () => {
          if (preview) await run({ action: 'propose', draft, id, stamp: preview.stamp })
          else show((await run({ action: 'preview', draft }))?.preview)
        }}
      >
        {preview ? '确认提交建议' : '预览影响'}
      </button>
    </fieldset>
  )
}
function Ticket({ item: r, w }: { item: RequestItem; w: Control }) {
  const [reason, edit] = useState('')
  useUnsaved(!!reason)
  const act = (step: string) =>
    w.run({ action: 'move', id: r.id, revision: r.revision, check: r.check, step, note: reason })
  const blocked = w.busy || reason.trim().length < 3
  return (
    <article className="ws-item">
      <div className="ws-row">
        <strong>{stepNames[r.stage]}</strong>
        {r.mine && <small>我提交的</small>}
      </div>
      <Arrow {...r} />
      <p>
        <b>业务依据</b>　{r.basis}
      </p>
      <p>
        <b>影响范围</b>　{r.impact}
      </p>
      {r.note && (
        <p>
          <b>处理意见</b>　{r.note}
        </p>
      )}
      {r.stale && <p role="alert">关联或字段定义已经变化，请退回并重新核对。</p>}
      {(r.next || r.canReturn) && (
        <>
          <label>
            本次处理意见
            <input
              aria-label="本次处理意见"
              maxLength={240}
              value={reason}
              onChange={(e) => edit(e.target.value)}
              placeholder="写明核对结果或退回原因，至少 3 个字"
            />
          </label>
          <div className="ws-actions">
            {r.next && (
              <button
                className="primary"
                disabled={blocked}
                onClick={() => void act(r.next === 'review' ? 'approve' : r.next!)}
              >
                <Check size={15} />
                {{ prepare: '核对并送审', review: '审核通过', publish: '确认发布关联' }[r.next]}
              </button>
            )}
            {r.canReturn && (
              <button disabled={blocked} onClick={() => void act('return')}>
                退回建议
              </button>
            )}
          </div>
        </>
      )}
    </article>
  )
}
function Queue({ w }: { w: Control }) {
  const list = w.board?.requests ?? []
  const page = usePage(
    [...list].sort((a, b) => Number(!!b.next) - Number(!!a.next)),
    '关联变更',
    (r) => [r.from, r.to, r.label, stepNames[r.stage]].join(' '),
    3,
  )
  return (
    <div>
      {page.controls}
      {page.rows.map((r) => (
        <Ticket item={r} w={w} key={r.id + r.revision} />
      ))}
      {!list.length && <p>暂无关联建议。新建议提交后会显示在这里。</p>}
    </div>
  )
}
function Attach({ w }: { w: Control }) {
  const { board, d } = w
  const [id, choose] = useState(board?.result?.focus ?? '')
  const [editing, open] = useState(false)
  const record = d.objects.find((v) => v.id === id)
  if (!d.objects.length) return <p>请先到「记录与关联」新建一条业务记录。</p>
  return (
    <div className="ws-actions">
      <select value={id} aria-label="资料对应的记录" onChange={(e) => choose(e.target.value)}>
        <option value="">选择资料对应的业务记录</option>
        {d.objects.map((v) => (
          <option key={v.id} value={v.id}>
            {v.title} · {v.code}
          </option>
        ))}
      </select>
      <button className="primary" disabled={!record} onClick={() => open(true)}>
        填写资料
      </button>
      {editing && record && (
        <Forms
          name="source"
          d={d}
          o={record}
          close={() => open(false)}
          write={w.save}
          navigate={() => {}}
          changeSpace={() => {}}
        />
      )}
    </div>
  )
}
function Results({ w }: { w: Control }) {
  const data = w.board?.result
  const page = usePage(data?.lines ?? [], '查询结果', (x) => x.title + ' ' + x.detail, 5, w.board?.cursor)
  if (w.board?.terms?.open) return <TermPane w={w} key={w.board.cursor} />
  if (!data) return null
  if (data.type === 'memory' && goalQuestion(w.board?.history.at(-1)?.question ?? ''))
    return w.board?.goals ? (
      <GoalBoard w={w} key={w.board.cursor} />
    ) : (
      <p>{language() === 'en' && data.summaryEn ? data.summaryEn : data.summary}</p>
    )
  return (
    <div className="ws-result">
      <h3 translate={data.focus && data.type === 'records' ? 'no' : undefined}>{data.title}</h3>
      <p>{language() === 'en' && data.summaryEn ? data.summaryEn : data.summary}</p>
      {data.type === 'memory' && w.board?.memory && <MemoryPane key={w.board.cursor} w={w} />}
      {data.type === 'attach' && <Attach w={w} key={w.board?.cursor} />}
      {data.type === 'checkSources' && (
        <div className="ws-sources">
          <Review d={w.d} write={w.save} />
        </div>
      )}
      {data.type === 'suggest' && <Editor w={w} key={w.board?.cursor} />}
      {page.controls}
      {page.rows.map((x, i) => (
        <div className="ws-line" key={i}>
          {(data.type === 'records' && !data.focus) ||
          (data.type === 'quality' && w.tools.includes('records')) ? (
            <button
              translate="no"
              onClick={() => void w.ask((language() === 'en' ? 'Show record ' : '查记录 ') + x.title)}
              disabled={w.busy}
            >
              {x.title}
              <ArrowRight size={14} />
            </button>
          ) : (
            <b translate={data.type === 'knowledge' || data.type === 'records' ? 'no' : undefined}>
              {x.evidenceField
                ? x.evidenceField.name +
                  ' · ' +
                  nameFor(w, x.evidenceField.ref, x.evidenceField.label) +
                  ' = ' +
                  x.evidenceField.value
                : nameFor(w, x.titleRef, x.title)}
            </b>
          )}
          {x.spec ? (
            <span>
              {!!x.values?.length && <span translate="no">{x.values.join(', ')} · </span>}
              {x.spec}
            </span>
          ) : (
            <span translate={['records', 'knowledge', 'quality'].includes(data.type) ? 'no' : undefined}>
              {nameFor(w, x.detailRef, x.detail)}
            </span>
          )}
          {x.note && (
            <details>
              <summary>{data.type === 'records' ? '查看依据' : '查看原文'}</summary>
              <p translate="no">{x.note}</p>
            </details>
          )}
        </div>
      ))}
      {!!data.count && data.count > data.lines.length && (
        <small>当前显示前 {data.lines.length} 条，请输入更具体的名称或编号。</small>
      )}
      {data.focus && data.type === 'records' && w.tools.includes('knowledge') && (
        <button
          onClick={() => void w.ask(language() === 'en' ? 'Show its sources' : '查这条记录的依据')}
          disabled={w.busy}
        >
          查看这条记录的依据
        </button>
      )}
    </div>
  )
}
export function DeskTools({ w, compact = false }: { w: Control; compact?: boolean }) {
  const { tools, board, busy, todo } = w
  const g = board?.memory?.governance
  const button = (question: string, label: string, icon: ReactNode) => (
    <button
      type="button"
      disabled={busy || !board}
      onClick={() => void w.ask(language() === 'en' ? (shortcuts[question] ?? question) : question)}
    >
      {icon}
      {label}
    </button>
  )
  return (
    <div className="ws-actions">
      {compact && !!board?.history.length && (
        <button disabled={busy} onClick={() => void w.run({ action: 'status' })}>
          <History size={15} />
          最近提问
        </button>
      )}
      {!compact && board?.goals && button('目标与巡检', '目标与巡检', <Target size={15} />)}
      {tools.includes('recall') &&
        button(
          board?.memory?.pending ? '待审核企业知识' : '企业知识',
          '企业知识' + (board?.memory?.pending ? ' · ' + board.memory.pending + ' 待审' : ''),
          <BookOpen size={15} />,
        )}
      {g &&
        button(
          '业务优化运营中心',
          '业务优化' + (g.operations.briefs.length ? ' · ' + g.operations.briefs.length + ' 项建议' : ''),
          <ChartNoAxesCombined size={15} />,
        )}
      {g &&
        !!(g.alerts || g.reviews) &&
        button(
          '知识治理',
          g.reviews ? '知识修订 · ' + g.reviews + ' 待审' : '知识治理 · ' + g.alerts + ' 需核对',
          <ListChecks size={15} />,
        )}
      {tools.includes('records') && button('业务术语表', '业务术语', <Languages size={15} />)}
      {tools.includes('records') && button('查记录', '查记录', <Search size={15} />)}
      {tools.includes('knowledge') && button('查资料', '查依据', <BookOpen size={15} />)}
      {tools.includes('attach') && button('补充资料', '补充资料', <BookOpen size={15} />)}
      {tools.includes('checkSources') && button('审核资料', '审核资料', <ShieldCheck size={15} />)}
      {tools.includes('quality') && button('查关联完整性', '查缺失关联', <ListChecks size={15} />)}
      {tools.includes('suggest') && button('补充关联', '补充关联', <Link2 size={15} />)}
      {tools.some((t) => ['prepare', 'publish', 'review', 'suggest'].includes(t)) &&
        button(tasks, '关联待办' + (todo ? ' · ' + todo : ''), <ClipboardList size={15} />)}
      {!compact && button('我能做什么', '我的权限', <ShieldCheck size={15} />)}
    </div>
  )
}
function QueryFeedback({ w }: { w: Control }) {
  const [open, toggle] = useState(false)
  const { assets, feedback } = w.board!.terms!
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>反馈这次查询</summary>
      {open && feedback && (
        <div className="gl learn">
          <LabelSample w={w} assets={assets} sample={feedback.sample} feedback />
        </div>
      )}
    </details>
  )
}

export function DeskPanel({
  w,
  children,
  owner = false,
}: {
  w: Control
  children: ReactNode
  owner?: boolean
}) {
  const { d, board } = w
  const showingQueue =
    board?.result?.type === 'tasks' || (!!w.notice && !!board?.requests.length && board.result === undefined)
  return (
    <section className="ws-panel" aria-label="业务关系助手" aria-busy={w.busy}>
      <div className="ws-heading">
        <div>
          <h2>
            {board?.goals && goalQuestion(board.history.at(-1)?.question ?? '') ? '目标与巡检' : '业务关系助手'}
          </h2>
          <p>
            {roleName(d.access.current)}　·　
            {d.access.current.scope === 'orders' ? '仅查看指定订单的记录' : '当前企业的授权记录'}
          </p>
        </div>
        {owner && (
          <button onClick={w.close} title="返回业务分析与配置">
            <X size={16} />
            收起
          </button>
        )}
      </div>
      {w.error && (
        <p role="alert">
          {w.error}{' '}
          <button onClick={() => void w.run({ action: 'status' })}>
            <RefreshCw size={14} />
            重新核对
          </button>
        </p>
      )}
      {!!w.notice && (
        <p role="status" className="ws-notice">
          {w.notice}
        </p>
      )}
      {board && board.history.length > 0 && (
        <details className="ws-history">
          <summary>
            <History size={14} />
            最近提问 · {board.history.length}
            <ChevronDown size={13} />
          </summary>
          {board.history
            .slice()
            .reverse()
            .map((t, i) => (
              <button translate="no" key={i} disabled={w.busy} onClick={() => void w.ask(t.question)}>
                {t.question}
              </button>
            ))}
          <button disabled={w.busy} onClick={() => void w.run({ action: 'forget' })}>
            清除提问记录
          </button>
        </details>
      )}
      {board?.result &&
        !['目标与巡检', shortcuts.目标与巡检].includes(board.history.at(-1)?.question ?? '') && (
          <p className="ws-user" translate="no">
            {board.history.at(-1)?.question}
          </p>
        )}
      {board?.terms?.optimized && !board.terms.learning && <small>已使用审核通过的匹配方案</small>}
      {board?.terms?.prompt?.length && (
        <div className="ws-actions">
          <small>
            {board.terms.prompt.includes('miss')
              ? '没有找到相关知识'
              : board.terms.prompt.includes('unknown')
                ? '未识别这条表达'
                : '你最近多次查询了这条表达'}
          </small>
          <button
            disabled={w.busy}
            onClick={() => void w.ask(language() === 'en' ? 'Semantic optimization' : '语义优化')}
          >
            查看优化建议
          </button>
        </div>
      )}
      {(board?.result || board?.terms?.open) && <Results w={w} />}
      {board?.terms?.tracking && (
        <TrackOutcome w={w} key={board.terms.tracking.id} offer={board.terms.tracking} />
      )}
      {board?.terms?.feedback && <QueryFeedback key={board.terms.feedback.sample.id} w={w} />}
      {board?.result && ['records', 'knowledge', 'suggest'].includes(board.result.type) && <Related w={w} />}
      {showingQueue && <Queue w={w} />}
      {children}
      {board?.goals && goalQuestion(board.history.at(-1)?.question ?? '') ? (
        <details>
          <summary>其他工作台工具</summary>
          <DeskTools w={w} />
        </details>
      ) : (
        <DeskTools w={w} />
      )}
    </section>
  )
}

export function Prompt({ w }: { w: Control }) {
  const [text, edit] = useState('')
  const example = w.d.objects[0]?.code
  useUnsaved(!!text)
  return (
    <form
      className="cc-compose"
      onSubmit={async (e) => {
        e.preventDefault()
        if (await w.ask(text)) edit('')
      }}
    >
      <textarea
        value={text}
        maxLength={2000}
        aria-label="业务提问"
        disabled={w.busy}
        placeholder={
          w.tools.includes('review')
            ? '哪些关联变更需要我审核？'
            : example
              ? '输入名称或编号，例如「查 ' + example + ' 的关联」'
              : '输入业务记录的名称或编号…'
        }
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing)
            e.currentTarget.form?.requestSubmit()
        }}
      />
      <div className="cc-line">
        <small>仅查授权记录，智能识别时会将本次问题发送给模型。</small>
        <button className="primary" disabled={!w.board || w.busy || !text.trim()}>
          <Send size={15} />
          {w.busy ? '正在核对' : '发送'}
        </button>
      </div>
    </form>
  )
}
export function BusinessHome({ d, changed }: { d: Data; changed: () => void }) {
  const w = useDesk(d, changed)
  return (
    <div className="cc studio-home ws-home">
      <div className="cc-top">
        <p>{d.space.title}</p>
        <button disabled={w.busy} onClick={() => void w.run({ action: 'status' })}>
          <RefreshCw size={15} />
          刷新
        </button>
      </div>
      <div className="cc-home">
        <DeskPanel w={w}>
          <Prompt w={w} />
        </DeskPanel>
      </div>
    </div>
  )
}

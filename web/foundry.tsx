import { language, searchText } from './i18n/locale.ts'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Database, FileText, RefreshCw, Upload } from 'lucide-react'
import type { Workbench } from '../src/foundry-workbench.ts'
import { api } from './data.ts'
import { useUnsaved, confirmDiscard as leave } from './edit-guard.ts'
import './foundry.css'

const labels: Record<string, string> = {
  QUEUED: '已排队',
  RUNNING: '正在整理对象、字段和关联',
  NEEDS_INPUT: '需要你确认',
  FAILED: '生成失败',
  CANCELLED: '已取消',
  SUCCEEDED: '草稿已生成',
  writing: '正在生成图谱数据',
  ready: '图谱已就绪',
  failed: '图谱数据导入失败',
  partial: '图谱不完整',
  deleting: '正在取消',
}
const next = (old: string[], key: string) => (old.includes(key) ? old.filter((v) => v !== key) : [...old, key])

export function FoundryWorkbench({
  space,
  owner,
  initial,
  back,
}: {
  space: string
  owner: boolean
  initial: string
  back: () => void
}) {
  const [b, set] = useState<Workbench>(),
    [busy, run] = useState(false),
    [warning, warn] = useState(''),
    lock = useRef(false)
  const [goal, type] = useState(initial),
    [target, pick] = useState(''),
    [filter, find] = useState('')
  const [sets, choose] = useState<string[]>([]),
    [connectors, connect] = useState<string[]>([])
  const [entity, chooseEntity] = useState(''),
    [confirmDiscard, confirm] = useState(false)
  const [answers, answer] = useState<Record<string, string>>({}),
    [note, write] = useState(''),
    [item, edit] = useState(''),
    [toml, replace] = useState('')
  const { task, version, load } = b?.state ?? {},
    review = b?.review,
    waiting = review?.state === 'pending',
    approved = review?.state === 'approved'
  const active = !!task && ['QUEUED', 'RUNNING', 'NEEDS_INPUT'].includes(task.phase)
  const watching =
    task?.phase === 'RUNNING' || task?.phase === 'QUEUED' || load?.status === 'writing' || waiting
  const dirty = !!(
    (!b?.draft && goal.trim() && goal !== initial) ||
    note.trim() ||
    entity.trim() ||
    toml.trim() ||
    Object.values(answers).some((v) => v.trim())
  )
  useUnsaved(dirty)
  const get = () =>
    api('/api/center/foundry', space, { seq: 0, command: { action: 'status' } }) as Promise<Workbench>
  async function act(action = 'status', values: object = {}) {
    if (lock.current) return
    lock.current = true
    run(true)
    warn('')
    try {
      if (action !== 'status')
        await api('/api/center/foundry', space, {
          revision: b?.revision,
          seq: b?.seq ?? 0,
          command: { action, ...values },
        })
      const view = await get()
      set(view)
      if (action === 'upload' && view.upload) choose((old) => [...new Set([...old, view.upload!])])
      if (['bind', 'reset'].includes(action)) {
        choose([])
        connect([])
        pick('')
        find('')
        if (action === 'reset') type(initial)
      }
      if (action !== 'status') {
        answer({})
        write('')
        chooseEntity('')
        confirm(false)
        edit('')
        replace('')
      }
    } catch (e) {
      warn((e as Error).message)
      if (action !== 'status')
        await get()
          .then(set)
          .catch(() => {})
    } finally {
      run(false)
      lock.current = false
    }
  }
  useEffect(() => {
    void act()
  }, [])
  useEffect(() => {
    if (!watching || b?.warning || b?.pending) return
    let closed = false,
      reading = false
    const timer = setInterval(async () => {
      if (document.hidden || lock.current || reading) return
      reading = true
      const seq = b?.seq
      try {
        const view = await get()
        if (!closed && !lock.current) set((prev) => (prev?.seq === seq ? view : prev))
      } catch (e) {
        if (!closed) warn((e as Error).message)
      } finally {
        reading = false
      }
    }, 5500)
    return () => {
      closed = true
      clearInterval(timer)
    }
  }, [watching, b?.seq, b?.warning, b?.pending])
  const conflict = b?.cards?.[0]
  const step = b?.published ? 4 : review?.kind === 'release' ? 3 : load || version ? 2 : task ? 1 : 0
  const title = b?.published
    ? '图谱已发布'
    : b?.pending
      ? '操作结果待核对'
      : waiting
        ? '等待独立审核'
        : approved
          ? review?.kind === 'bootstrap'
            ? '可以首次导入数据'
            : '可发布图谱'
          : review?.state === 'rejected'
            ? '已退回修改'
            : load
              ? labels[load.status]
              : task
                ? labels[task.phase]
                : !b
                  ? '正在读取工作区'
                  : !owner && !b.review
                    ? '暂无待审核的图谱'
                    : !b.bound
                      ? '连接工作区'
                      : '要管理哪些业务记录？它们之间如何关联？'
  const binding = (
    <div className="fw-row">
      <select aria-label="目标本体" value={target} onChange={(e) => pick(e.target.value)}>
        <option value="">选择已授权的业务模型</option>
        {b?.options.map((t) => (
          <option key={t.key} value={t.key}>
            {t.name}
          </option>
        ))}
      </select>
      <button className="primary" disabled={!target} onClick={() => act('bind', { target })}>
        确认绑定
      </button>
    </div>
  )
  const visible = (name: string) => searchText(name).includes(filter.trim().toLowerCase())
  return (
    <div className="fw" aria-busy={busy}>
      <div className="fw-top">
        <button
          onClick={() => {
            if (!dirty || leave()) back()
          }}
          disabled={busy}
        >
          <ArrowLeft size={16} />
          返回工作室
        </button>
        <span>{b?.bound}</span>
        <button onClick={() => act()} disabled={busy}>
          <RefreshCw size={15} />
          刷新
        </button>
      </div>
      <ol className="fw-steps" aria-label="建模进度">
        {['选择来源', '生成业务模型', '验证图谱', '独立审核', '发布'].map((s, i) => (
          <li key={s} aria-current={step === i ? 'step' : undefined} className={step >= i ? 'on' : ''}>
            <span>{step > i ? <Check size={15} /> : i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      <fieldset disabled={busy}>
        <h1 aria-live="polite">{title}</h1>
        {busy && <p role="status">正在核对远端状态…</p>}
        {(warning || b?.warning || b?.unavailable) && (
          <p role="alert">{warning || b?.warning || '绑定已变化，请重新核对授权。'}</p>
        )}
        {b?.changed && <p role="alert">当前图谱数据与已发布版本不一致，请先核对版本。</p>}
        {b && !b.bound && (owner && b.options.length ? binding : <p>请联系工作区所有者完成绑定。</p>)}
        {b?.bound && owner && !b.draft && !b.pending && (
          <>
            <textarea
              autoFocus
              aria-label="建模需求"
              placeholder="例如，关联库存和仓库，按货号识别同一商品，保留每个仓库的可用数量。"
              maxLength={2000}
              rows={4}
              value={goal}
              onChange={(e) => type(e.target.value)}
            />
            <div className="fw-row">
              <h2>授权来源</h2>
              <span>
                已选 {sets.length} 份资料、{connectors.length} 个数据连接
              </span>
              {b.uploadable && (
                <label className="fw-upload">
                  <Upload size={15} />
                  上传资料
                  <input
                    aria-label="上传建模资料"
                    type="file"
                    accept=".csv,.tsv,.md,.txt,.json,.jsonl"
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (!file) return
                      if (file.size > 4000000) return warn('请选择 4 MB 以内的文本或表格')
                      await act('upload', { name: file.name, content: await file.text() })
                    }}
                  />
                </label>
              )}
            </div>
            <p>选择至少两份资料，或一个已同步的数据连接。仅使用勾选的来源，生成后等你确认。</p>
            {b.catalog && b.catalog.sets.length + b.catalog.connectors.length > 6 && (
              <input
                type="search"
                placeholder="搜索资料或数据连接"
                aria-label="搜索来源"
                value={filter}
                onChange={(e) => find(e.target.value)}
              />
            )}
            <div className="fw-sources">
              {b.catalog?.sets
                .filter((t) => visible(t.name))
                .map((t) => (
                  <label key={t.id}>
                    <input
                      type="checkbox"
                      checked={sets.includes(t.id)}
                      onChange={() => choose(next(sets, t.id))}
                    />
                    <FileText size={16} />
                    {t.name}
                    <small>{t.documents} 份</small>
                  </label>
                ))}
              {b.catalog?.connectors
                .filter((t) => visible(t.name))
                .map((t) => (
                  <label key={t.id}>
                    <input
                      type="checkbox"
                      checked={connectors.includes(t.id)}
                      onChange={() => connect(next(connectors, t.id))}
                    />
                    <Database size={16} />
                    {t.name}
                    <small>{t.tables.join('、')}</small>
                  </label>
                ))}
            </div>
            <div className="fw-row">
              <button
                className="primary"
                disabled={goal.trim().length < 3 || (!connectors.length && sets.length < 2)}
                onClick={() => act('generate', { goal, sets, connectors })}
              >
                生成业务模型 <ArrowRight size={16} />
              </button>
            </div>
            {b.options.length > 1 && (
              <details>
                <summary>更换绑定后，旧任务将归档</summary>
                {binding}
              </details>
            )}
          </>
        )}
        {b?.published && initial && <p className="fa-user">本次建模需求　{initial}</p>}
        {b?.draft && (
          <>
            {b.draft.goal.length > 140 ? (
              <details className="fw-long">
                <summary>建模需求 · {b.draft.goal.slice(0, 54)}…</summary>
                <p>{b.draft.goal}</p>
              </details>
            ) : (
              <p className="fw-goal">{b.draft.goal}</p>
            )}
            <small>{b.draft.labels.map((v) => v.replace(/ · [a-f0-9]{12}$/, '')).join('　·　')}</small>
            {b.pending && owner && (
              <>
                <p>上次操作缺少回执。请先核对，避免重复生成或发布。</p>
                <button onClick={() => act('recover')}>核对并恢复</button>
                {!['publish', 'stage', 'discard', 'cancelLoad'].includes(b.pending) && (
                  <details>
                    <summary>人工处理未确认的操作</summary>
                    <p>请确认远端状态。等待两分钟后可结束本地等待，远端任务仍会保留。</p>
                    <input placeholder="核对说明" value={note} onChange={(e) => write(e.target.value)} />
                    <button disabled={note.trim().length < 2} onClick={() => act('abandon', { note })}>
                      结束等待
                    </button>
                  </details>
                )}
              </>
            )}
            {version && (
              <div className="fw-definition">
                <div>
                  <b>对象</b>
                  {version.types.join('、')}
                </div>
                <div>
                  <b>关系</b>
                  {version.links.join('、') || '未定义'}
                </div>
                {!!review?.counts?.length && (
                  <div>
                    <b>已验证</b>
                    {review.counts.map((c) => c.name + ' × ' + c.count).join('　')}
                  </div>
                )}
                <details>
                  <summary>查看对象、字段与关联</summary>
                  <pre>{version.toml}</pre>
                </details>
              </div>
            )}
            {b.decisions ? (
              <p>
                已记录 {b.decisions} 项人名裁定，{b.published ? '已再次核对图谱。' : '下次导入后核对。'}
              </p>
            ) : null}
            {conflict && version && owner && !waiting && !b.published && (
              <div className="fw-definition">
                <b>当前图谱的人名冲突</b>
                <p>
                  {conflict.normName} · {conflict.type} · 资料 {conflict.docId.slice(0, 8)}
                </p>
                {load && !load.current ? (
                  <p>预览版本只读。请撤下预览后再处理当前图谱的冲突。</p>
                ) : (
                  <>
                    <input
                      aria-label="已有实体标识"
                      placeholder="输入已核对的实体标识"
                      value={entity}
                      onChange={(e) => chooseEntity(e.target.value)}
                    />
                    <button
                      disabled={!entity.trim()}
                      onClick={() =>
                        act('settle', { reviewKey: conflict.reviewKey, resolve: { entityKey: entity } })
                      }
                    >
                      确认关联
                    </button>
                    <button
                      onClick={() =>
                        act('settle', { reviewKey: conflict.reviewKey, resolve: { notInData: true } })
                      }
                    >
                      确认数据中不存在
                    </button>
                  </>
                )}
              </div>
            )}
            {review && (
              <p>
                {review.kind === 'bootstrap' ? '首次导入审核' : '图谱发布审核'} ·{' '}
                {review.state === 'approved' ? '已通过' : waiting ? '待审核' : '已退回'} {review.note}
              </p>
            )}
            {!b.pending && !b.published && (
              <>
                {active && owner && task && (
                  <>
                    {task.phase === 'NEEDS_INPUT' ? (
                      <>
                        {task.questions.map((q) => (
                          <label className="fw-question" key={q.id}>
                            {q.text}
                            {q.options.map((o) => (
                              <button key={o} onClick={() => answer({ ...answers, [q.id]: o })}>
                                {o}
                              </button>
                            ))}
                            <input
                              value={answers[q.id] || ''}
                              placeholder="填写答复"
                              onChange={(e) => answer({ ...answers, [q.id]: e.target.value })}
                            />
                          </label>
                        ))}
                        <button
                          className="primary"
                          disabled={
                            !task.questions.length || task.questions.some((q) => !answers[q.id]?.trim())
                          }
                          onClick={() =>
                            act('answer', {
                              round: task.round,
                              answers: task.questions.map((q) => ({ questionId: q.id, text: answers[q.id] })),
                            })
                          }
                        >
                          确认并继续
                        </button>
                      </>
                    ) : (
                      <p>{task.steps ? '已完成 ' + task.steps + ' 步。' : ''}离开页面后仍会继续生成。</p>
                    )}
                    <button onClick={() => act('cancel')}>取消生成</button>
                  </>
                )}
                {owner && version && !load && b.draft.first && (
                  <p>首次导入会将这批数据设为当前图谱。请先审核字段和关联，导入后再验证并送审发布。</p>
                )}
                {owner && !waiting && version && (
                  <div className="fw-row">
                    {!load && (!b.draft.first || approved) ? (
                      <button className="primary" onClick={() => act('stage')}>
                        {b.draft.first ? '确认首次导入' : '导入预览版本'}
                      </button>
                    ) : approved && load ? (
                      <button className="primary" onClick={() => act('publish')}>
                        确认发布图谱
                      </button>
                    ) : !load || load.status === 'ready' ? (
                      <button className="primary" onClick={() => act('submit')}>
                        {load ? '验证图谱并送审' : '提交首次导入审核'}
                      </button>
                    ) : null}
                    {load &&
                      !load.current &&
                      !b.draft.first &&
                      ['ready', 'failed', 'partial'].includes(load.status) &&
                      (confirmDiscard ? (
                        <>
                          <span>将移除本次预览，保留正式图谱和版本。</span>
                          <button onClick={() => act('discard', { confirm: true })}>确认撤下</button>
                          <button onClick={() => confirm(false)}>保留预览</button>
                        </>
                      ) : (
                        <button onClick={() => confirm(true)}>撤下预览</button>
                      ))}
                    {load?.status === 'writing' && !load.current && !b.draft.first && (
                      <button onClick={() => act('cancelLoad')}>取消导入</button>
                    )}
                  </div>
                )}
                {owner && version && !waiting && !load && (
                  <details>
                    <summary>修订草稿</summary>
                    <input value={item} placeholder="条目标识" onChange={(e) => edit(e.target.value)} />
                    <textarea
                      value={toml}
                      placeholder="填写替换该条目的 TOML 定义"
                      onChange={(e) => replace(e.target.value)}
                    />
                    <button
                      disabled={!item.trim() || !toml.trim()}
                      onClick={() => act('revise', { edits: [{ put: { itemId: item, toml } }] })}
                    >
                      生成修订版本
                    </button>
                  </details>
                )}
                {!owner && waiting && (
                  <>
                    <textarea
                      aria-label="图谱审核意见"
                      placeholder="填写审核意见"
                      value={note}
                      maxLength={400}
                      onChange={(e) => write(e.target.value)}
                    />
                    <div className="fw-row">
                      <button
                        disabled={note.trim().length < 2}
                        onClick={() => act('review', { approve: false, note })}
                      >
                        退回修改
                      </button>
                      <button
                        className="primary"
                        disabled={note.trim().length < 2 || !!b.warning}
                        onClick={() => act('review', { approve: true, note })}
                      >
                        核对并通过
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
            {owner &&
              !waiting &&
              !active &&
              !b.pending &&
              (b.published || !b.draft || !load || b.draft.first) && (
                <button className={b.published ? 'primary' : ''} onClick={() => act('reset')}>
                  {b.published ? (initial ? '使用本次需求新建版本' : '新建建模任务') : '归档当前任务'}
                </button>
              )}
            <details>
              <summary>任务与版本记录</summary>
              <p>
                生成　{task?.id || '待核对'}
                <br />
                版本　{task?.version || '待生成'}
                <br />
                导入批次　{load?.id || '待导入'}
              </p>
            </details>
          </>
        )}
        {b?.release && (
          <small>
            当前发布于 {new Date(b.release.published_at).toLocaleString(language())} · {b.release.id.slice(0, 8)}
          </small>
        )}
      </fieldset>
    </div>
  )
}

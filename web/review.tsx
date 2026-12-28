import { usePage } from './page-list.tsx'
import { useState, type FormEvent } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { published, csvColumns, show, stamp, type Data, type Source, type Write } from './data.ts'
import { Empty, Evidence, Modal, Status } from './ui.tsx'
import { Input } from './forms.tsx'
export function Review({ d, write }: { d: Data; write: Write }) {
  const [filter, set] = useState(d.sources.some((s) => s.state === 'pending') ? 'pending' : 'all')
  const [item, open] = useState<Source>()
  const [upload, setUpload] = useState(false)
  const [kind, selectKind] = useState(published(d).types[0]?.key)
  const [message, report] = useState('')
  const [q, query] = useState('')
  const m = published(d)
  const header = csvColumns(m.types.find((t) => t.key === kind)?.fields ?? [])
  const uploadFile = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const file = new FormData(e.currentTarget).get('file') as File
    if (file.size > 220000) {
      report('文件超过 220 KB，请拆分后导入')
      return
    }
    const csv = await file.text()
    await write('/api/import', { kind, csv }, (v) => {
      report(
        '新增 ' + v.objects + ' 个对象，提交 ' + v.created + ' 份资料，跳过 ' + v.skipped + ' 条重复记录。',
      )
      setUpload(false)
      query('')
      set('pending')
    })
  }
  const visible = d.sources.filter(
    (s) =>
      (filter === 'all' || filter === s.state) &&
      (s.title + ' ' + s.ref).toLowerCase().includes(q.toLowerCase()),
  )
  const documents = usePage(visible, '资料', undefined, 10, filter + '-' + q)
  const facts = d.facts.filter((f) => f.source_id === item?.id)
  const obj = d.objects.find((o) => o.id === facts[0]?.object_id)
  const fields = m.types.find((t) => t.key === obj?.kind)?.fields
  const pending = item?.state === 'pending',
    canReview = pending && item.submitted_by !== d.actor.id
  const conflicts = facts.filter((f) =>
    d.facts.some(
      (a) =>
        a.object_id === f.object_id &&
        a.property === f.property &&
        a.val !== f.val &&
        !a.superseded_by &&
        d.sources.find((s) => s.id === a.source_id)?.state === 'published',
    ),
  )
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const decision = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value
    void write(
      '/api/review',
      { id: item?.id, decision, reason: form.get('reason'), replace: !!form.get('replace') },
      () => open(undefined),
    )
  }
  return (
    <>
      <div className="actions">
        <div className="tabs">
          {[
            ['all', '全部'],
            ['pending', '待审核'],
            ['published', '已发布'],
            ['revoked', '已撤销'],
            ['rejected', '已驳回'],
          ].map(([k, v]) => (
            <button key={k} aria-pressed={filter === k} onClick={() => set(k)}>
              {v}
            </button>
          ))}
        </div>
        <div className="inline">
          <div className="search">
            <Search size={15} />
            <input
              type="search"
              placeholder="搜索资料或编号"
              value={q}
              onChange={(e) => query(e.target.value)}
            />
          </div>
          {d.actor.role === 'owner' && (
            <button
              disabled={!kind}
              onClick={() => {
                report('')
                setUpload(true)
              }}
            >
              导入 CSV
            </button>
          )}
        </div>
      </div>
      {message && !upload && (
        <p className="hint" role="status">
          {message}
        </p>
      )}
      {upload && (
        <Modal title="导入 CSV" close={() => setUpload(false)}>
          <form onSubmit={uploadFile}>
            <label>
              已发布对象类型
              <select value={kind} onChange={(e) => selectKind(e.target.value)}>
                {m.types.map((t) => (
                  <option value={t.key} key={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <a
              href={'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + header.join(',') + '\r\n')}
              download={kind + '.csv'}
            >
              下载当前类型的 CSV 模板
            </a>
            <p>
              每行一份资料。namespace、code、title 用于匹配或新建对象，ref
              为唯一来源编号。source、locator、excerpt 分别填标题、位置和摘录。audience 填 business 或
              finance。validUntil 可留空。
            </p>
            <p>
              至少填写一个 prop. 字段，金额用整数分。单次最多 200 行，UTF-8
              编码。导入后需人工复核，错误批次整体回滚。
            </p>
            <label>
              选择文件
              <input name="file" type="file" accept=".csv,text/csv" required />
            </label>
            {message && <p className="warning">{message}</p>}
            <footer>
              <button className="primary">提交导入</button>
            </footer>
          </form>
        </Modal>
      )}
      {documents.controls}
      <div className="panel scroll">
        <table>
          <thead>
            <tr>
              <th>资料及来源编号</th>
              <th>状态</th>
              <th>范围</th>
              <th>提交人</th>
              <th>更新时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {documents.rows.map((s) => (
              <tr onClick={() => open(s)} key={s.id}>
                <td>
                  <strong>{s.title}</strong>
                  <code>{s.ref}</code>
                </td>
                <td>
                  <Status value={s.expired ? 'expired' : s.state} />
                </td>
                <td>{s.audience === 'finance' ? '财务' : '业务'}</td>
                <td>{s.submitted_by}</td>
                <td>{stamp(s.changed_at)}</td>
                <td>
                  <button className="text" onClick={() => open(s)}>
                    {s.state === 'pending' ? '审核' : '详情'}
                    <ChevronRight size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visible.length && <Empty>暂无符合条件的资料</Empty>}
      </div>
      {item && (
        <Modal title={item.title} close={() => open(undefined)}>
          <div className="actions">
            <code>{item.ref}</code>
            <Status value={item.expired ? 'expired' : item.state} />
          </div>
          <p className="hint">
            {item.submitted_by} 提交 · {item.audience === 'finance' ? '财务可见' : '业务可见'} ·{' '}
            {item.valid_until ? '有效至 ' + stamp(item.valid_until) : '无截止日期'}
          </p>
          {obj && (
            <>
              <h3>
                {obj.title} · {obj.code}
              </h3>
              <dl>
                {facts.map((f) => {
                  const field = fields?.find((k) => k.key === f.property)
                  return (
                    <div key={f.id}>
                      <dt>{field?.label}</dt>
                      <dd>
                        {show(f.val, field?.type)}
                        {f.superseded_by ? '（已替代）' : ''}
                      </dd>
                    </div>
                  )
                })}
              </dl>
              <Evidence
                title={item.title}
                excerpt={facts[0].excerpt}
                locator={facts[0].locator}
                rev={item.content_rev}
              />
            </>
          )}
          {item.reason && (
            <p className="hint">
              {item.reviewer} · <span translate="no">{item.reason}</span>
            </p>
          )}
          {pending && !canReview && <p className="warning">提交人不能自审，请切换至资料审核员。</p>}
          {(canReview || item.state === 'published') && (
            <form onSubmit={submit}>
              {canReview &&
                conflicts.map((f) => {
                  const old = d.facts.find(
                    (a) =>
                      a.object_id === f.object_id &&
                      a.property === f.property &&
                      !a.superseded_by &&
                      d.sources.find((s) => s.id === a.source_id)?.state === 'published',
                  )
                  const field = fields?.find((k) => k.key === f.property)
                  return (
                    <p className="warning" key={f.id}>
                      {field?.label} · 已发布 {old && show(old.val, field?.type)} → 本次提交{' '}
                      {show(f.val, field?.type)}
                    </p>
                  )
                })}
              {canReview && !!conflicts.length && (
                <label className="check">
                  <input type="checkbox" name="replace" />
                  核对后明确替代冲突字段 {conflicts.map((f) => f.property).join('、')}
                </label>
              )}
              {!pending && (
                <p className="warning">
                  撤销后，引用这份资料的凭据将失效，历史案件会保留办理状态并隐藏相关核算结果。
                </p>
              )}
              <Input title={pending ? '审核意见' : '撤销原因'} name="reason" />
              <footer>
                {pending ? (
                  <>
                    <button value="reject">驳回</button>
                    <button className="primary" value="publish" disabled={item.expired}>
                      审核发布
                    </button>
                  </>
                ) : (
                  <button value="revoke" className="danger">
                    撤销资料
                  </button>
                )}
              </footer>
            </form>
          )}
        </Modal>
      )}
    </>
  )
}
export function History({ d }: { d: Data }) {
  const events = usePage(
    d.history,
    '变更记录',
    (r) => [r.actor, r.operation, r.subject, stamp(r.at)].join(' '),
    12,
  )
  return (
    <div className="panel scroll">
      {events.controls}
      <table>
        <thead>
          <tr>
            <th>时间</th>
            <th>操作者</th>
            <th>事件</th>
            <th>对象</th>
            <th>详情</th>
          </tr>
        </thead>
        <tbody>
          {events.rows.map((r) => (
            <tr key={r.seq}>
              <td>{stamp(r.at)}</td>
              <td>{r.actor}</td>
              <td>{r.operation}</td>
              <td>{r.subject}</td>
              <td>
                {Object.keys(r.info).length ? (
                  <details>
                    <summary>查看记录</summary>
                    <pre>{JSON.stringify(r.info, null, 2)}</pre>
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
  )
}

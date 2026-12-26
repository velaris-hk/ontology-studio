import { useState, type FormEvent } from 'react'
import { published, stamp, type Data, type Obj, type Write } from './data.ts'
import { Modal, Empty, Status } from './ui.tsx'
import { Plus, Undo2, PackageOpen } from 'lucide-react'
import type { Model, Field } from '../src/shared.ts'

export function Input({
  title,
  name,
  required = true,
  placeholder,
  pattern,
  type = 'text',
  initial,
}: {
  title: string
  name: string
  required?: boolean
  placeholder?: string
  pattern?: string
  type?: string
  initial?: string
}) {
  return (
    <label>
      {title}
      <input
        type={type}
        name={name}
        defaultValue={initial}
        required={required}
        placeholder={placeholder}
        pattern={pattern}
        maxLength={120}
      />
    </label>
  )
}
function value(e: FormEvent<HTMLFormElement>) {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
}
type Controls = { d: Data; write: Write }
type Props = Controls & {
  name: string
  o?: Obj
  close: () => void
  navigate: (id: string) => void
  changeSpace: (id: string) => void
}
export function Forms({ d, name, o, write, close, navigate, changeSpace }: Props) {
  const m = published(d)
  const options = m.links.filter((l) => l.from === o?.kind)
  const [relation, choose] = useState(options[0]?.key)
  const targets = d.objects.filter(
    (t) => t.kind === options.find((k) => k.key === relation)?.to && t.id !== o?.id,
  )
  const fields = m.types.find((k) => k.key === o?.kind)?.fields || []
  const [problem, setProblem] = useState('')
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const data = value(e)
    const done = (v: Record<string, string>) => {
      close()
      if (name === 'workspace') changeSpace(v.id)
      if (name === 'object') navigate(v.id)
    }
    if (name === 'source') {
      const values: Record<string, string | number | boolean> = {}
      for (const f of fields) {
        const v = data['prop.' + f.key]?.trim()
        if (v) values[f.key] = f.type === 'string' ? v : f.type === 'boolean' ? v === 'true' : Number(v)
      }
      if (!Object.keys(values).length) {
        setProblem('请填写至少一个字段')
        return
      }
      void write(
        '/api/sources',
        {
          objectId: o?.id,
          ref: data.ref,
          title: data.title,
          locator: data.locator,
          excerpt: data.excerpt,
          audience: data.audience,
          validUntil: data.until ? new Date(data.until).toISOString() : undefined,
          values,
        },
        done,
      )
    } else if (name === 'link') void write('/api/links', { ...data, fromId: o?.id }, done)
    else void write('/api/' + name + 's', data, done)
  }
  const titles: Record<string, string> = {
    source: '提交资料',
    workspace: '新建工作区',
    object: '新建对象',
    link: '新增关系',
  }
  const locked = (name === 'object' && !m.types.length) || (name === 'link' && !targets.length)
  return (
    <Modal title={titles[name]} close={close}>
      <form onSubmit={onSubmit}>
        {name === 'workspace' && (
          <>
            <Input title="工作区名称" name="title" placeholder="如 用户研究" />
            <Input
              title="标识（2–51 位小写英文、数字、横线或下划线）"
              name="id"
              pattern="[a-z0-9][a-z0-9_\-]{1,50}"
              placeholder="research"
            />
            <p className="hint">新工作区从空白开始，可用资料建模或安装行业方案包。</p>
            {['demo', 'local_implicit'].includes(d.access.mode) && (
              <label className="check">
                <input type="checkbox" name="sandboxReview" />
                启用本机模拟审核员，仅用于演练
              </label>
            )}
          </>
        )}
        {name === 'object' &&
          (m.types.length ? (
            <>
              <label>
                对象类型
                <select name="kind">
                  {m.types.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <Input title="对象名称" name="title" />
              <Input title="命名空间" name="namespace" initial={d.space.id} />
              <Input title="业务编号" name="code" />
            </>
          ) : (
            <Empty>请先在本体模型中发布一个对象类型</Empty>
          ))}
        {name === 'link' && (
          <>
            <p>
              起点为 {o?.title} · {o?.code}
            </p>
            {options.length > 0 && (
              <label>
                关系类型
                <select name="relation" value={relation} onChange={(e) => choose(e.target.value)}>
                  {options.map((l) => (
                    <option value={l.key} key={l.key}>
                      {l.label} → {l.to}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {targets.length ? (
              <>
                <label>
                  关联对象
                  <select name="toId">
                    {targets.map((t) => (
                      <option value={t.id} key={t.id}>
                        {t.title} · {t.code} / {t.namespace}
                      </option>
                    ))}
                  </select>
                </label>
                <Input title="关联依据" name="basis" />
              </>
            ) : (
              <p className="hint">暂无可关联的终点。请确认关系类型已发布，并创建匹配的对象。</p>
            )}
          </>
        )}
        {name === 'source' && (
          <>
            <p>
              为 {o?.title} · {o?.code} 填写有依据的字段，留空项不变。请使用合成资料。
            </p>
            <div className="pair">
              {fields.map((f) =>
                f.type === 'boolean' ? (
                  <label key={f.key}>
                    {f.label}
                    <select name={'prop.' + f.key}>
                      <option value="">保持不变</option>
                      <option value="true">是</option>
                      <option value="false">否</option>
                    </select>
                  </label>
                ) : (
                  <Input
                    key={f.key}
                    title={f.label + (f.type === 'money' ? '（分）' : '')}
                    name={'prop.' + f.key}
                    required={false}
                    type={['money', 'integer'].includes(f.type) ? 'number' : 'text'}
                  />
                ),
              )}
            </div>
            <hr />
            <div className="pair">
              <Input title="资料标题" name="title" />
              <Input title="来源编号" name="ref" />
            </div>
            <Input title="原文位置" name="locator" placeholder="如 结算表 / 第 3 行" />
            <label>
              依据摘录
              <textarea required maxLength={1600} name="excerpt" />
            </label>
            <div className="pair">
              <label>
                查看范围
                <select
                  name="audience"
                  defaultValue={
                    ['Reversal', 'Period', 'Allocation'].includes(o?.kind || '') ? 'finance' : 'business'
                  }
                >
                  <option value="business">业务可见</option>
                  <option value="finance">财务可见</option>
                </select>
              </label>
              <Input title="截止时间（选填）" name="until" required={false} type="datetime-local" />
            </div>
            <p className="hint">提交后由资料审核员核对。审核通过前，业务查询不会引用这些资料。</p>
          </>
        )}
        {problem && <p role="alert">{problem}</p>}
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={locked}>
            {titles[name]}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

const kinds: Record<string, string> = {
  string: '文本',
  money: '金额（分）',
  integer: '整数',
  boolean: '布尔值',
}
export function Editor({
  d,
  write,
  trace,
  clause,
  rules,
}: Controls & { trace: (id: string, item: string) => void; clause: string; rules: () => void }) {
  const [draft, set] = useState<Model>(d.space.draft)
  const [tab, choose] = useState(clause && d.actor.role !== 'viewer' ? 'rules' : 'types')
  const [sel, select] = useState(draft.types[0]?.key)
  const [modal, showModal] = useState('')
  const [warning, warn] = useState('')
  const open = (key: string) => {
    warn('')
    showModal(key)
  }
  const [undo, history] = useState<Model[]>([])
  const model = published(d)
  const owner = d.actor.role === 'owner'
  const t = draft.types.find((t) => t.key === sel)
  const pending = JSON.stringify(draft) !== JSON.stringify(model) && draft.types.length > 0
  const dirty = JSON.stringify(draft) !== JSON.stringify(d.space.draft)
  const edit = (e: FormEvent<HTMLFormElement>) => {
    const data = value(e)
    if (modal === 'publish') {
      void write('/api/model/publish', { definition: draft, seq: d.space.edit_seq, note: data.note }, () =>
        open(''),
      )
      return
    }
    if (modal === 'rename') {
      const copy = structuredClone(draft),
        k = copy.types.find((k) => k.key === sel)!
      k.label = data.label.trim()
      k.fields.forEach((f) => (f.label = data['field.' + f.key].trim()))
      if (!k.label || k.fields.some((f) => !f.label)) {
        warn('名称不能为空')
        return
      }
      history([...undo, draft])
      set(copy)
      open('')
      return
    }
    const { key, label } = data
    const existing = modal === 'type' ? draft.types : modal === 'field' ? t?.fields : draft.links
    if (
      existing?.some((x) => x.key === key) ||
      [key, data.field].some((k) => ['constructor', 'prototype', '__proto__'].includes(k))
    ) {
      warn('标识重复或已保留，请换一个英文标识')
      return
    }
    if (!label.trim() || (modal === 'type' && !data.fieldLabel.trim())) {
      warn('名称不能为空')
      return
    }
    const field: Field = {
      key: data.field || key,
      label: data.fieldLabel || label,
      type: data.type as Field['type'],
      required: !!data.required,
    }
    const copy = structuredClone(draft)
    if (modal === 'type') {
      copy.types.push({ key, label, fields: [field] })
      select(key)
    } else if (modal === 'field') copy.types.find((r) => r.key === sel)!.fields.push(field)
    else copy.links.push({ key, label, from: data.from, to: data.to })
    history([...undo, draft])
    set(copy)
    open('')
  }
  const types = tab === 'types',
    saved = model.types.find((k) => k.key === sel)
  const names: Record<string, string> = {
    rename: '编辑显示名称',
    publish: '发布模型',
    type: '新增类型',
    field: '新增字段',
    link: '新增关系类型',
  }
  const id = '[A-Za-z][A-Za-z0-9_]{0,62}'
  return (
    <>
      <div className="actions">
        <div className="tabs">
          {[
            ['types', '对象类型'],
            ['links', '关系类型'],
            ...(d.actor.role === 'viewer' ? [] : [['rules', '业务规则']]),
            ['versions', '发布记录'],
          ].map(([k, v]) => (
            <button key={k} aria-pressed={tab === k} onClick={() => choose(k)}>
              {v}
            </button>
          ))}
        </div>
        {owner && (
          <div className="inline">
            {dirty ? <small>未保存</small> : pending ? <small>待发布</small> : null}
            {!!undo.length && (
              <button
                title="撤销上次编辑"
                onClick={() => {
                  set(undo.at(-1)!)
                  history(undo.slice(0, -1))
                }}
              >
                <Undo2 size={15} />
                撤销
              </button>
            )}
            <button
              disabled={!dirty}
              onClick={() => write('/api/model/draft', { definition: draft, seq: d.space.edit_seq })}
            >
              保存草稿
            </button>
            <button className="primary" disabled={!pending} onClick={() => open('publish')}>
              发布模型
            </button>
          </div>
        )}
      </div>
      {types ? (
        <div className="split">
          <div className="picker">
            {owner && (
              <button onClick={() => open('type')}>
                <Plus size={16} />
                新增类型
              </button>
            )}
            {draft.types.map((k) => (
              <button key={k.key} className="pick" aria-pressed={k.key === sel} onClick={() => select(k.key)}>
                <PackageOpen size={16} />
                {k.label}
                <small>{k.fields.length}</small>
              </button>
            ))}
          </div>
          <section>
            {t ? (
              <>
                <div className="actions">
                  <div>
                    <h2>{t.label}</h2>
                    <code>{t.key}</code>
                  </div>
                  {owner && (
                    <div className="inline">
                      <button onClick={() => open('rename')}>编辑名称</button>
                      <button onClick={() => open('field')}>
                        <Plus size={16} />
                        新增字段
                      </button>
                    </div>
                  )}
                </div>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>字段名称</th>
                        <th>标识</th>
                        <th>数据类型</th>
                        <th>约束</th>
                        <th>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.fields.map((f) => (
                        <tr key={f.key}>
                          <td>{f.label}</td>
                          <td>
                            <code>{f.key}</code>
                          </td>
                          <td>{kinds[f.type]}</td>
                          <td>{f.required ? '必填' : '可选'}</td>
                          <td>
                            {saved?.fields.some((s) => s.key === f.key) ? <Status value="published" /> : '草稿'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="hint">已发布类型允许追加可选字段。必填项缺失时，请先补齐依据再使用对应事实。</p>
              </>
            ) : (
              <Empty>从左侧新增第一个对象类型，再发布模型。</Empty>
            )}
          </section>
        </div>
      ) : tab === 'links' ? (
        <div className="panel">
          <div className="actions">
            <h2>关系类型 · {draft.links.length}</h2>
            {owner && (
              <button disabled={!draft.types.length} onClick={() => open('link')}>
                <Plus size={15} />
                新增关系类型
              </button>
            )}
          </div>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>关系</th>
                  <th>标识</th>
                  <th>起点</th>
                  <th>终点</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {draft.links.map((l) => (
                  <tr key={l.key}>
                    <td>{l.label}</td>
                    <td>
                      <code>{l.key}</code>
                    </td>
                    {[l.from, l.to].map((k, i) => (
                      <td key={i}>{draft.types.find((t) => t.key === k)?.label}</td>
                    ))}
                    <td>{model.links.some((x) => x.key === l.key) ? <Status value="published" /> : '草稿'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'rules' ? (
        <div className="panel">
          <div className="actions">
            <h2>业务规则 · {model.rules?.length ?? 0}</h2>
            <small>原文条款供查阅。执行表达式需在规则中心单独模拟、审核与发布。</small>
            <button onClick={rules}>打开规则中心</button>
          </div>
          {model.rules?.map((r) => (
            <details key={r.key} open={clause === r.key || undefined}>
              <summary>
                {r.label}　·　{model.types.find((t) => t.key === r.target)?.label ?? '全局'}
              </summary>
              <p>{r.statement}</p>
              <div className="inline">
                <small>
                  建模批次 {r.batch.slice(0, 8)}　·　候选 {r.candidate.slice(0, 8)}
                </small>
                <button onClick={() => trace(r.batch, r.candidate)}>查看原始依据</button>
              </div>
            </details>
          ))}
          {!model.rules?.length && <Empty>自动建模的业务规则经审核发布后，会保存在这里。</Empty>}
        </div>
      ) : (
        <div className="panel">
          {d.releases.map((r) => (
            <details key={r.rev}>
              <summary>
                v{r.rev}　{r.note}　·　{r.actor}　{stamp(r.created_at)}
              </summary>
              <pre>{JSON.stringify(r.definition, null, 2)}</pre>
            </details>
          ))}
          {!d.releases.length && <Empty>暂未发布模型</Empty>}
        </div>
      )}
      {modal && (
        <Modal title={names[modal]} close={() => open('')}>
          <form onSubmit={edit}>
            {modal === 'rename' && t ? (
              <>
                <Input title="类型名称" name="label" initial={t.label} />
                {t.fields.map((f) => (
                  <Input key={f.key} title={'字段 · ' + f.key} name={'field.' + f.key} initial={f.label} />
                ))}
              </>
            ) : modal === 'publish' ? (
              <>
                <p>
                  将发布 v{d.space.model_rev + 1}，包含 {draft.types.length} 个类型、{draft.links.length}{' '}
                  种关系。历史办理记录保留原版本，未完成的绑定需重新验证。
                </p>
                <Input name="note" title="发布说明" />
              </>
            ) : (
              <>
                <div className="pair">
                  <Input name="label" title="名称" />
                  <Input name="key" title="英文标识" pattern={id} />
                </div>
                {modal === 'type' && (
                  <div className="pair">
                    <Input name="fieldLabel" title="首个字段名称" />
                    <Input name="field" title="字段英文标识" pattern={id} />
                  </div>
                )}
                {modal === 'link' ? (
                  ['from', 'to'].map((name, i) => (
                    <label key={name}>
                      {i ? '终点' : '起点'}
                      <select name={name}>
                        {draft.types.map((k) => (
                          <option key={k.key} value={k.key}>
                            {k.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))
                ) : (
                  <>
                    <label>
                      字段类型
                      <select name="type">
                        {Object.entries(kinds).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="check">
                      <input type="checkbox" name="required" disabled={modal === 'field' && !!saved} />
                      必填字段
                    </label>
                  </>
                )}
              </>
            )}
            {warning && (
              <p className="warning" role="alert">
                {warning}
              </p>
            )}
            <footer>
              <button className="primary">
                {modal === 'publish' ? '确认发布' : modal === 'rename' ? '更新草稿' : '添加到草稿'}
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  )
}

import {
  ArrowRight,
  ClipboardCheck,
  FileCheck2,
  GitBranch,
  Plus,
  RotateCcw,
  Send,
  X,
  Check,
  PackageCheck,
  ReceiptText,
  Calculator,
} from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { capabilities, targetNames, type Plan, type Condition } from '../examples/recovery.ts'
import { roles, money, published, type Data, type Run, type Write, stamp } from './data.ts'
import type { Facts } from '../src/shared.ts'
import type { Spec } from '../src/rulebook.ts'
import { templates } from '../examples/proofs.ts'
import { FileComparison, VoucherIntake } from './vouchers.tsx'
import { VerificationSettings } from './verification.tsx'
import { categories, defaultDocs, initialPolicy } from '../examples/verification.ts'
import './recovery.css'

const names: Record<string, string> = { O04: '退货物流', O09: '退款到账', R12: '成本分摊' }
const icons = [PackageCheck, ReceiptText, Calculator]
const atoms: Record<string, string> = {
  O04: 'ReturnParcel.matched',
  O09: 'Receipt.paidBack',
  R12: 'Allocation.unallocated',
}
export function ScenarioPlans({
  program,
  apply,
  select,
  current,
  d,
  canAdd,
}: {
  program: Spec[]
  apply: (v: Spec[]) => void
  select: (k: string) => void
  current?: string
  d: Data
  canAdd: boolean
}) {
  const c = d.integration!
  const add = (node: string) => {
    let n = 1
    while (program.some((t) => t.step === 'Custom' + n)) n++
    const step = 'Custom' + n,
      field = atoms[node],
      receipt = node === 'O09',
      cap = capabilities[node]
    const samples = [cap.example, cap.negative].map((ex, i) => ({
      label: i ? '尚有差异' : '依据齐备',
      values: { [field]: ex[field], ...(receipt ? { 'Receipt.approved': 18000 } : {}) },
      expected: !i,
    }))
    const expression = field + (receipt ? ' == Receipt.approved' : node === 'R12' ? ' <= 1200' : ' == true')
    const rule: Spec = {
      label: names[node] + '差异补证',
      step,
      expression,
      samples,
      binding: {
        flow: c.version,
        role: c.steps.find((t) => t.code === node)!.role,
        node,
        entries: ['native', 'agent'],
        map: { [field]: field, ...(receipt ? { 'Receipt.approved': 'Approval.proposed' } : {}) },
        pass: 'resume',
        fail: 'need',
        recovery: cap.preset,
      },
    }
    apply([...program, rule])
    select(step)
  }
  return (
    <div className="rp-scenes">
      {Object.keys(names).map((node, i) => {
        const rule = program.find((t) => t.binding?.node === node && t.binding.pass === 'resume')
        const Icon = icons[i]
        return (
          <button
            key={node}
            aria-pressed={current === rule?.step && !!rule}
            disabled={!canAdd && !rule}
            onClick={() => (rule ? select(rule.step) : add(node))}
          >
            <Icon size={19} />
            <span>
              <b>{names[node]}</b>
              <small>
                {node} ·{' '}
                {rule?.binding?.recovery
                  ? roles[rule.binding.recovery.reviewer] + '复核'
                  : rule
                    ? '原版补证'
                    : '添加模板'}
              </small>
            </span>
            {rule ? <Check size={15} /> : <Plus size={15} />}
          </button>
        )
      })}
    </div>
  )
}
function labelOf(d: Data, ref: string) {
  const [kind, key] = ref.split('.')
  return (
    published(d)
      .types.find((t) => t.key === kind)
      ?.fields.find((t) => t.key === key)?.label ?? key
  )
}
function display(v: Facts[string], type: string) {
  if (v === undefined) return '—'
  return typeof v === 'boolean' ? (v ? '是' : '否') : type === 'money' ? money(Number(v)) : String(v)
}
const toggle = (all: string[], item: string) =>
  all.includes(item) ? all.filter((t) => t !== item) : [...all, item]
const initial = (node: string, field: string): Condition => ({
  field,
  op: 'eq',
  value: capabilities[node].example[field],
})
function Atom({
  node,
  field,
  value,
  change,
  title,
  disabled = false,
  units = false,
}: {
  node: string
  field: string
  value?: Facts[string]
  change: (v: Facts[string]) => void
  title: string
  disabled?: boolean
  units?: boolean
}) {
  const type = capabilities[node].fields[field]
  const choices =
    type === 'boolean' || field === 'Allocation.estimate'
      ? ['是', '否']
      : field === 'Receipt.status'
        ? ['已到账', '处理中', '失败']
        : null
  const fmt = type === 'boolean' ? (value === undefined ? '' : value ? '是' : '否') : (value ?? '')
  if (choices)
    return (
      <select
        aria-label={title}
        required
        value={String(fmt)}
        disabled={disabled}
        onChange={(e) => change(type === 'boolean' ? e.target.value === '是' : e.target.value)}
      >
        <option value="" disabled>
          请选择
        </option>
        {choices.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
    )
  if (type === 'money' && units)
    return (
      <input
        aria-label={title}
        inputMode="decimal"
        required
        pattern="[0-9]{1,10}([.][0-9]{1,2})?"
        value={String(value ?? '')}
        onChange={(e) => change(e.target.value)}
        placeholder="0.00"
      />
    )
  return (
    <input
      disabled={disabled}
      type={type === 'money' ? 'number' : 'text'}
      aria-label={title}
      min={0}
      maxLength={96}
      required
      value={String(fmt)}
      onChange={(e) =>
        change(type === 'money' && e.target.value !== '' ? Number(e.target.value) : e.target.value)
      }
    />
  )
}
export function PlanEditor({
  d,
  node,
  plan: p,
  edit,
  change,
}: {
  d: Data
  node: string
  plan: Plan
  edit: boolean
  change: (v: Plan) => void
}) {
  const savedTemplate = useRef<{ node: string; plan: Plan } | null>(null)
  const cap = capabilities[node]
  const label = (key: string) => labelOf(d, key)
  const patch = (v: Partial<Plan>) => change({ ...p, ...v })
  const replace = (i: number, c: Condition) =>
    patch({ conditions: p.conditions.map((t, j) => (j === i ? c : t)) })
  return (
    <div className="rp" key={node}>
      <div className="rp-head">
        <ClipboardCheck size={18} />
        <strong>补证与续办</strong>
        <small>材料复核后自动重验</small>
      </div>
      {cap && (
        <div className="vc-switch">
          <label>
            <input
              type="checkbox"
              aria-label="要求原件验真"
              checked={!!p.verification}
              disabled={!edit}
              onChange={(e) => {
                if (
                  e.target.checked &&
                  savedTemplate.current?.node === node &&
                  savedTemplate.current.plan.documents === p.documents &&
                  savedTemplate.current.plan.fields === p.fields
                ) {
                  patch({ verification: 'required', policy: savedTemplate.current.plan.policy })
                  savedTemplate.current = null
                } else if (e.target.checked)
                  patch({
                    verification: 'required',
                    documents: defaultDocs(node),
                    fields: Object.keys(cap.fields),
                    policy: templates[node]
                      ? undefined
                      : initialPolicy(node, { documents: defaultDocs(node), fields: Object.keys(cap.fields) }),
                  })
                else {
                  savedTemplate.current = p.policy ? { node, plan: p } : null
                  const next = { ...p }
                  delete next.verification
                  delete next.policy
                  change(next)
                }
              }}
            />
            要求原件验真
          </label>
          <small>
            {p.verification
              ? '按节点模板提取字段并核对签发台账，通过后送审。'
              : '开启后使用该节点的标准凭证和全部更正字段，保留审核岗位与续办条件。'}
          </small>
        </div>
      )}
      {p.verification && <VerificationSettings d={d} node={node} plan={p} edit={edit} change={change} />}
      <div className="rp-pair">
        <label>
          审核岗位
          <select
            aria-label="审核岗位"
            disabled={!edit}
            value={p.reviewer}
            onChange={(e) => patch({ reviewer: e.target.value })}
          >
            {cap.reviewers.map((k) => (
              <option key={k} value={k}>
                {roles[k]}岗{d.integration?.roster.some((t) => t.role === k && t.board) ? '' : ' · 岗位未授权'}
              </option>
            ))}
          </select>
        </label>
        <label>
          必交凭证名称<small>{p.verification ? '由验真模板指定' : '用顿号分隔，最多 5 项'}</small>
          <input
            aria-label="必交凭证名称"
            disabled={!edit || !!p.verification}
            value={p.documents.join('、')}
            onChange={(e) => patch({ documents: e.target.value.split(/[、,，]/) })}
          />
        </label>
      </div>
      <b>补证字段</b>
      <div className="rp-toggle">
        {Object.keys(cap.fields).map((k) => (
          <button
            key={k}
            disabled={!edit || !!p.verification || (p.fields.length === 1 && p.fields[0] === k)}
            aria-pressed={p.fields.includes(k)}
            onClick={() => {
              const fields = toggle(p.fields, k)
              const conditions = p.conditions.filter((c) => fields.includes(c.field))
              patch({ fields, conditions: conditions.length ? conditions : [initial(node, fields[0])] })
            }}
          >
            {p.fields.includes(k) ? <Check size={14} /> : <Plus size={14} />}
            {label(k)}
          </button>
        ))}
      </div>
      <div className="rp-head">
        <GitBranch size={15} />
        <b>续办条件</b>
        <small>需同时满足规则与全部条件</small>
        {edit && p.conditions.length < 8 && (
          <button onClick={() => patch({ conditions: [...p.conditions, initial(node, p.fields[0])] })}>
            <Plus size={13} />
            添加条件
          </button>
        )}
      </div>
      {p.conditions.map((c, i) => (
        <div className="rp-filter" key={i}>
          <select
            aria-label={'条件字段 ' + (i + 1)}
            disabled={!edit}
            value={c.field}
            onChange={(e) => replace(i, initial(node, e.target.value))}
          >
            {p.fields.map((k) => (
              <option key={k} value={k}>
                {label(k)}
                {cap.fields[k] === 'money' ? '（分）' : ''}
              </option>
            ))}
          </select>
          <select
            aria-label={'比较方式 ' + (i + 1)}
            disabled={!edit}
            value={c.op}
            onChange={(e) => replace(i, { ...c, op: e.target.value as Condition['op'] })}
          >
            <option value="eq">等于</option>
            {cap.fields[c.field] === 'money' && (
              <>
                <option value="gte">不低于</option>
                <option value="lte">不超过</option>
              </>
            )}
          </select>
          <Atom
            node={node}
            field={c.field}
            value={c.value}
            title={'条件值 ' + (i + 1)}
            disabled={!edit}
            change={(value) => replace(i, { ...c, value })}
          />
          {edit && p.conditions.length > 1 && (
            <button
              aria-label={'移除条件 ' + (i + 1)}
              onClick={() => patch({ conditions: p.conditions.filter((_, j) => i !== j) })}
            >
              <X size={14} />
            </button>
          )}
        </div>
      ))}
      <div className="rp-head">
        <RotateCcw size={15} />
        <b>重算范围</b>
        <small>签收前重新计算并核对，不重复提交业务动作</small>
      </div>
      <div className="rp-toggle">
        {cap.targets.map((k) => (
          <button
            key={k}
            aria-pressed={p.targets.includes(k)}
            disabled={!edit || (p.targets.length === 1 && p.targets[0] === k)}
            onClick={() => patch({ targets: cap.targets.filter((t) => toggle(p.targets, k).includes(t)) })}
          >
            {p.targets.includes(k) ? <Check size={14} /> : <Plus size={14} />}
            {k} {targetNames[k]}
          </button>
        ))}
      </div>
      <div className="rt-route">
        <span>{node} 补证</span>
        <ArrowRight size={13} />
        <span>{roles[p.reviewer]}复核</span>
        <ArrowRight size={13} />
        <span>原案续办</span>
        <ArrowRight size={13} />
        <span>{p.targets.join(' · ')} 重算</span>
      </div>
    </div>
  )
}

export function RecoveryPanel({ d, r, busy, write }: { d: Data; r: Run; busy: boolean; write: Write }) {
  const { node, plan: p, label, original } = r.recovery!
  const cap = capabilities[node]
  const [requestKey] = useState(() => crypto.randomUUID())
  const [values, set] = useState<Facts>({})
  const [docs, files] = useState<string[]>(p.documents.map(() => ''))
  const [note, explain] = useState('')
  const open = r.resumable && r.state === 'need'
  const hold = r.proofIssues?.find((t) => t.action === 'hold' && !t.resolved_at)
  const ticket = r.supplements.find((t) => t.state === 'pending')
  const ctx = { id: r.id, caseId: r.case_id, rev: r.external_rev, attempt: r.attempt }
  const prefill = () => {
    set(
      Object.fromEntries(
        p.fields.map((k) => [
          k,
          cap.fields[k] === 'money' ? (Number(cap.example[k]) / 100).toFixed(2) : cap.example[k],
        ]),
      ),
    )
    files(
      p.documents.map(
        (_, i) => 'LAB-' + r.case_id.slice(0, 8) + '-' + (r.supplements.length + 1) + '-' + (i + 1),
      ),
    )
    explain('合成演练，已补交' + p.documents.join('、') + '并核对差异。')
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const changed: Facts = {}
    for (const k of p.fields) {
      if (cap.fields[k] !== 'money') changed[k] = values[k]
      else {
        const [a, b = ''] = String(values[k]).split('.')
        changed[k] = Number(a) * 100 + Number(b.padEnd(2, '0'))
      }
    }
    void write('/api/supplements/submit', {
      ...ctx,
      requestKey,
      node,
      materials: { values: changed, documents: docs },
      evidence: note,
    })
  }
  const vote = (accept: boolean) =>
    void write('/api/supplements/review', { ...ctx, proposal: ticket?.id, accept, note })
  const combined = new Set(r.supplements.map((t) => t.node)).size > 1
  return (
    <section className="rc rp-case">
      <div className="rc-title">
        <FileCheck2 size={17} />
        <h3>{combined && r.state === 'accepted' ? '多节点补证与重算' : node + ' · ' + label}</h3>
        <small>
          {combined && r.state === 'accepted' ? '原案合并核算' : roles[p.reviewer] + '复核'} ·{' '}
          {r.state === 'accepted' ? '已续办并签收' : open ? (ticket ? '待复核' : '待补证') : '续办记录'}
        </small>
      </div>
      <div className="rc-amounts">
        {node} 原始记录　
        {p.fields.map((k) => (
          <span key={k}>
            {labelOf(d, k)} <b>{display(original[k.split('.')[1]], cap.fields[k])}</b>
          </span>
        ))}
      </div>
      {node === 'O09' && (
        <p>
          支付单 {original.payment}　退款号 {original.refund}　核准 {money(Number(original.approved))}
        </p>
      )}
      <p>
        续办要求　
        {p.conditions
          .map(
            (c) =>
              labelOf(d, c.field) +
              { eq: '等于', lte: '不超过', gte: '不低于' }[c.op] +
              display(c.value, cap.fields[c.field]),
          )
          .join('，')}
        ，并通过节点规则。
      </p>
      <p>
        本节点重算范围　{p.targets.map((k) => k + ' ' + targetNames[k]).join('、')}
        {node === 'R12' ? '，沿用已核验的商品毛利。' : ''}
      </p>
      {r.supplements.map((t, i) => (
        <details key={t.id} className="rc-list" open={t.state === 'pending' || undefined}>
          <summary>
            第 {i + 1} 份 · {t.node} · {t.voucher}
            <strong>{{ rejected: '已驳回', approved: '复核通过', pending: '待复核' }[t.state]}</strong>
          </summary>
          {t.proof && <FileComparison proof={t.proof} space={d.space.id} />}
          {t.materials && !t.proof && (
            <>
              <p>
                {roles[t.plan!.reviewer]}复核　重算 {t.plan!.targets.join('、')}
              </p>
              <p>{t.plan!.documents.map((k, j) => k + ' ' + t.materials!.documents[j]).join('　')}</p>
              <p>
                {Object.entries(t.materials.values)
                  .map(([k, v]) => labelOf(d, k) + ' ' + display(v, capabilities[t.node].fields[k]))
                  .join('　')}
              </p>
            </>
          )}
          <p>
            {t.author} · {stamp(t.created_at)}　{t.evidence}
          </p>
          {t.reviewer && (
            <p>
              {t.reviewer}　{t.review_note}
            </p>
          )}
        </details>
      ))}
      {r.proofIssues?.map((issue) => (
        <details className="vs-issue" key={issue.id} open={!issue.resolved_at}>
          <summary>
            {issue.node} · {categories[issue.category]} ·{' '}
            {issue.resolved_at ? '已处理' : issue.action === 'hold' ? '暂停待复核' : '已登记'}
          </summary>
          <p>
            {issue.message}　{stamp(issue.created_at)}　摘要 {issue.digest.slice(0, 12)}
          </p>
          {issue.decision && (
            <p>
              {issue.resolver}　{issue.decision}
            </p>
          )}
        </details>
      ))}
      {open &&
        hold &&
        (d.actor.post === hold.review_post && d.access.current.actions.includes('approve') ? (
          <div>
            <label className="rc-note">
              异常处理意见
              <input
                aria-label="异常处理意见"
                value={note}
                maxLength={300}
                onChange={(e) => explain(e.target.value)}
              />
            </label>
            <button
              disabled={busy || note.trim().length < 5}
              onClick={() =>
                void write('/api/vouchers/resolve', { ...ctx, issue: hold.id, note }, () => explain(''))
              }
            >
              退回重新补交
            </button>
          </div>
        ) : (
          <p>本案已暂停，请由{roles[hold.review_post]}复核员确认异常后退回重传。</p>
        ))}
      {open &&
        !hold &&
        (!ticket && d.actor.role === 'owner' && d.access.current.actions.includes('upload') ? (
          p.verification ? (
            <VoucherIntake d={d} r={r} busy={busy} write={write} />
          ) : (
            <form onSubmit={submit}>
              <div className="rc-title">
                <strong>提交补证材料</strong>
                <button type="button" onClick={prefill}>
                  填入合成样例
                </button>
              </div>
              <div className="rc-grid">
                {p.documents.map((doc, i) => (
                  <label key={i}>
                    {doc}
                    <input
                      aria-label={doc}
                      value={docs[i]}
                      pattern="[A-Za-z0-9._\-]+"
                      maxLength={96}
                      required
                      placeholder="填写凭证编号"
                      onChange={(e) => files(docs.map((t, j) => (i === j ? e.target.value : t)))}
                    />
                  </label>
                ))}
                {p.fields.map((k) => (
                  <label key={k}>
                    {labelOf(d, k)}
                    {cap.fields[k] === 'money' ? '（元）' : ''}
                    <Atom
                      node={node}
                      field={k}
                      units
                      value={values[k]}
                      change={(v) => set({ ...values, [k]: v })}
                      title={'补证 ' + k}
                    />
                  </label>
                ))}
                <label>
                  补证依据
                  <input
                    minLength={5}
                    maxLength={300}
                    required
                    value={note}
                    onChange={(e) => explain(e.target.value)}
                  />
                </label>
              </div>
              <div className="rc-title">
                <small>只更正本案，保留原凭据与人工裁定。</small>
                <button className="primary" disabled={busy}>
                  <Send size={14} />
                  提交补证
                </button>
              </div>
            </form>
          )
        ) : ticket && d.actor.post === p.reviewer && d.access.current.actions.includes('approve') ? (
          <>
            <label className="rc-note">
              补证审核意见
              <input minLength={5} maxLength={300} value={note} onChange={(e) => explain(e.target.value)} />
            </label>
            <div className="rc-title">
              <small>{ticket.proof ? '核对原件后提交意见，系统将再次验真' : '差异未消除将继续等待补证'}</small>
              <button disabled={busy || note.trim().length < 5} onClick={() => vote(false)}>
                驳回补证
              </button>
              <button className="primary" disabled={busy || note.trim().length < 5} onClick={() => vote(true)}>
                复核并自动续办
              </button>
            </div>
          </>
        ) : (
          <p>{ticket ? '请切换至' + roles[p.reviewer] + '复核员，核对本案材料。' : '请由原办理人提交材料。'}</p>
        ))}
      {r.state === 'waiting' && <p>补证已通过，原案等待 {r.pending?.code} 人工核验。请切回建模管理员办理。</p>}
      {r.recalculations.map((t) => (
        <div key={t.step} className="rt-route">
          <span>
            {t.step} · {targetNames[t.step]}
          </span>
          {typeof t.previous === 'number' && (
            <>
              <span>原试算 {money(t.previous)}</span>
              <ArrowRight size={14} />
            </>
          )}
          <span>{typeof t.result === 'number' ? money(t.result) : '核对通过'}</span>
          {combined && (
            <span>
              来源{' '}
              {r.supplements
                .filter((p) => t.triggers.includes(p.id))
                .map((p) => p.node)
                .join(' · ')}
            </span>
          )}
          <span>已重算</span>
        </div>
      ))}
    </section>
  )
}

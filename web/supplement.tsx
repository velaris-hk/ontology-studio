import { useState, type FormEvent } from 'react'
import { FileCheck2, Send, ArrowRight, RotateCcw } from 'lucide-react'
import { money, stamp, type Data, type Run, type Write } from './data.ts'

const labels = { pending: '待复核', approved: '复核通过', rejected: '已驳回' }
export function ReceiptPanel({ d, r, busy, write }: { d: Data; r: Run; busy: boolean; write: Write }) {
  const [requestKey] = useState(() => crypto.randomUUID())
  const [amount, price] = useState(''),
    [voucher, setId] = useState(''),
    [details, explain] = useState(''),
    [note, review] = useState('')
  const ticket = r.supplements.find((t) => t.state === 'pending')
  const prior = r.original
  const last = r.supplements.filter((t) => t.state === 'approved').at(-1)
  if (r.invalid || !prior || (!r.resumable && !r.supplements.length)) return null
  const open = r.state === 'need' && r.resumable
  const ctx = { id: r.id, caseId: r.case_id, rev: r.external_rev, attempt: r.attempt }
  const decide = async (accept: boolean) => {
    if (!ticket) return
    const ok = await write('/api/supplements/review', { ...ctx, proposal: ticket.id, note, accept })
    if (ok) review('')
  }
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const [whole, fraction = ''] = amount.split('.')
    await write('/api/supplements/submit', {
      ...ctx,
      requestKey,
      payment: prior.payment,
      refund: prior.refund,
      voucher,
      paidBack: Number(whole) * 100 + Number(fraction.padEnd(2, '0')),
      status: form.get('status'),
      evidence: details,
    })
  }
  const sample = () => {
    price((prior.approved / 100).toFixed(2))
    setId('LAB-' + r.case_id.slice(0, 8) + '-' + (r.supplements.length + 1))
    explain('本机合成渠道对账单已更正实退金额，原退款号保持不变。')
  }
  return (
    <div className="rc">
      <div className="rc-title">
        <FileCheck2 size={18} />
        <h3>退款差异补证</h3>
        <small>
          {open
            ? ticket
              ? '等待独立复核'
              : '仅更新本案回执'
            : r.state === 'accepted'
              ? '已续办并签收'
              : '本案续办记录'}
        </small>
      </div>
      <div className="rc-amounts">
        <span>
          核准 <b>{money(prior.approved)}</b>
        </span>
        <span>
          原实退 <b>{money(prior.paidBack)}</b>
        </span>
        {(ticket || last) && (
          <>
            <ArrowRight size={14} />
            <span>
              {ticket ? '待核实' : '复核后'} <b>{money((ticket ?? last)!.paid_back)}</b>
            </span>
          </>
        )}
      </div>
      <p>
        支付单 {prior.payment}　退款号 {prior.refund}　原凭证 {prior.voucher}
      </p>
      {r.supplements.map((p, i) => (
        <details className="rc-list" key={p.id} open={p.state === 'pending' || undefined}>
          <summary>
            第 {i + 1} 份 · {p.voucher} · {money(p.paid_back)} <strong>{labels[p.state]}</strong>
          </summary>
          <p>
            {p.payment_status} · {p.author} · {stamp(p.created_at)}　{p.evidence}
          </p>
          {p.review_note && (
            <p>
              {p.reviewer}　{p.review_note}
            </p>
          )}
        </details>
      ))}
      {open &&
        (!ticket && d.actor.role === 'owner' ? (
          <form onSubmit={submit}>
            <div className="rc-title">
              <strong>提交新回执</strong>
              <button type="button" onClick={sample}>
                填入合成样例
              </button>
            </div>
            <div className="rc-grid">
              <label>
                实退金额（元）
                <input
                  inputMode="decimal"
                  placeholder="0.00"
                  required
                  maxLength={13}
                  pattern="[0-9]{1,10}([.][0-9]{1,2})?"
                  value={amount}
                  onChange={(e) => price(e.target.value)}
                />
              </label>
              <label>
                到账状态
                <select name="status">
                  <option>已到账</option>
                  <option>处理中</option>
                  <option>失败</option>
                </select>
              </label>
              <label>
                新凭证编号
                <input
                  value={voucher}
                  onChange={(e) => setId(e.target.value)}
                  required
                  maxLength={96}
                  placeholder="渠道对账凭证号"
                />
              </label>
              <label>
                补证依据
                <input
                  required
                  minLength={5}
                  maxLength={300}
                  placeholder="写明对账来源和更正原因"
                  value={details}
                  onChange={(e) => explain(e.target.value)}
                />
              </label>
            </div>
            <div className="rc-title">
              <small>复核通过后从 O09 重新判断，不会重新发起退款。</small>
              <button className="primary" disabled={busy}>
                <Send size={14} />
                提交补证
              </button>
            </div>
          </form>
        ) : ticket && d.actor.role === 'reviewer' ? (
          <>
            <label className="rc-note">
              补证审核意见
              <input
                minLength={5}
                maxLength={300}
                placeholder="请核对原案、金额与新凭证"
                value={note}
                onChange={(e) => review(e.target.value)}
              />
            </label>
            <div className="rc-title">
              <small>差异未消除时保留待补证状态。</small>
              <button disabled={busy || note.trim().length < 5} onClick={() => decide(false)}>
                驳回补证
              </button>
              <button
                className="primary"
                disabled={busy || note.trim().length < 5}
                onClick={() => decide(true)}
              >
                <RotateCcw size={14} />
                {busy ? '核验中…' : '复核并自动续办'}
              </button>
            </div>
          </>
        ) : (
          <p>{ticket ? '请切换至资料审核员，核对新回执并复核。' : '请由本案建模管理员提交新的渠道回执。'}</p>
        ))}
      {r.state === 'accepted' && (
        <div className="rt-route">
          O09 已核对 <ArrowRight /> R02 已冲减 <ArrowRight /> R10 毛利 {money(r.summary!.gross)} <ArrowRight />{' '}
          R12 贡献 {money(r.summary!.contribution)}
        </div>
      )}
    </div>
  )
}

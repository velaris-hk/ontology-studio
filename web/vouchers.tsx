import { feedKinds } from '../examples/feeds.ts'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  CircleCheck,
  CircleAlert,
  Download,
  FileScan,
  LoaderCircle,
  Paperclip,
  Send,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react'
import { templates, type FileReport } from '../examples/proofs.ts'
import { api, roles, type Data, type Run, type Write } from './data.ts'
import { actions, categories, formats } from '../examples/verification.ts'
import './vouchers.css'

function Preview({ proof, url }: { proof: FileReport; url: string }) {
  const sheet = proof.name.toLowerCase().endsWith('.xlsx')
  const [rows, show] = useState<{ page: number; row: number; text: string }[]>([])
  const [failed, fail] = useState(false)
  const pages = Array.from(new Set(proof.rows.map((r) => Number(r.locator.match(/第 (\d+) 页/)?.[1] || 1))))
  const [page, select] = useState(pages[0])
  useEffect(() => {
    if (!sheet) return
    const controller = new AbortController()
    void fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error()
        show((await res.json()).lines)
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true)
      })
    return () => controller.abort()
  }, [url, sheet])
  return (
    <div className="vc-preview">
      {failed ? (
        <p role="alert">无法预览，请检查访问权限或下载原件核对。</p>
      ) : sheet ? (
        rows.length ? (
          <table aria-label="原工作表内容">
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  <th>
                    表 {row.page} · 行 {row.row}
                  </th>
                  <td>{row.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>正在读取工作表…</p>
        )
      ) : (
        <>
          {pages.length > 1 && (
            <div>
              {pages.map((n) => (
                <button key={n} type="button" aria-pressed={page === n} onClick={() => select(n)}>
                  第 {n} 页
                </button>
              ))}
            </div>
          )}
          <img alt={'补证原件 ' + proof.name} src={url + '&page=' + page} onError={() => fail(true)} />
        </>
      )}
    </div>
  )
}
export function FileComparison({ proof, space }: { proof: FileReport; space: string }) {
  const [open, toggle] = useState(false)
  const query = '?space=' + encodeURIComponent(space) + '&id=' + proof.id
  const diff = proof.rows.filter((t) => t.state === 'change').length
  return (
    <section className="vc-report" aria-label="凭证比对结果">
      <div className="vc-banner" data-ok={proof.verified}>
        {proof.verified ? <ShieldCheck size={20} /> : <CircleAlert size={19} />}
        <div>
          <strong>{proof.verified ? '合成凭证核验通过' : '未通过核验，暂不能送审'}</strong>
          <small>
            {proof.issuer} · {proof.engine} · {diff} 项变更
          </small>
        </div>
        {proof.id && (
          <div className="vc-tools">
            <button type="button" aria-expanded={open} onClick={() => toggle(!open)}>
              {open ? '收起原件' : '预览原件'}
            </button>
            <a href={'/api/vouchers/file' + query}>
              <Download size={14} />
              下载原件
            </a>
          </div>
        )}
      </div>
      <div className="vc-id">
        <Paperclip size={14} />
        <span>
          {proof.name} · {Math.ceil(proof.size / 1024)} KB
        </span>
        <details>
          <summary>SHA-256　{proof.digest.slice(0, 10)}…</summary>
          <code>{proof.digest}</code>
        </details>
      </div>
      {proof.template && (
        <div className="vs-summary">
          {proof.template}　·　{proof.sourceName}
          {proof.batch && (
            <small>
              {feedKinds[proof.batch.kind]} · {proof.batch.demo ? '演练' : '外部'}批次{' '}
              {proof.batch.id.slice(0, 8)} · 台账摘要 {proof.batch.digest.slice(0, 12)}
            </small>
          )}
        </div>
      )}
      {proof.exception && (
        <div role="alert" className="vs-alert">
          <b>
            {categories[proof.exception.category]} · {actions[proof.exception.action]}
          </b>
          <p>{proof.exception.message}</p>
        </div>
      )}
      <div className="vc-checks">
        {proof.checks.map((c) => (
          <div key={c.label} data-ok={c.ok}>
            <b>
              {c.ok ? <CircleCheck size={15} /> : <CircleAlert size={15} />}
              {c.label}
            </b>
            <small>{c.note}</small>
          </div>
        ))}
      </div>
      {proof.comparisons?.map((c, i) => (
        <div key={i} className="vs-rule" data-error={!c.ok}>
          <b>{c.label}</b>　{c.actual}　{c.expected}　{c.ok ? '通过' : '未通过'}
        </div>
      ))}
      <div className="vc-compare" data-preview={open}>
        {open && proof.id && <Preview proof={proof} url={'/api/vouchers/preview' + query} />}
        <table className="vc-table">
          <thead>
            <tr>
              <th>字段</th>
              <th>原案</th>
              <th>识别值</th>
              <th>比对</th>
            </tr>
          </thead>
          <tbody>
            {proof.rows.map((t) => (
              <tr key={t.key} data-result={t.state}>
                <th>
                  {t.key}
                  <small>{t.locator}</small>
                </th>
                <td>{t.original}</td>
                <td>{t.value}</td>
                <td>
                  {{ same: '一致', change: '更正', missing: '缺项', conflict: '疑点', new: '补入' }[t.state]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('文件不可读，请重新选择'))
    reader.readAsDataURL(file)
  })
}

export function VoucherIntake({ d, r, busy, write }: { d: Data; r: Run; busy: boolean; write: Write }) {
  const { node, plan } = r.recovery!,
    t = templates[node],
    space = d.space.id
  const [proof, set] = useState<FileReport>(),
    [error, fail] = useState(''),
    [working, work] = useState(false),
    [drag, setDrag] = useState(false)
  const [note, explain] = useState('')
  const [requestKey] = useState(() => crypto.randomUUID())
  const input = useRef<HTMLInputElement>(null)
  const ctx = { id: r.id, caseId: r.case_id, rev: r.external_rev, attempt: r.attempt }
  const suspended = proof?.exception?.action === 'hold'
  const accepted =
    plan.policy?.formats.map((k) => (k === 'jpeg' ? '.jpg,.jpeg' : '.' + k)).join(',') ??
    '.png,.jpg,.jpeg,.pdf,.xlsx'
  const inspect = async (file?: File) => {
    if (busy || working || suspended) return
    work(true)
    fail('')
    set(undefined)
    explain('')
    try {
      if (file && (!file.size || file.size > 5 * 1024 * 1024)) throw Error('请选择不超过 5 MB 的非空文件')
      const doc = file
        ? { name: file.name, base64: await encode(file) }
        : await api('/api/vouchers/example', space, ctx)
      const result: FileReport = await api('/api/vouchers/inspect', space, { ...ctx, ...doc })
      set(result)
      if (result.verified) explain('合成演练，已核对' + result.issuer + '的' + plan.documents.join('、') + '。')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!proof?.verified || !proof.id || busy || working) return
    void write('/api/supplements/submit', {
      ...ctx,
      requestKey,
      node,
      fileId: proof.id,
      materials: proof.materials,
      evidence: note,
    })
  }
  return (
    <form className="vc-form" onSubmit={submit}>
      <div className="rc-title">
        <strong>上传补证原件</strong>
        <button type="button" disabled={busy || working || suspended} onClick={() => void inspect()}>
          <FileScan size={15} />
          载入合成凭证
        </button>
      </div>
      <input
        hidden
        ref={input}
        type="file"
        aria-label="选择补证文件"
        accept={accepted}
        disabled={busy || working || suspended}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void inspect(f)
        }}
      />
      <button
        className="vc-drop"
        type="button"
        disabled={working || busy || suspended}
        data-drag={drag}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          const f = e.dataTransfer.files
          if (f.length === 1) void inspect(f[0])
          else {
            set(undefined)
            fail('每次请拖入一份完整凭证')
          }
        }}
        onClick={() => input.current?.click()}
      >
        {working ? <LoaderCircle size={24} className="vc-spin" /> : <UploadCloud size={24} />}
        <span aria-live="polite">
          {working ? '正在读取凭证并核对原案…' : proof ? '重新选择或拖入文件' : '点击选择或拖入一份凭证'}
        </span>
        <small>
          {plan.policy
            ? plan.policy.formats.map((k) => formats[k]).join('、')
            : 'PNG、JPEG、PDF、Excel (.xlsx)'}{' '}
          · 5 MB 以内
        </small>
      </button>
      <p>
        一份文件须含
        {(
          plan.policy?.fields.map((f) => f.label) ?? [...t.keys, ...t.documents, ...Object.keys(t.corrections)]
        ).join('、')}
        。
      </p>
      <p>仅在本机识别，按配置的签发台账验真。未接入真实渠道，请勿上传真实敏感材料。</p>
      {error && (
        <p role="alert" className="vc-error">
          {error}
        </p>
      )}
      {proof && <FileComparison proof={proof} space={space} />}
      {suspended && <p role="alert">已暂停补证，请由{roles[plan.reviewer]}复核员处理后重新补交。</p>}
      {proof?.verified && (
        <>
          <label className="rc-note">
            补证依据
            <input
              required
              minLength={5}
              maxLength={300}
              value={note}
              onChange={(e) => explain(e.target.value)}
            />
          </label>
          <div className="rc-title">
            <small>
              {roles[plan.reviewer]}复核 <ArrowRight size={12} /> 原案续办 <ArrowRight size={12} /> 重算{' '}
              {plan.targets.join('、')}
            </small>
            <button className="primary" disabled={busy || working || note.trim().length < 5}>
              <Send size={14} />
              提交补证
            </button>
          </div>
        </>
      )}
    </form>
  )
}

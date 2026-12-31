import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { templates, type FileReport } from '../examples/proofs.ts'
import { ready, type Plan } from '../examples/recovery.ts'
import { ensure, Problem, type Facts } from './shared.ts'

export const fingerprint = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
export const limits = 5 * 1024 * 1024
const signatures: Record<string, string> = {
  png: '89504e470d0a1a0a',
  jpg: 'ffd8ff',
  jpeg: 'ffd8ff',
  pdf: '255044462d',
  xlsx: '504b0304',
}
export function fileType(name: string, bytes: Buffer) {
  const kind = name.split('.').at(-1)!.toLowerCase()
  ensure(bytes.length > 0 && bytes.length <= limits, '文件大小须在 1 字节至 5 MB 之间', 413)
  ensure(
    Object.hasOwn(signatures, kind) && bytes.subarray(0, 8).toString('hex').startsWith(signatures[kind]),
    '格式与内容不符，请选用 PNG、JPEG、PDF 或 XLSX',
    415,
  )
  if (kind === 'pdf')
    ensure(
      !/\/(?:JavaScript|JS|Launch|EmbeddedFiles?|OpenAction|Encrypt)\b/.test(bytes.toString('latin1')),
      '请使用无加密、附件或脚本的 PDF',
      422,
    )
  return kind
}
const decoded = z
  .array(
    z.object({
      page: z.number().int().positive(),
      row: z.number().int().optional(),
      text: z.string().max(4096),
      confidence: z.number().min(0).max(1),
    }),
  )
  .max(1800)
export type Lines = z.infer<typeof decoded>
let readers = 0
const proofReader = (args: string[]) =>
  process.platform === 'linux'
    ? { exe: '.local/engine/bin/python', args: ['-I', 'scripts/proofs/reader_linux.py', ...args] }
    : { exe: '.local/bin/proof-reader', args }
const readerEnv = () => ({
  PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', HOME: process.cwd() + '/.local',
  OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1',
})
export async function readVoucher(name: string, bytes: Buffer): Promise<Lines> {
  const kind = fileType(name, bytes),
    sheet = kind === 'xlsx'
  ensure(readers < 2, '正在识别其他凭证，请稍后再试', 429)
  readers++
  try {
    return await new Promise((resolve, reject) => {
      const command = sheet
        ? { exe: '.local/engine/bin/python', args: ['-I', 'scripts/proofs/sheet.py'] }
        : proofReader([kind])
      const worker = execFile(command.exe, command.args,
        {
          timeout: process.platform === 'linux' && kind === 'pdf' ? 60000 : 20000,
          killSignal: 'SIGKILL',
          maxBuffer: 512000,
          env: readerEnv(),
        },
        (error, out) => {
          if (error?.code === 'ENOENT' || (process.platform === 'linux' && !sheet && error?.code === 3))
            return reject(new Problem(503, '本机缺少凭证识别组件，请先运行 pnpm proofs:setup'))
          try {
            if (error) throw error
            resolve(decoded.parse(JSON.parse(out)))
          } catch {
            reject(
              new Problem(
                422,
                sheet
                  ? '无法读取工作簿。请使用无宏、公式、外链的静态 XLSX，每表限 300 行、32 列。'
                  : '无法识别文件。请检查图像是否清晰、像素不超过 2000 万，PDF 最多 6 页。',
              ),
            )
          }
        },
      )
      worker.stdin?.on('error', () => {}).end(bytes)
    })
  } finally {
    readers--
  }
}

export async function renderPDF(bytes: Buffer, page: number) {
  ensure(readers < 2, '识别组件繁忙，请稍后再试', 429)
  readers++
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const command = proofReader(['pdf', String(page)])
      const reader = execFile(command.exe, command.args,
        {
          timeout: 10000,
          killSignal: 'SIGKILL',
          encoding: 'buffer',
          maxBuffer: 10_000_000,
          env: readerEnv(),
        },
        (error, result) => {
          if (error?.code === 'ENOENT' || (process.platform === 'linux' && error?.code === 3))
            reject(new Problem(503, '本机缺少凭证识别组件，请先运行 pnpm proofs:setup'))
          else if (error || !result.length) reject(new Problem(422, '无法预览该页，请下载原件核对'))
          else resolve(result)
        },
      )
      reader.stdin?.on('error', () => {}).end(bytes)
    })
  } finally {
    readers--
  }
}

export type Issued = {
  scenario: string
  entry: string
  node: string
  name: string
  fields: Facts
  issuer: string
  status: string
  sha256: string
}
export const ledger = async (): Promise<Issued[]> =>
  JSON.parse(await readFile(new URL('../examples/vouchers/issued.json', import.meta.url), 'utf8'))
export type Original = { node: string; plan: Plan; scenario: string; entry: string; code: string; vals: Facts }
const synonyms: Record<string, string[]> = {
  订单行号: ['订单行', '原订单行号'],
  运单匹配: ['运单是否匹配', '匹配运单'],
  退件编号: ['退件号', '包裹编号'],
  退回运单号: ['运单号', '物流单号'],
  揽收扫描单: ['揽收单号', '揽收扫描单号'],
  支付单号: ['支付流水号'],
  退款单号: ['退款号'],
  支付回执号: ['渠道回执号', '回执号'],
  到账金额: ['退款金额', '实际到账金额', '实退金额'],
  到账状态: ['退款状态', '渠道终态'],
  分摊单号: ['分摊编号'],
  未分摊金额: ['未分摊', '未分摊费用'],
  是否暂估: ['暂估'],
  分摊版本: ['版本号'],
}
export function typed(key: string, value: string): Facts[string] | undefined {
  const raw = value.normalize('NFKC').trim()
  if (['到账金额', '变动费用', '未分摊金额', '核准金额', '销售成本', '补贴'].includes(key)) {
    const input = raw.replace(/^(?:¥|人民币|CNY)\s*/, '').replace(/\s*元$/, '')
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(input)) return
    const [a, b = ''] = input.replaceAll(',', '').split('.')
    const cents = Number(a) * 100 + Number(b.padEnd(2, '0'))
    return cents < 1e12 ? cents : undefined
  }
  if (['运单匹配', '退件实收', '品相核验'].includes(key)) {
    if (/^(?:是|已匹配|匹配|YES|TRUE)$/i.test(raw)) return true
    if (/^(?:否|未匹配|NO|FALSE)$/i.test(raw)) return false
    return
  }
  if (key === '到账状态') return ['已到账', '处理中', '失败'].includes(raw) ? raw : undefined
  if (key === '是否暂估') return ['是', '否'].includes(raw) ? raw : undefined
  return /^[A-Za-z0-9._-]{1,96}$/.test(raw) ? raw : undefined
}
export const show = (v: unknown) =>
  typeof v === 'number'
    ? '¥' + (v / 100).toFixed(2)
    : typeof v === 'boolean'
      ? v
        ? '是'
        : '否'
      : String(v ?? '—')
export function compare(o: Original, name: string, bytes: Buffer, lines: Lines, issued: Issued[]): FileReport {
  const { node, plan, scenario, entry, code, vals } = o,
    t = templates[node]
  const kind = fileType(name, bytes),
    digest = fingerprint(bytes)
  const source = issued.find((i) => i.sha256 === digest)
  const report: FileReport = {
    name,
    digest,
    size: bytes.length,
    engine: kind === 'xlsx' ? 'Excel 表格' : kind === 'pdf' ? 'PDF 文本 / 扫描识别' : '图片 OCR',
    issuer: source?.issuer ?? '来源未收录',
    verified: false,
    rows: [],
    checks: [],
    materials: { values: {}, documents: [] },
  }
  const prior: Facts = {
    订单行号: scenario,
    退件编号: code,
    分摊单号: code,
    支付单号: vals.payment,
    退款单号: vals.refund,
    支付回执号: vals.voucher,
  }
  const keys = [...t.keys, ...t.documents, ...Object.keys(t.corrections)]
  const parsed: Facts = {}
  for (const key of keys) {
    const field = t.corrections[key],
      original = field ? vals[field.split('.')[1]] : prior[key]
    const expr = new RegExp(
      '^(' + [key, ...(synonyms[key] ?? [])].join('|') + ')(?:\\(元\\))?(?:\\s*[:=]\\s*|\\s+)(.+)$',
    )
    const found = lines.flatMap((l) => {
      const match = l.text.normalize('NFKC').trim().match(expr)
      return match ? [{ ...l, raw: match[2], v: typed(key, match[2]) }] : []
    })
    const first = found[0],
      value = first?.v
    const bad = found.some((f) => f.v === undefined || f.v !== value || f.confidence < 0.5)
    const conflict = bad || (t.keys.includes(key) && original !== value)
    if (value !== undefined && !bad) parsed[key] = value
    if (field && value !== undefined && !bad) report.materials.values[field] = value
    const locator = first
      ? first.row
        ? '表 ' + first.page + ' · 行 ' + first.row
        : '第 ' +
          first.page +
          ' 页' +
          (first.confidence < 1 ? ' · ' + Math.round(first.confidence * 100) + '%' : '')
      : ''
    report.rows.push({
      key,
      original: show(original),
      value: first
        ? bad
          ? found
              .map((f) => f.raw.slice(0, 40))
              .slice(0, 3)
              .join(' / ')
          : show(value)
        : '未识别',
      locator,
      state: !first
        ? 'missing'
        : conflict
          ? 'conflict'
          : original === undefined
            ? 'new'
            : original === value
              ? 'same'
              : 'change',
    })
  }
  report.materials.documents = t.documents.map((k) => String(parsed[k] ?? ''))
  const check = (label: string, ok: boolean, note: string) => report.checks.push({ label, ok, note })
  const complete = report.rows.every((r) => r.state !== 'missing' && r.state !== 'conflict')
  check('原案关联', complete, complete ? '编号一致，必填项已识别' : '检查缺项、重复冲突、低置信字段或案件编号')
  const validSource =
    source?.status === 'valid' && source.scenario === scenario && source.node === node && source.entry === entry
  check(
    '签发台账',
    validSource,
    validSource
      ? '合成原件摘要匹配'
      : source
        ? '凭证所属案件、入口或签发状态不符'
        : '未找到相同文件摘要，需向签发方核实',
  )
  const agrees =
    !!source && keys.every((k) => parsed[k] !== undefined && parsed[k] === typed(k, String(source.fields[k])))
  check('票面核对', agrees, agrees ? '全部字段与签发记录相符' : '无法确认识别值与签发记录一致')
  const total = Number(vals.variable) + Number(vals.unallocated)
  const business =
    node === 'O09'
      ? parsed.到账金额 === vals.approved && parsed.到账状态 === '已到账' && parsed.支付回执号 !== vals.voucher
      : node === 'R12'
        ? Number(parsed.变动费用) + Number(parsed.未分摊金额) === total &&
          parsed.分摊版本 !== vals.version &&
          parsed.是否暂估 === '否'
        : parsed.运单匹配 === true
  check(
    '续办条件',
    business &&
      ready(plan, report.materials.values) &&
      new Set(report.materials.documents).size === t.documents.length,
    (node === 'O09'
      ? '应到账 ' + show(vals.approved)
      : node === 'R12'
        ? '费用合计应为 ' + show(total) + '，须新版本且非暂估'
        : '须匹配退回运单') + '，同时满足节点配置',
  )
  report.verified = report.checks.every((c) => c.ok)
  return report
}

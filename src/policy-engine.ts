import type { FileReport } from '../examples/proofs.ts'
import { ready } from '../examples/recovery.ts'
import {
  builtinLabel,
  names,
  identity,
  normalize,
  operators,
  originals,
  type categories,
} from '../examples/verification.ts'
import { type Issued, type Lines, type Original, typed, show, fingerprint, fileType } from './recognition.ts'
import { validatePolicy } from './verification-schema.ts'
import type { Facts } from './shared.ts'

export type Register = { title: string; records: Issued[]; batch?: FileReport['batch']; blocked?: string }
export function configured(
  o: Original,
  name: string,
  bytes: Buffer,
  lines: Lines,
  registry: Register,
): FileReport {
  const { node, plan, scenario, entry, code, vals } = o
  validatePolicy(node, plan)
  const policy = plan.policy!,
    labels = names(node, plan.documents)
  const extension = fileType(name, bytes)
  const format = extension === 'jpg' ? 'jpeg' : extension
  const digest = fingerprint(bytes),
    doc = registry.records.find((t) => t.sha256 === digest)
  const result: FileReport = {
    name,
    template: policy.name,
    sourceName: registry.title,
    ...(registry.batch ? { batch: registry.batch } : {}),
    digest,
    size: bytes.length,
    verified: false,
    engine: format === 'xlsx' ? 'Excel 表格' : format === 'pdf' ? 'PDF 文本 / 扫描识别' : '图片 OCR',
    issuer: doc?.issuer ?? '来源未收录',
    rows: [],
    checks: [],
    comparisons: [],
    materials: { values: {}, documents: [] },
  }
  const prior: Facts = { 'case.line': scenario, 'case.object': code }
  for (const target of originals(node)) {
    if (!target.startsWith('case.')) prior[target] = vals[target.split('.')[1]]
  }
  if (node === 'O09') prior['doc.0'] = vals.voucher
  const picked: Facts = {}
  // Treat user field labels as literals. A row may only bind to one destination.
  const dictionary = policy.fields
    .flatMap((f) => [f.label, ...f.aliases].map((k) => ({ key: normalize(k), target: f.target })))
    .sort((a, b) => b.key.length - a.key.length)
  const candidates = lines.flatMap((l) => {
    const raw = l.text.normalize('NFKC').trim(),
      key = raw.toLowerCase()
    const match = dictionary.find(
      (d) => key.startsWith(d.key) && /^(?:\(元\))?(?:\s*[:=]\s*|\s+)/.test(key.slice(d.key.length)),
    )
    if (!match) return []
    const value = raw
      .slice(match.key.length)
      .replace(/^(?:\(元\))?(?:\s*[:=]\s*|\s+)/, '')
      .trim()
    return [{ ...l, target: match.target, value }]
  })
  const convert = (target: string, value: string) => typed(builtinLabel(node, target) ?? '编号', value)
  let complete = policy.formats.some((f) => f === format)
  for (const { target } of policy.fields) {
    const found = candidates.filter((c) => c.target === target)
    const first = found[0],
      v = first ? convert(target, first.value) : undefined
    const ok =
      v !== undefined &&
      found.every((f) => f.confidence * 100 >= policy.confidence && convert(target, f.value) === v)
    if (ok) picked[target] = v
    else complete = false
    const old = prior[target]
    const conflict = !ok || (identity(node).includes(target) && v !== old)
    result.rows.push({
      key: labels[target],
      original: show(old),
      value: !first
        ? '未识别'
        : !ok
          ? found
              .slice(0, 3)
              .map((f) => f.value.slice(0, 40))
              .join(' / ')
          : show(v),
      locator: first
        ? first.row
          ? '表 ' + first.page + ' · 行 ' + first.row
          : '第 ' +
            first.page +
            ' 页' +
            (first.confidence < 1 ? ' · ' + Math.round(first.confidence * 100) + '%' : '')
        : '',
      state: !first
        ? 'missing'
        : conflict
          ? 'conflict'
          : old === undefined
            ? 'new'
            : v === old
              ? 'same'
              : 'change',
    })
  }
  const documents = plan.documents.map((_, i) => String(picked['doc.' + i] ?? ''))
  const values = Object.fromEntries(
    plan.fields.filter((k) => picked[k] !== undefined).map((k) => [k, picked[k]]),
  )
  result.materials = { documents, values }
  const linked = identity(node).every((k) => picked[k] !== undefined && picked[k] === prior[k])
  const authentic =
    !!doc && doc.entry === entry && doc.node === node && doc.scenario === scenario && doc.status === 'valid'
  const agrees =
    !!doc &&
    policy.fields.every(
      ({ target, column }) =>
        Object.hasOwn(doc.fields, column) &&
        picked[target] !== undefined &&
        picked[target] === convert(target, String(doc.fields[column])),
    )
  result.comparisons = policy.comparisons.map((r) => {
    const a = picked[r.field],
      b = prior[r.original]
    let ok = a !== undefined && b !== undefined
    if (r.op === 'eq') ok &&= a === b
    else if (r.op === 'ne') ok &&= a !== b
    else
      ok &&=
        typeof a === 'number' &&
        typeof b === 'number' &&
        (r.op === 'gte' ? a >= b : r.op === 'lte' ? a <= b : Math.abs(a - b) <= r.tolerance!)
    return {
      label: labels[r.field] + ' / 原案' + labels[r.original],
      actual: show(a),
      expected: r.op === 'within' ? show(b) + ' ± ' + show(r.tolerance) : operators[r.op] + ' ' + show(b),
      ok,
    }
  })
  // Configurable checks are additive. Never relax business invariants or the original approval.
  const baseline =
    node === 'O09'
      ? values['Receipt.paidBack'] === vals.approved &&
        values['Receipt.status'] === '已到账' &&
        documents[0] !== vals.voucher
      : node === 'R12'
        ? Number(values['Allocation.variable']) + Number(values['Allocation.unallocated']) ===
            Number(vals.variable) + Number(vals.unallocated) &&
          values['Allocation.version'] !== vals.version &&
          values['Allocation.estimate'] === '否'
        : node === 'O04'
          ? values['ReturnParcel.matched'] === true
          : true
  const good =
    baseline &&
    ready(plan, values) &&
    documents.every(Boolean) &&
    new Set(documents).size === documents.length &&
    result.comparisons.every((t) => t.ok)
  result.checks = [
    {
      label: '原案关联',
      ok: complete && linked,
      note: !policy.formats.some((f) => f === format)
        ? '模板不接受此格式'
        : !complete
          ? '字段缺失、冲突或低于置信阈值'
          : !linked
            ? '案件标识不符'
            : '必填项齐全，编号一致',
    },
    {
      label: '签发台账',
      ok: authentic,
      note:
        registry.blocked ||
        (authentic ? '摘要、状态及入口匹配' : doc ? '台账状态、订单或入口不符' : '未收录该原件摘要'),
    },
    { label: '票面核对', ok: agrees, note: agrees ? '识别值与签发记录一致' : '无法确认台账列值一致' },
    {
      label: '续办条件',
      ok: good,
      note: good ? '满足原案比对与节点条件' : '比对规则、材料编号或业务条件未满足',
    },
  ]
  result.verified = result.checks.every((t) => t.ok)
  if (!result.verified) {
    const category: keyof typeof categories = !complete
      ? 'extract'
      : !linked
        ? 'subject'
        : !authentic || !agrees
          ? 'source'
          : 'compare'
    result.exception = { category, ...policy.exceptions[category] }
  }
  return result
}

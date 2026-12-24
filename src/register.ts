import { parse } from 'csv-parse/sync'
import { fixedHeaders, normalize } from '../examples/verification.ts'
import { ensure, Problem } from './shared.ts'
import type { Issued } from './recognition.ts'
export function parseRegister(text: string, node: string) {
  let matrix: string[][]
  try {
    matrix = parse(text, { bom: true, skip_empty_lines: true, trim: true, max_record_size: 8192 })
  } catch {
    throw new Problem(400, '无法解析台账，请检查 CSV 列数与引号')
  }
  const [headers, ...rows] = matrix
  ensure(
    headers && headers.length <= 30 && headers.length > 5 && rows.length >= 1 && rows.length <= 500,
    '台账需要 1 至 500 行和 6 至 30 列',
    400,
  )
  ensure(
    headers.every((k) => k && k.length <= 40 && !['constructor', 'prototype', '__proto__'].includes(k)) &&
      new Set(headers.map(normalize)).size === headers.length &&
      fixedHeaders.every((k) => headers.includes(k)),
    '列名称不能重复，须含 ' + fixedHeaders.join('、'),
    400,
  )
  const fields = headers.filter((k) => !fixedHeaders.includes(k))
  const seen = new Set<string>()
  const records: Issued[] = rows.map((row, i) => {
    const val = (key: string) => row[headers.indexOf(key)]
    const scenario = val('所属订单'),
      entry = val('入口'),
      issuer = val('签发方'),
      status = val('状态'),
      sha256 = val('SHA256').toLowerCase()
    ensure(
      row.every((v) => v.length > 0 && v.length <= 110 && !/^\s*[=+@]/.test(v)) &&
        ['native', 'agent'].includes(entry) &&
        ['valid', 'revoked'].includes(status) &&
        /^[a-f0-9]{64}$/.test(sha256) &&
        !seen.has(sha256),
      '台账第 ' + (i + 2) + ' 行有空值、重复摘要、格式或状态错误',
      400,
    )
    seen.add(sha256)
    return {
      scenario,
      entry,
      issuer,
      node,
      status,
      sha256,
      name: '',
      fields: Object.fromEntries(fields.map((k) => [k, val(k)])),
    }
  })
  return { headers: fields, records }
}

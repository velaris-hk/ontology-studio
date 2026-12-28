import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import { intent, material, table, type Table, type Intent } from '../modules/contract.ts'
import { validFile, parseFiles } from './modeling.ts'
import { askModel } from './model-gateway.ts'
import { ensure, Problem } from './shared.ts'
export const intake = z.strictObject({
  question: z.string().trim().max(1500),
  files: z.array(validFile.strict()).max(6),
  ai: z.boolean().default(false),
})

function localIntent(text: string, tables: Table[], hint?: Intent) {
  const names = new Map<string, Set<string>>()
  const links: Intent['links'] = []
  function add(name: string, fields: string[] = []) {
    if (!names.has(name)) names.set(name, new Set())
    for (const f of fields) names.get(name)!.add(f)
  }
  function link(from: string, label: string, to: string) {
    add(from)
    add(to)
    if (!links.some((l) => l.from === from && l.to === to && l.label === label)) links.push({ from, label, to })
  }
  for (const t of tables) add(t.name, t.headers)
  for (const t of hint?.types ?? []) add(t.label, t.fields)
  for (const l of hint?.links ?? []) link(l.from, l.label, l.to)
  // Parse only explicit schema sentences. Keep quoted field names and table headers intact.
  const phrases = text
    .split(/(?:\.(?=\s|$)|[;；。\n])+/)
    .filter((part) => {
      const sentence = part.trim().replace(/^(?:(?:please|create|track|manage|add|a|an|each)\s+)+/i, '')
      const relation = sentence.match(
        /^([a-z][\w -]{0,35}?)\s+(belongs to|reports to|links to|is assigned to|uses|contains)\s+(?:a |an |the )?([a-z][\w -]{0,35})$/i,
      )
      if (relation) {
        link(relation[1], relation[2], relation[3])
        return false
      }
      const spec = sentence.match(/^([a-z][\w -]{0,35}?)\s*(?:\s+(?:has|with|includes)\s+|:\s*)(.+)$/i)
      if (!spec) return true
      const fields = spec[2].split(/,\s*(?:and\s+)?|\s+and\s+|\s*\/\s*/i).map((s) => s.trim())
      if (!fields.every((f) => /^[\p{L}\d][\p{L}\d_ -]{0,47}$/u.test(f))) return true
      add(spec[1], fields)
      return false
    })
    .join('\n')
    .split(/[。；;，,\n]+/)
    .map((t) =>
      t
        .trim()
        .replace(
          /^(?:请|帮我|我要|需要|希望|想要|我们|为我|创建|建立|管理|维护|记录|跟踪|跟踪好|新增|导入|搭建|每台|每个|每家|一个|一套|把|将|的|\s)+/g,
          '',
        ),
    )
  for (const s of phrases) {
    const connection = s.match(
      /^([\p{L}\d_]{1,24}?)\s*(属于|隶属于|归属|关联到|关联|对应|位于|负责|隶属|连接|使用|包含多个|分配给)\s*([\p{L}\d_]{1,24})$/u,
    )
    const fields = s.match(/^([\p{L}\d_]{1,24}?)(?:有|包含|包括|字段为|需要|记录|[：:（(])\s*(.+?)[）)]?$/u)
    if (connection)
      link(connection[1], connection[2], connection[3].replace(/^(一个|一台|一家|一个指定的)/, ''))
    else if (fields)
      add(
        fields[1],
        fields[2]
          .split(/[、和与及/]/)
          .map((t) => t.trim())
          .filter(Boolean),
      )
    else if (/^[\p{L}\d_]{1,16}(?:[、和与及][\p{L}\d_]{1,16})+$/u.test(s) && !tables.length && !hint)
      for (const part of s.split(/[、和与及]/)) add(part)
  }
  if (!names.size && phrases.length === 1 && /^[\p{L}\d_]{1,12}$/u.test(phrases[0])) add(phrases[0])
  for (const t of tables)
    for (const other of tables)
      if (
        t.name !== other.name &&
        t.headers.some((h) => [other.name + '编号', other.name + '编码', other.name + 'ID'].includes(h)) &&
        !links.some((l) => l.from === t.name && l.to === other.name)
      )
        link(t.name, '关联', other.name)
  ensure(
    names.size,
    '请说明要管理的对象和字段，例如「设备包含编号、名称，设备属于车间」，或导入一张带表头的表格。',
    400,
  )
  return { types: Array.from(names, ([label, fields]) => ({ label, fields: [...fields] })), links }
}
export async function intakeMaterial(x: z.infer<typeof intake>) {
  const tables: Table[] = [],
    lines = [x.question],
    binary = []
  let size = 0
  for (const file of x.files) {
    const bytes = Buffer.from(file.data, 'base64')
    size += bytes.length
    ensure(bytes.length && size <= 7_000_000, '请上传有效资料，总大小不超过 7 MB', 400)
    if (/\.(csv|tsv)$/i.test(file.name)) {
      let cells: string[][]
      try {
        cells = parse(bytes, {
          delimiter: /\.tsv$/i.test(file.name) ? '\t' : ',',
          trim: true,
          bom: true,
          skip_empty_lines: true,
          max_record_size: 48000,
          to: 202,
        })
      } catch {
        throw new Problem(400, '表格列数或引号不一致，请检查后重新上传')
      }
      ensure(cells.length > 0 && cells.length <= 201, '请使用表头和不超过 200 条记录的表格', 400)
      tables.push({ name: file.name.replace(/\.[^.]+$/, ''), headers: cells[0], rows: cells.slice(1) })
    } else if (/\.(md|txt)$/i.test(file.name)) lines.push(bytes.toString('utf8'))
    else binary.push({ name: file.name, bytes })
  }
  if (binary.length) {
    const converted = z
      .strictObject({ tables: z.array(table), lines: z.array(z.string()) })
      .parse(await parseFiles(binary, false, 'bootstrap'))
    tables.push(...converted.tables)
    lines.push(...converted.lines)
  }
  ensure(tables.reduce((n, t) => n + t.rows.length, 0) <= 200, '请分批导入，初始化最多 200 条记录', 400)
  for (const t of tables) {
    t.headers = t.headers.map((h) => h.trim())
    ensure(
      new Set(t.headers).size === t.headers.length &&
        t.headers.every(Boolean) &&
        t.rows.every((row) => row.length === t.headers.length),
      '请检查表头重复、空列或数据缺列',
      400,
    )
  }
  const text = lines.join('\n').trim()
  ensure(
    text.length <= 16000 && !text.includes('\0') && !text.includes('�'),
    '请精简文档并使用 UTF-8 文字',
    400,
  )
  let hint: Intent | undefined
  if (x.ai) {
    ensure(x.question, '请先填写希望模型理解的需求', 400)
    hint = (
      await askModel(
        '提取本体结构，仅输出 JSON 对象，types 是 {label,fields:字符串数组} 的数组，links 是 {from,to,label} 的数组，from、to 用对象名称。只用需求中明确出现的名称，不添加记录。',
        x.question,
        intent,
        fetch,
        'planning',
      )
    ).value
  }
  return material.parse({ tables, intent: localIntent(hint ? lines.slice(1).join('\n') : text, tables, hint) })
}

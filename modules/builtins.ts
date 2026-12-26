import { compile } from '../src/expression.ts'
import { ensure, type Field } from '../src/shared.ts'
import { contracts, verify, type Blueprint, type Manifest, type Stage, type Report } from './contract.ts'
import type { z } from 'zod'
type Input<S extends Stage> = z.infer<(typeof contracts)[S]['input']>
type Output<S extends Stage> = z.infer<(typeof contracts)[S]['output']>

export const builtins = new Map<string, { manifest: Manifest; run: (data: unknown) => unknown }>()
function register<S extends Stage>(stage: S, title: string, run: (v: Input<S>) => Output<S>) {
  const id = 'studio-' + stage
  builtins.set(id, {
    manifest: { id, stage, title, protocol: 1, version: '1.0.0' },
    run: (v) => contracts[stage].output.parse(run(contracts[stage].input.parse(v) as Input<S>)),
  })
}

function fieldType(name: string, values: string[]): Field['type'] {
  if (!values.length || /编号|代码|电话|编码|号$|id$|code$/i.test(name)) return 'string'
  if (values.every((x) => /^(true|false|是|否)$/i.test(x))) return 'boolean'
  if (values.every((x) => /^-?(0|[1-9]\d{0,10})$/.test(x))) return 'integer'
  return 'string'
}
register('semantic', '语义建模', ({ intent, tables }) => {
  const types = intent.types.map(({ label, fields }, i) => {
    const sheets = tables.filter((t) => t.name === label)
    const names = [...new Set([...sheets.flatMap((t) => t.headers), ...fields])]
    if (!names.length) names.push('名称')
    return {
      key: 'T' + (i + 1),
      label,
      fields: names.map((name, j) => {
        const values = sheets.flatMap((t) => t.rows.map((r) => r[t.headers.indexOf(name)])).filter(Boolean)
        return { key: 'f' + (j + 1), label: name, type: fieldType(name, values), required: false }
      }),
    }
  })
  const ref = (label: string) => {
    const t = types.find((t) => t.label === label)
    ensure(t, '未找到 ' + label + ' 对应的对象，请补充名称', 400)
    return t.key
  }
  return {
    types,
    links: intent.links.map((l, i) => ({
      key: 'r' + (i + 1),
      from: ref(l.from),
      to: ref(l.to),
      label: l.label,
    })),
  }
})

register('graph', '图谱构建', ({ definition, tables }) => {
  const b: Blueprint = { definition, nodes: [], edges: [], cases: [] }
  const refs = new Map<string, string>()
  const source: { kind: string; code: string; fields: Map<string, string> }[] = []
  for (const t of tables) {
    const kind = definition.types.find((k) => k.label === t.name)
    ensure(kind, '未找到表格对应的对象类型', 400)
    const primary =
      t.headers.find((h) =>
        [t.name + '编号', t.name + '编码', '编号', '编码', 'id', t.name + 'id'].includes(h.toLowerCase()),
      ) ?? t.headers[0]
    const identity = t.headers.indexOf(primary)
    for (const [index, row] of t.rows.entries()) {
      const code = row[identity]
      ensure(code && code.length <= 95, '请为 ' + t.name + ' 第 ' + (index + 2) + ' 行填写唯一编号', 400)
      const ref = JSON.stringify([kind.key, code])
      ensure(!refs.has(ref), t.name + ' 的编号重复，请核对第 ' + (index + 2) + ' 行', 400)
      const id = kind.key + '-' + code
      refs.set(ref, id)
      const values: Blueprint['nodes'][number]['values'] = {}
      const fields = new Map<string, string>()
      for (const [i, h] of t.headers.entries()) {
        const f = kind.fields.find((f) => f.label === h)
        ensure(f, '模型缺少列 ' + h, 400)
        if (!row[i]) continue
        fields.set(h, row[i])
        values[f.key] =
          f.type === 'integer' ? Number(row[i]) : f.type === 'boolean' ? /^(true|是)$/i.test(row[i]) : row[i]
      }
      const title =
        fields.get(t.name + '名称') || fields.get('名称') || fields.get('name') || t.name + ' ' + code
      source.push({ kind: kind.key, code: id, fields })
      b.nodes.push({
        kind: kind.key,
        code: id,
        title,
        values,
        audience: 'business',
        locator: t.name + ' / 第 ' + (index + 2) + ' 行',
        excerpt: t.headers
          .flatMap((h, i) => (row[i] ? [h + ' = ' + row[i]] : []))
          .join('，')
          .slice(0, 1600),
      })
    }
  }
  for (const e of definition.links) {
    const target = definition.types.find((t) => t.key === e.to)!
    for (const row of source.filter((x) => x.kind === e.from)) {
      const field = [
        target.label + '编号',
        target.label + '编码',
        target.label + 'ID',
        target.label + 'id',
        target.label,
      ].find((h) => row.fields.has(h))
      if (!field) continue
      const to = refs.get(JSON.stringify([target.key, row.fields.get(field)]))
      ensure(to, '请核对 ' + row.code + ' 的 ' + field + '，目标记录不存在', 400)
      b.edges.push({ from: row.code, to, relation: e.key, basis: field + ' 匹配' })
    }
  }
  return b
})
function report(counts: Record<string, number>, warnings: string[] = []): Report {
  return { items: Object.entries(counts).map(([label, value]) => ({ label, value })), warnings }
}
register('quality', '完整性校验', (b) => {
  verify(b)
  const fields = b.definition.types.flatMap((t) => t.fields).length
  return report(
    { 字段: fields, 已核对记录: b.nodes.length },
    b.nodes.length ? [] : ['仅创建结构，后续可导入业务记录'],
  )
})
register('coverage', '关联覆盖检查', (b) => {
  const connected = new Set(b.edges.flatMap((e) => [e.from, e.to]))
  const missing = b.nodes.length - connected.size
  const empty = b.definition.links.filter((l) => !b.edges.some((e) => e.relation === l.key)).length
  return report(
    { 孤立记录: missing, 未使用关系: empty },
    b.nodes.length && empty ? ['部分关系没有匹配的记录，请核对目标编号列'] : [],
  )
})
register('simulation', '规则试算', (b) => {
  let count = 0,
    failed = 0
  const warnings: string[] = []
  for (const check of b.checks ?? []) {
    const kind = b.definition.types.find((t) => t.key === check.kind)
    ensure(kind, '试算对象不存在')
    const program = compile(
      check.expression,
      kind.fields.map((f) => check.kind + '.' + f.key),
    )
    const records = b.nodes.filter((n) => n.kind === check.kind)
    let issues = 0
    for (const row of records) {
      const values = Object.fromEntries(
        Object.entries(row.values).map(([key, value]) => [row.kind + '.' + key, value]),
      )
      const valid = program.evaluate(values)
      ensure(typeof valid === 'boolean', '规则必须返回判断值', 400)
      count++
      if (!valid) {
        issues++
        failed++
      }
    }
    if (issues) warnings.push(check.label.slice(0, 90) + ' · ' + issues + ' 条待核对')
  }
  return report({ 试算规则: b.checks?.length ?? 0, 核验次数: count, 存在差异: failed }, warnings.slice(0, 20))
})
register('impact', '变更评估', (b) =>
  report({
    类型: b.definition.types.length,
    关系: b.definition.links.length,
    新增记录: b.nodes.length,
    新增关联: b.edges.length,
    新增事实: b.nodes.reduce((n, x) => n + Object.keys(x.values).length, 0),
  }),
)

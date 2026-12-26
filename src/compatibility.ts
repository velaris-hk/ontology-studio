import { isDeepStrictEqual } from 'node:util'
import { evaluate, validateRelease, digestOf, type Release } from '../modules/market.ts'
import { verify, material, type Report } from '../modules/contract.ts'
import { Registry } from '../modules/registry.ts'
import { examples } from '../solutions/market.ts'
import { ensure, validateModel } from './shared.ts'

const labels: Record<string, string> = {
  objects: '对象类型',
  links: '关联类型',
  fields: '字段数',
  missing: '空缺字段',
  isolated: '孤立记录',
  unused: '未使用关系',
  sources: '来源位置',
  records: '核对记录',
}
export function compatibility(old: Release | undefined, next: Release) {
  const changes: string[] = [],
    issues: string[] = []
  const a = old?.item,
    b = next.item
  if (a) {
    if (a.kind === 'module' && b.kind === 'module') {
      if (a.manifest.stage !== b.manifest.stage || a.manifest.protocol !== b.manifest.protocol)
        issues.push('模块协议或执行阶段改变')
      if (!!a.metrics !== !!b.metrics) issues.push('模块的数据传输范围改变')
      for (const m of a.metrics ?? []) if (!b.metrics?.includes(m)) issues.push('移除指标 · ' + labels[m])
      for (const m of b.metrics ?? []) if (!a.metrics?.includes(m)) changes.push('新增指标 · ' + labels[m])
    } else if (a.kind === 'solution' && b.kind === 'solution') {
      const before = a.pack.blueprint,
        after = b.pack.blueprint
      for (const t of before.definition.types) {
        const nt = after.definition.types.find((x) => x.key === t.key)
        if (!nt) {
          issues.push('移除对象 ' + t.label)
          continue
        }
        for (const f of t.fields) {
          const field = nt.fields.find((v) => v.key === f.key)
          if (!field || field.type !== f.type || (!f.required && field.required))
            issues.push(t.label + ' · ' + f.label + ' 已移除或约束改变')
        }
        for (const f of nt.fields)
          if (!t.fields.some((v) => v.key === f.key))
            changes.push('新增' + (f.required ? '必填' : '可选') + '字段 ' + t.label + ' · ' + f.label)
      }
      for (const t of after.definition.types)
        if (!before.definition.types.some((v) => v.key === t.key)) changes.push('新增对象 ' + t.label)
      for (const l of before.definition.links)
        if (!after.definition.links.some((v) => v.key === l.key && v.from === l.from && v.to === l.to))
          issues.push('变更关联 ' + l.label)
      for (const l of after.definition.links)
        if (!before.definition.links.some((v) => v.key === l.key)) changes.push('新增关联 ' + l.label)
      if (!isDeepStrictEqual(before.checks ?? [], after.checks ?? []))
        changes.push('校验表达式变化，请核对试算结果')
    } else issues.push('产品类型已改变')
    if (!isDeepStrictEqual(old.requires, next.requires)) changes.push('前置依赖已变化')
  }
  return { changes, issues }
}
export type LabResult = {
  digest: string
  version: string
  tests: string[]
  warnings: number
  items: Report['items']
  remote: boolean
}
// No tenant material is accepted here. Worker probes receive a fixed, synthetic protocol fixture.
export async function sandbox(value: unknown, worker?: { hub: Registry; alias: string }): Promise<LabResult> {
  const r = validateRelease(value),
    i = r.item
  const sample = examples()[3].item
  ensure(sample.kind === 'solution', '缺少演练样本')
  const fixture = sample.pack.blueprint
  const tests = ['发行格式与版本校验']
  let items: Report['items'] = [],
    warnings = 0
  if (i.kind === 'solution') {
    const hub = new Registry('fixture')
    const b = i.pack.blueprint
    verify(b)
    for (const stage of ['quality', 'coverage', 'simulation', 'impact'] as const) {
      const entry = hub.entries.get('studio-' + stage)!
      const out = await hub.invoke(entry, stage, b)
      items.push(...out.items)
      warnings += out.warnings.length
      tests.push(entry.pin.title)
    }
  } else if (i.metrics) {
    const hub = new Registry('fixture')
    hub.registerMetrics('test-metrics', i.manifest, i.metrics)
    const e = hub.entries.get('test-metrics')!
    for (const b of [fixture, { ...fixture, nodes: [], edges: [], cases: [] }]) {
      const result = (await hub.invoke(e, i.manifest.stage, b)) as Report
      ensure(isDeepStrictEqual(result, evaluate(i.metrics, b)), '指标结果与声明不一致')
      if (b === fixture) {
        items = result.items
        warnings = result.warnings.length
      }
    }
    tests.push('固定样本试算', '零记录边界', '指标输出校验')
  } else if (worker) {
    const e = worker.hub.entries.get(worker.alias)!
    const stage = i.manifest.stage
    const input = material.parse({
      intent: { types: [{ label: '设备', fields: ['编号', '名称'] }], links: [] },
      tables: [{ name: '设备', headers: ['编号', '名称'], rows: [['EQ1', '仪表']] }],
    })
    const builtin = new Registry('fixture')
    const definition = await builtin.invoke(builtin.entries.get('studio-semantic')!, 'semantic', input)
    const payload =
      stage === 'semantic' ? input : stage === 'graph' ? { definition, tables: input.tables } : fixture
    const first = await worker.hub.invoke(e, stage, payload)
    const second = await worker.hub.invoke(e, stage, payload)
    ensure(isDeepStrictEqual(first, second), '相同样本的两次输出不同，暂不能认证')
    if ('types' in first) validateModel(first)
    if ('nodes' in first) {
      verify(first)
      ensure(first.nodes.length === 1 && isDeepStrictEqual(first.definition, definition), '建图输出与样本不符')
    }
    if ('items' in first) {
      items = first.items.map((m, k) => ({ label: '输出指标 ' + (k + 1), value: m.value }))
      warnings = first.warnings.length
    }
    tests.push('已绑定服务与版本回读', '固定样本响应校验', '两次执行一致')
  } else tests.push('服务清单已验证，认证前须在工作区授权合成样本探测')
  return {
    digest: digestOf(r),
    version: i.kind === 'solution' ? i.pack.version : i.manifest.version,
    tests,
    warnings,
    items,
    remote: !!worker,
  }
}

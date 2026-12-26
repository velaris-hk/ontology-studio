import { z } from 'zod'
import { wireError, type Capability, type Diagram, type Port } from '../modules/flow.ts'
import { slug, type Stage } from '../modules/contract.ts'
import { installedCatalog } from './market.ts'
import { toolsFor } from '../examples/workspace.ts'
import { can } from '../examples/access.ts'
import type { Access } from './access.ts'
import type { DB } from './db.ts'
import type { Flow } from './routing.ts'
import { ensure } from './shared.ts'
import { installed } from './modeling.ts'
import { hash } from './module-access.ts'

const id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/)
const coord = z.number().int().min(0).max(6400)
export const diagram = z.strictObject({
  format: z.literal('studio.flow/1'),
  title: z.string().trim().min(1).max(48),
  nodes: z
    .array(
      z.strictObject({
        id,
        use: slug,
        x: coord,
        y: coord,
        pack: slug.optional(),
        samples: z.boolean().optional(),
        limit: z.number().int().min(0).max(200).optional(),
      }),
    )
    .min(3)
    .max(24),
  edges: z.array(z.strictObject({ from: id, to: id })).max(40),
})
const stages: Record<Stage, [Port[], Port, string]> = {
  semantic: [['material'], 'shape', '将资料转换为对象、字段和关联定义'],
  graph: [['shape'], 'graph', '按定义构建图谱并核对输入记录数'],
  quality: [['graph', 'live'], 'metric', '检查对象、字段与引用完整性'],
  coverage: [['graph', 'live'], 'metric', '统计示例记录和关联的覆盖范围'],
  simulation: [['graph'], 'metric', '在方案包示例上执行随包校验式'],
  impact: [['graph', 'live'], 'metric', '估算结构和记录的影响范围'],
}
export async function directory(tx: DB, s: string, u: Access, host: Flow | null) {
  const { hub, packs, addons, offers } = await installedCatalog(tx, s, u.identity.issuer),
    p = u.view.current
  const [space] = await tx`select model_rev,edit_seq from spaces where id=${s}`
  const [binding] =
    await tx`select revision,fingerprint,release_id from foundry_bindings where space=${s} and issuer=${u.identity.issuer}`
  const [rule] =
    await tx`select rev,model_rev,engine from rule_versions where space=${s} and state='published' order by rev desc limit 1`
  const caps: Capability[] = []
  const admin = p.key === 'owner'
  const add = (
    key: string,
    title: string,
    category: string,
    inputs: Port[],
    output: Port,
    detail: string,
    disabled?: string,
  ) => {
    ensure(!hub.entries.has(key), '服务别名与平台能力重名')
    caps.push({
      key,
      title,
      category,
      inputs,
      output,
      detail,
      version: '1.0.0',
      ...(disabled ? { disabled } : {}),
    })
  }
  const connected = host ? '' : '此工作区未接入智脉'
  const denied = '当前身份未获授权'
  const engines = installed()
  add('pack', '行业方案包', '输入', [], 'graph', '选择版本，可选示例数据', packs.length ? '' : '暂无方案包')
  add('upload', '需求与资料', '输入', [], 'material', '运行时输入需求或上传表格、文档')
  add(
    'workspace',
    '已发布本体',
    '输入',
    [],
    'live',
    '读取本工作区的已发布结构和授权记录数',
    !p.menus.includes('graph') ? denied : !space.model_rev ? '请先发布本体' : '',
  )
  add(
    'extract',
    '联合语义提取',
    '建模',
    ['material'],
    'material',
    'Ontology Anything 解析资料，NVIDIA Auto Ontology 提取语义',
    !p.menus.includes('modeling') ? denied : engines.nv && engines.oa ? '' : '尚未安装本地解析引擎',
  )
  for (const e of hub.entries.values()) {
    const [inputs, output, detail] = stages[e.pin.stage]
    caps.push({
      key: e.alias,
      title: e.pin.title,
      version: e.pin.version,
      category: e.remote ? '独立服务' : output === 'metric' ? '验证' : '建模',
      inputs:
        output === 'metric' &&
        (addons.some((a) => a.alias === e.alias) || (e.remote && e.pin.stage === 'coverage'))
          ? ['graph']
          : inputs,
      output,
      detail,
      remote: e.remote,
    })
  }
  add(
    'helix',
    'Helix 已发布图谱',
    '治理',
    ['live'],
    'metric',
    '向 Helix 回读当前装载并检查规则冲突',
    !binding?.release_id ? '尚未发布 Helix 装载' : '',
  )
  add(
    'knowledge',
    '知识治理',
    '治理',
    ['live'],
    'metric',
    '汇总本岗位可见知识的到期、使用和采纳情况',
    toolsFor(p).includes('govern') ? '' : denied,
  )
  add(
    'rules',
    '在用规则试算',
    '治理',
    ['live'],
    'metric',
    '重跑已发布规则的全部测试用例',
    !p.menus.includes('rules') || (admin && !can(p, 'rule'))
      ? denied
      : rule?.model_rev === space.model_rev
        ? ''
        : '请先发布匹配规则',
  )
  add(
    'feeds',
    '数据源健康度',
    '治理',
    ['live'],
    'metric',
    '统计启用、同步成功和异常的数据源',
    !p.menus.includes('feeds') || (admin && !can(p, 'feed')) ? denied : connected,
  )
  for (const name of ['native', 'agent'] as const)
    add(
      name,
      name === 'native' ? '原生工作流' : 'Agent',
      '智脉',
      ['live'],
      name,
      '按当前规则与装载回读各场景最近的补证与重算回执',
      !p.menus.includes('runs') || (admin && !can(p, name)) ? denied : connected,
    )
  add(
    'compare',
    '双入口对账',
    '智脉',
    ['native', 'agent'],
    'metric',
    '核对场景、图谱、规则、重算步骤与经营贡献',
  )
  add('gate', '告警阈值', '验证', ['metric'], 'metric', '告警超过设定数量时终止运行')
  add('summary', '汇总报告', '输出', ['metric'], 'result', '汇合各分支的核验结果')
  return {
    hub,
    packs,
    addons,
    offers,
    caps,
    host,
    rule,
    binding,
    space,
    blank: !space.model_rev && !space.edit_seq,
  }
}
export type Resources = Awaited<ReturnType<typeof directory>>

export function plan(d: Resources, g: Diagram) {
  const ids = new Map(g.nodes.map((n) => [n.id, n]))
  ensure(ids.size === g.nodes.length, '节点标识不能重复', 400)
  const capabilities = new Map(d.caps.map((c) => [c.key, c]))
  const outputs = g.nodes.filter((n) => n.use === 'summary')
  ensure(outputs.length === 1, '需要且只能有一个汇总报告', 400)
  const partial = { ...g, edges: [] as Diagram['edges'] }
  for (const e of g.edges) {
    const why = wireError(partial, d.caps, e)
    ensure(!why, why, 400)
    partial.edges.push(e)
  }
  const visited = new Set<string>(),
    ordered: Diagram['nodes'] = []
  function walk(id: string) {
    if (visited.has(id)) return
    const n = ids.get(id)!,
      c = capabilities.get(n.use)
    ensure(c && !c.disabled, c?.disabled || '未注册的能力', 403)
    const parents = g.edges.filter((e) => e.to === id)
    const enough =
      c.output === 'result'
        ? parents.length > 0
        : parents.length === (c.key === 'compare' ? 2 : c.inputs.length ? 1 : 0)
    ensure(enough, c.title + ' 的输入未连齐', 400)
    const pkg = d.packs.find((t) => t.id === n.pack)
    ensure(
      n.use === 'pack' ? pkg && typeof n.samples === 'boolean' : !n.pack && n.samples === undefined,
      '请核对方案包参数',
      400,
    )
    ensure(n.use === 'gate' ? n.limit !== undefined : n.limit === undefined, '请核对告警阈值', 400)
    for (const e of parents) walk(e.from)
    visited.add(id)
    ordered.push(n)
  }
  walk(outputs[0].id)
  ensure(visited.size === ids.size, '存在未接入报告的节点', 400)
  ensure(
    ordered.filter((n) => !capabilities.get(n.use)!.inputs.length).length === 1,
    '每个编排只允许一个输入来源',
    400,
  )
  ensure(
    new Set(ordered.filter((n) => n.use !== 'gate').map((n) => n.use)).size ===
      ordered.filter((n) => n.use !== 'gate').length,
    '同一能力请复用输出端口',
    400,
  )
  const pins = ordered.map((n) => {
    const c = capabilities.get(n.use)!
    return [
      n.use,
      c.version,
      d.hub.entries.get(n.use)?.remote ? d.hub.entries.get(n.use) : undefined,
      n.pack ? hash(d.packs.find((p) => p.id === n.pack)) : undefined,
      n.use === 'workspace' ? d.space.model_rev : undefined,
      ['helix', 'native', 'agent'].includes(n.use) ? d.binding : undefined,
      ['rules', 'native', 'agent'].includes(n.use) ? [d.rule, d.host?.version] : undefined,
    ]
  })
  return { ordered, pins }
}

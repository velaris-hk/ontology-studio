import { menus, actions, type Menu } from '../examples/access.ts'
import { feedKinds, failures, type FeedConfig } from '../examples/feeds.ts'
import { dispatchRoles, dispatchEntries, type Policy } from '../examples/dispatch.ts'
import type { DB } from './db.ts'
import type { Access } from './access.ts'
import type { context } from './config-runtime.ts'
import { fingerprint } from './implementation.ts'
import type { FactRow, Reading, StudioResponse } from './studio-contract.ts'
import { ensure } from './shared.ts'

export type StudioContext = Awaited<ReturnType<typeof context>>
export const names: Record<string, string> = { O04: '退货物流', O09: '退款到账', R12: '成本分摊' }
export const entryNames = (entries: string[]) =>
  entries.map((x) => (x === 'native' ? '原生工作流' : 'Agent')).join('、')
export const roleName = (post: string) => dispatchRoles[post] ?? post
export const topicName = (name: string) =>
  name === 'inbox' ? '待办审核' : name === 'runs' ? '业务办理' : menus[name as Menu]
export const threshold = (expression: string) =>
  Number(/^Allocation\.unallocated\s*<=\s*(\d+)$/.exec(expression)?.[1] ?? NaN)
export const yuan = (fen: number) => fen / 100 + ' 元'
export function bindings(ctx: StudioContext, node: string) {
  return ctx.program.filter(
    (t) => t.binding?.node === node && t.binding.pass === 'resume' && t.binding.recovery,
  )
}

// Deliberately exclude credentials, network addresses, source rows, uploaded files and personal records.
export async function settings(db: DB, s: string, ctx: StudioContext) {
  const feeds = await db`select id,node,title,enabled,config->>'kind' as kind, (config->>'every')::int as every,
 config->>'failure' as failure, (config->>'demo')::boolean as demo from proof_feeds where space=${s} order by node,title,id`
  const policies =
    await db`select distinct on(scope,entry) scope,entry,version,config from notice_policies where space=${s} order by scope,entry,version desc`
  const [directory] = await db`select revision from org_directory where space=${s}`
  const stamp = fingerprint([ctx.base, feeds, policies, directory?.revision ?? 0])
  return { stamp, feeds, policies, revision: directory?.revision }
}
export type Settings = Awaited<ReturnType<typeof settings>>

export async function readSettings(
  db: DB,
  s: string,
  a: Access,
  ctx: StudioContext,
  index: Settings,
  request: Extract<StudioResponse, { mode: 'read' }>,
  question: string,
): Promise<Reading> {
  const { catalog, program, base, org } = ctx
  const rows: FactRow[] = []
  const allowed = (k: string) => k === 'inbox' || a.view.current.menus.includes(k as Menu)
  const selected = request.topics.length ? request.topics : ['bindings', 'feeds', 'organization', 'rules']
  const add = (topic: string, ref: string, name: string, value: string, node?: string) => {
    if (!allowed(topic) || !selected.includes(topic)) return
    if (request.nodes.length && node && !request.nodes.some((k) => k === node)) return
    if (request.term && ![ref, name, value].join(' ').toLowerCase().includes(request.term.toLowerCase())) return
    rows.push({ topic: topicName(topic), ref, name, value, ...(node ? { node } : {}) })
  }
  const bound = new Set<string>()
  for (const rule of program) {
    const b = rule.binding
    const node = b?.node ?? rule.step
    add('rules', rule.step, rule.label, rule.expression, node)
    if (!b) continue
    const plan = b.recovery
    if (plan?.policy?.source) bound.add(plan.policy.source)
    const cap = threshold(rule.expression)
    const lines = [
      entryNames(b.entries),
      ...(Number.isFinite(cap) ? ['未分摊上限 ' + yuan(cap)] : []),
      ...(plan
        ? [
            roleName(plan.reviewer) + '审核',
            '重算 ' + plan.targets.join(' / '),
            plan.policy?.name ?? plan.documents.join('、'),
          ]
        : []),
    ]
    add('bindings', node, names[node] ?? rule.label, lines.join(' · '), node)
    if (selected.length === 1 && selected.includes('bindings'))
      add(
        'bindings',
        node,
        '字段映射',
        Object.entries(b.map)
          .map(([to, from]) => from + ' → ' + to)
          .join('、'),
        node,
      )
  }
  for (const f of index.feeds) {
    const isBound = bound.has(f.id)
    if (!isBound && !request.term && selected.length > 1) continue
    add(
      'feeds',
      f.node,
      f.title,
      [
        isBound ? '已绑定' : '未绑定',
        feedKinds[f.kind as FeedConfig['kind']],
        f.demo ? '演练' : '外部',
        f.enabled ? (f.every ? '每 ' + f.every + ' 分钟' : '手动同步') : '暂停',
        failures[f.failure as FeedConfig['failure']],
      ].join(' · '),
      f.node,
    )
  }
  for (const p of index.policies) {
    const cfg = p.config as Policy
    const f = index.feeds.find((x) => x.id === p.scope)
    add(
      'dispatch',
      f?.node ?? '通用',
      (f?.title ?? '全局') + ' · ' + dispatchEntries[cfg.entry],
      [
        cfg.enabled ? '生效' : '关闭',
        cfg.severity,
        roleName(cfg.handler),
        cfg.remind + ' 秒催办，最多 ' + cfg.limit + ' 次',
        ...cfg.stages.map((t) => t.after + ' 秒升级至' + roleName(t.handler)),
      ].join(' · '),
      f?.node,
    )
  }
  for (const r of org?.config?.routes ?? [])
    add(
      'organization',
      r.node,
      names[r.node] + ' · ' + dispatchEntries[r.entry],
      ['审核 ' + roleName(r.reviewer), '处理 ' + roleName(r.handler), '升级 ' + roleName(r.escalation)].join(
        ' · ',
      ),
      r.node,
    )
  if (selected.includes('access')) {
    add('access', 'V' + base.access, '登录策略', a.policy.minutes + ' 分钟空闲退出')
    for (const p of a.policy.profiles) {
      add(
        'access',
        p.key,
        p.label,
        [
          p.scope === 'all' ? '全部订单' : p.orders.length + ' 个指定订单',
          entryNames(p.entries),
          '可见 ' + p.menus.map(topicName).join('、'),
          '可操作 ' + p.actions.map((x) => actions[x]).join('、'),
        ].join(' · '),
      )
    }
  }
  for (const t of catalog.model.types) {
    add('model', t.key, t.label, t.fields.map((f) => f.label + ' ' + f.key).join('、'))
    add(
      'canvas',
      t.key,
      t.label,
      t.fields.length +
        ' 个属性 · ' +
        catalog.model.links.filter((l) => l.to === t.key || l.from === t.key).length +
        ' 个关联',
    )
  }
  for (const l of catalog.model.links) add('graph', l.key, l.label, l.from + ' → ' + l.to)
  if (selected.some((k) => ['modeling', 'sources', 'review', 'inbox', 'runs', 'ops', 'platform'].includes(k))) {
    const [stats] = await db`select
   (select count(*) from sources where space=${s} and state='pending') as pending,
   (select count(*) from sources where space=${s} and state='published') as live,
   (select count(*) from modeling_jobs where space=${s} and state='pending') as modeling,
   (select count(*) from proof_alerts where space=${s} and closed_at is null) as alerts,
   (select count(*) from runs where space=${s} and state='accepted') as done,
   (select count(*) from runs where space=${s} and state in ('waiting','running')) as active,
   (select count(*) from configuration_plans where space=${s} and author=${a.actor.id} and stage in ('draft','rejected','approved','clarifying')) as tasks`
    add('inbox', '方案', '我的待办', stats.tasks + ' 份配置需要处理')
    add('review', '资料', '待审核', stats.pending + ' 份资料')
    add('sources', '资料', '数据接入', stats.live + ' 份已发布 · ' + stats.pending + ' 份待审核')
    add('modeling', '批次', '自动建模', stats.modeling + ' 批待审核')
    add('runs', '案件', '办理进度', stats.done + ' 份已签收 · ' + stats.active + ' 份进行中')
    add('ops', '同步', '验真连接', index.feeds.length + ' 个连接 · ' + stats.alerts + ' 条未闭环告警')
    add(
      'platform',
      '平台',
      '智脉流程',
      base.flow ? '已连接 · ' + catalog.steps.length + ' 个节点' : '独立工作区',
    )
  }
  if (selected.includes('audit') && allowed('audit')) {
    const logs = await db`select seq,operation,at from audit where space=${s} order by seq desc limit 12`
    for (const row of logs)
      add(
        'audit',
        String(row.seq),
        row.operation,
        new Date(row.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
      )
  }
  ensure(selected.every(allowed), '没有相应功能的查看权限', 403)
  const versions = '本体 V' + base.model + ' · 规则 R' + (base.rules ?? 0) + ' · 权限 V' + base.access
  const first = rows[0]
  const answer = !first
    ? '当前范围没有匹配项，请换个名称或缩小到具体节点。'
    : rows.length === 1
      ? first.name + ' · ' + first.value
      : '当前工作区有 ' +
        rows.length +
        ' 项匹配，来自' +
        [...new Set(rows.map((r) => r.topic))].join('、') +
        '。'
  return { question, stamp: index.stamp, versions, answer, rows }
}

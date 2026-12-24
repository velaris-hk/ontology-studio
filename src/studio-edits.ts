import { isDeepStrictEqual } from 'node:util'
import { audit, type DB, type Pool } from './db.ts'
import type { Access } from './access.ts'
import { accessCommand } from './access.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { dispatch } from './dispatch.ts'
import { organization } from './organization.ts'
import { checkRequest } from './permissions.ts'
import { ensure, schema, validateModel } from './shared.ts'
import { routeIntent, type Intent } from './config-language.ts'
import { ruleSpec } from './rulebook.ts'
import { feedSchema } from './feed-schema.ts'
import {
  bindings,
  entryNames,
  names,
  roleName,
  threshold,
  yuan,
  type Settings,
  type StudioContext,
} from './studio-catalog.ts'
import type { Change, Difference } from './studio-contract.ts'
import type { Policy } from '../examples/dispatch.ts'
import { failures, type FeedConfig } from '../examples/feeds.ts'
import { dispatchEntries } from '../examples/dispatch.ts'
import { routeFor } from '../examples/organization.ts'

export function editIntent(title: string, edits: Change[]): Intent {
  return {
    title,
    summary: '按已发布版本逐项核对。未列出的配置保持不变。',
    edits,
    types: [],
    links: [],
    reuse: [],
    rules: [],
    routes: [],
    access: [],
  }
}

// Build a complete candidate only from the locked baseline and explicit, validated deltas.
// Simulation runs these same writers inside the caller's rollback-only savepoint.
export async function prepareEdits(
  db: Pool,
  tx: DB,
  s: string,
  a: Access,
  c: Connection | null,
  ctx: StudioContext,
  index: Settings,
  input: Intent,
  write = false,
) {
  const diffs: Difference[] = []
  const next = structuredClone(ctx)
  const intent = editIntent(input.title, input.edits!)
  const desired = structuredClone(ctx.org?.config)
  const seen = new Set<string>()
  const affected = new Set<string>()
  const note = '本体工作室 · ' + input.title.slice(0, 90)
  const show = (target: string, field: string, before: string, after: string) => {
    if (before !== after) diffs.push({ target, field, before, after })
  }
  const unique = (key: string) => {
    ensure(!seen.has(key), '同一配置出现多个修改，请合并条件后重试。', 400)
    seen.add(key)
  }
  const findFeed = (node: string, title?: string) => {
    const bound = bindings(ctx, node)
    const source = bound.length === 1 ? bound[0].binding!.recovery!.policy?.source : undefined
    const matches = index.feeds.filter(
      (f) => f.node === node && (title ? f.title === title : source ? f.id === source : true),
    )
    ensure(matches.length === 1, names[node] + ' 需要指定唯一的连接名称，请先查询该节点的数据源。', 422)
    return matches[0]
  }
  for (const op of intent.edits!) {
    const menu = (
      {
        label: 'model',
        rule: 'rules',
        feed: 'feeds',
        notice: 'dispatch',
        route: 'bindings',
        assignment: 'organization',
        access: 'access',
      } as const
    )[op.kind]
    ensure(a.view.current.menus.includes(menu), '没有对应配置的菜单权限', 403)
    const start = diffs.length
    if (op.kind === 'access') {
      checkRequest(a.view.current, '/api/access/plan')
      intent.access.push(op.command)
      continue
    }
    if (op.kind === 'label') {
      checkRequest(a.view.current, '/api/model/publish')
      unique([op.kind, op.target, op.key, op.field].join('.'))
      const model = next.catalog.model
      const type = model.types.find((t) => t.key === op.key)
      const items = op.target === 'object' ? model.types : op.target === 'link' ? model.links : type?.fields
      ensure(items && (op.target === 'field') === !!op.field, '请明确对象、属性或关系标识', 400)
      const item = items.find((x) => x.key === (op.field ?? op.key))
      ensure(
        item && !items.some((x) => x.key !== item.key && x.label === op.label),
        '目标不存在或名称已被占用',
        400,
      )
      show(op.key + (op.field ? '.' + op.field : ''), '显示名称', item.label, op.label)
      item.label = op.label
    } else if (op.kind === 'rule') {
      checkRequest(a.view.current, '/api/rules/simulate')
      unique('rule.' + op.step)
      const item = next.program.find((t) => t.step === op.step)
      ensure(item && !item.binding?.recovery, '步骤不存在，补证条件请按业务节点调整', 400)
      ensure(!op.samples || /^Custom\d+$/.test(op.step), '不能替换系统基准样例', 400)
      show(item.label, '判断表达式', item.expression, op.expression)
      item.expression = op.expression
      if (op.samples) {
        show(item.label, '验证样例', JSON.stringify(item.samples), JSON.stringify(op.samples))
        item.samples = op.samples
      }
      ruleSpec.parse(item)
    } else {
      const { node } = op
      const target = names[node]
      if (op.kind === 'feed') {
        checkRequest(a.view.current, '/api/feeds/create')
        const f = findFeed(node, op.title)
        unique('feed.' + f.id)
        const [row] =
          await tx`select config,claim,enabled,fault from proof_feeds where space=${s} and id=${f.id} ${write ? tx`for update` : tx``}`
        ensure(row?.enabled && !row.fault && (!write || !row.claim), '连接正在同步、已暂停或有异常，请稍后重试')
        const cfg = feedSchema.parse(row.config)
        if (op.every != null) {
          ensure(op.every < cfg.maxAge, '同步间隔必须短于有效期', 400)
          show(
            target + ' · ' + f.title,
            '同步频率',
            cfg.every ? cfg.every + ' 分钟' : '手动',
            op.every + ' 分钟',
          )
          cfg.every = op.every
        }
        if (op.failure) {
          show(target + ' · ' + f.title, '同步失败处理', failures[cfg.failure], failures[op.failure])
          cfg.failure = op.failure
        }
        if (write) {
          const updated = { ...row.config, every: cfg.every, failure: cfg.failure } as FeedConfig
          await tx`update proof_feeds set config=${tx.json(updated)},next_at=case when ${op.every ?? null}::int is null then next_at else now()+make_interval(mins=>${cfg.every}) end where space=${s} and id=${f.id}`
          await audit(tx, s, a.actor.id, '修改验真同步策略', f.id, { every: cfg.every, failure: cfg.failure })
        }
        if (bindings(ctx, node).some((t) => t.binding?.recovery?.policy?.source === f.id)) affected.add(node)
      } else if (op.kind === 'notice') {
        checkRequest(a.view.current, '/api/dispatch/policy')
        const feed = findFeed(node)
        unique('notice.' + feed.id + op.entry)
        const policy = index.policies.find((t) => t.scope === feed.id && t.entry === op.entry)
        ensure(policy, '该节点没有对应的入口策略，请核对通用或指定入口。', 422)
        const cfg = structuredClone(policy.config) as Policy
        const label = target + ' · ' + dispatchEntries[op.entry]
        if (op.remind != null) {
          show(label, '催办间隔', cfg.remind + ' 秒', op.remind + ' 秒')
          cfg.remind = op.remind
        }
        if (op.limit != null) {
          show(label, '催办次数', String(cfg.limit), String(op.limit))
          cfg.limit = op.limit
        }
        if (op.severity) {
          show(label, '告警等级', cfg.severity, op.severity)
          cfg.severity = op.severity
        }
        if (op.handler) {
          show(label, '处理岗位', roleName(cfg.handler), roleName(op.handler))
          cfg.handler = op.handler
        }
        if (op.escalateAfter != null) {
          ensure(cfg.stages[0], '该策略未配置升级层级', 400)
          show(label, '首次升级', cfg.stages[0].after + ' 秒', op.escalateAfter + ' 秒')
          cfg.stages[0].after = op.escalateAfter
        }
        if (write) await dispatch(db, s, a.actor, c, 'policy', { previous: policy.version, config: cfg }, tx)
      } else if (op.kind === 'assignment') {
        checkRequest(a.view.current, '/api/org/publish')
        unique('org.' + node + op.entry)
        const route = desired?.routes.find((t) => t.node === node && t.entry === op.entry)
        ensure(route, '找不到对应分派，请明确通用或单入口。', 422)
        const fields = { reviewer: '审核岗', handler: '处理岗', escalation: '升级岗' }
        for (const field of ['reviewer', 'handler', 'escalation'] as const) {
          const value = op[field]
          if (value) {
            show(
              target + ' · ' + dispatchEntries[op.entry],
              fields[field],
              roleName(route[field]),
              roleName(value),
            )
            route[field] = value
          }
        }
        if (op.reviewer) affected.add(node)
      } else {
        checkRequest(a.view.current, '/api/rules/simulate')
        unique('route.' + node)
        const old = bindings(ctx, node)
        ensure(old.length === 1, '请明确唯一的已发布补证规则。', 422)
        const b = old[0].binding!,
          p = b.recovery!
        if (op.thresholdFen != null) {
          const oldCap = threshold(old[0].expression)
          ensure(node === 'R12' && Number.isFinite(oldCap), '未找到可调整的未分摊上限', 400)
          show(target, '未分摊上限', yuan(oldCap), yuan(op.thresholdFen))
        }
        if (op.entries) show(target, '流程入口', entryNames(b.entries), entryNames(op.entries))
        if (op.targets) show(target, '重算范围', p.targets.join(' / '), op.targets.join(' / '))
        if (op.reviewer) show(target, '审核岗位', roleName(p.reviewer), roleName(op.reviewer))
        if (op.template) show(target, '凭证模板名称', p.policy?.name ?? '', op.template)
        if (op.sourceTitle) {
          ensure(findFeed(node, op.sourceTitle).enabled, '目标连接未启用')
          show(target, '验真连接', findFeed(node).title, op.sourceTitle)
        }
        affected.add(node)
      }
    }
    ensure(diffs.length > start, '该项与现有设置相同或缺少修改值，请确认需要变化的内容。', 422)
  }
  if (!isDeepStrictEqual(desired, ctx.org?.config)) {
    ensure(desired && next.org && index.revision, '组织目录不可用')
    if (write)
      await organization(
        db,
        s,
        a.actor,
        c,
        'publish',
        { revision: index.revision, previous: next.org.version, config: desired, reason: note },
        tx,
      )
    next.org.config = desired
  }
  if (intent.access.length) {
    const plan = await accessCommand(
      db,
      s,
      a,
      'plan',
      { previous: ctx.base.access, commands: intent.access },
      tx,
    )
    ensure('diff' in plan && plan.diff.length, '权限策略未改变，请明确修改内容。', 422)
    diffs.push(...plan.diff)
  }
  if (next.catalog.model.types.length) schema.parse(next.catalog.model)
  validateModel(next.catalog.model, ctx.catalog.model)
  for (const node of affected) {
    const old = bindings(ctx, node)
    ensure(old.length === 1, '请明确需要调整的单条补证规则', 422)
    const rule = old[0],
      b = rule.binding!,
      p = b.recovery!
    const op = intent.edits!.find(
      (v): v is Extract<Change, { kind: 'route' }> => v.kind === 'route' && v.node === node,
    )
    const entries = op?.entries ?? b.entries
    const reviewer = op?.reviewer ?? p.reviewer
    for (const entry of entries) {
      const assigned = routeFor(desired ?? undefined, node, entry)
      ensure(
        !assigned || assigned.reviewer === reviewer,
        names[node] + ' 的审核岗与组织分派不同，请同步调整两处。',
        422,
      )
    }
    intent.routes.push(
      routeIntent.parse({
        node,
        source: 'existing',
        entries,
        reviewer,
        targets: op?.targets ?? p.targets,
        thresholdFen: node === 'R12' ? (op?.thresholdFen ?? threshold(rule.expression)) : null,
      }),
    )
  }
  return { intent, next, diffs }
}

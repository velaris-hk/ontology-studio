import { glossaryQuestion } from '../examples/semantics.ts'
import { optimizationQuestion } from '../examples/optimization.ts'
import { goalQuestion } from '../examples/objectives.ts'
import { knowledgeQuestion } from '../examples/knowledge.ts'
import { z } from 'zod'
import { toolNames, type Finding, type Tool, type Line } from '../examples/workspace.ts'
import type { Scope } from './workspace-data.ts'
import { askModel, provider } from './model-gateway.ts'
import { ensure, type Subject } from './shared.ts'

const plan = z.strictObject({
  type: z.enum([
    'records',
    'knowledge',
    'quality',
    'suggest',
    'tasks',
    'help',
    'attach',
    'checkSources',
    'memory',
  ]),
  term: z.string().trim().max(80).optional(),
})
type Intent = z.infer<typeof plan>
export type Recall = { observation?: string; question: string; when: string; intent: Intent; focus?: string }
export async function interpret(q: string, send: typeof fetch): Promise<Intent> {
  if (glossaryQuestion(q)) return { type: 'records' }
  if (knowledgeQuestion(q)) return { type: 'memory' }
  if (/\b(?:what can I do|my permissions)\b/i.test(q)) return { type: 'help' }
  if (/\bmy tasks\b/i.test(q)) return { type: 'tasks' }
  if (/\breview sources\b/i.test(q)) return { type: 'checkSources' }
  if (/\battach evidence\b/i.test(q)) return { type: 'attach' }
  if (/\bsuggest a link\b/i.test(q)) return { type: 'suggest' }
  if (
    /\b(?:missing (?:links?|relationships?)|unlinked|data quality|without (?:any )?(?:links?|relationships?)|no links?|not linked)\b/i.test(
      q,
    )
  )
    return { type: 'quality' }
  if (/\b(?:sources?|evidence)\b/i.test(q)) return { type: 'knowledge' }
  if (/\b(?:records?|its fields)\b/i.test(q)) return { type: 'records' }
  if (/^(?:list all|show all|what is |what are |列出所有|解释|什么是)/i.test(q)) return { type: 'records' }
  if (/能做什么|权限|怎么用/.test(q)) return { type: 'help' }
  if (/审核资料|复核资料|资料审核|待审核的资料/.test(q)) return { type: 'checkSources' }
  if (/补充资料|提交资料|登记资料|录入资料/.test(q)) return { type: 'attach' }
  if (/待办|进度|待我|待审核|我的建议|审核|确认发布|退回|送审|待核对/.test(q) && !/已发布资料/.test(q))
    return { type: 'tasks' }
  if (
    /补充关联|新增关联|提出关联|建立关联|添加关联|申请关联|建立关系|新增关系|关联起来|关联到|连到|关联建议/.test(
      q,
    )
  )
    return { type: 'suggest' }
  if (/缺少|完整性|孤立|未关联|未连接|质量|覆盖率/.test(q)) return { type: 'quality' }
  if (/资料|依据|出处|知识|来源|凭证/.test(q)) return { type: 'knowledge' }
  if (/记录|关系|关联|字段|这条|它的|明细/.test(q)) return { type: 'records' }
  if (provider()) {
    // The model classifies language only. No record, evidence or previous turn leaves Studio.
    try {
      const { value } = await askModel(
        '将单条业务问题归类。仅返回 JSON，type 取 records 查记录与关联、knowledge 查资料、quality 查缺少关联、suggest 提出新关联、tasks 查待办、help 看权限、memory 查询经审核的团队经验或业务口径。term 可选，只能是原句中的记录名或编号。禁止执行操作或回答问题。',
        q,
        plan,
        send,
      )
      return { type: value.type, term: value.term && q.includes(value.term) ? value.term : undefined }
    } catch {
      /* A literal local lookup is still safe when the provider is unavailable. */
    }
  }
  return { type: 'records' }
}

const formatValue = (val: string | boolean | number, type?: string) =>
  type === 'money'
    ? (Number(val) / 100).toFixed(2) + ' 元'
    : typeof val === 'boolean'
      ? val
        ? '是'
        : '否'
      : String(val)
const lower = (t: string) => t.toLocaleLowerCase().trim()
function matches(v: Scope, q: string, ids: string[] = []) {
  const text = lower(q)
  const named = v.rows.filter((r) => text === lower(v.name(r)) || text.endsWith(' ' + lower(v.name(r))))
  if (named.length) return named
  const direct = v.rows.filter((x) =>
    [x.title, x.code].some((k) => text === lower(k) || (k.length >= 2 && text.includes(lower(k)))),
  )
  if (direct.length) return direct
  const kinds = new Set(
    ids.flatMap((id) =>
      id.startsWith('type:') ? [id.slice(5)] : id.startsWith('field:') ? [id.slice(6).split('.')[0]] : [],
    ),
  )
  const edges = v.edges.filter((e) => ids.includes('link:' + e.relation))
  if (ids.some((id) => id.startsWith('link:'))) {
    const linked = new Set(edges.flatMap((e) => [e.from_id, e.to_id]))
    return v.rows.filter((r) => linked.has(r.id) && (!kinds.size || kinds.has(r.kind)))
  }
  if (kinds.size) return v.rows.filter((r) => kinds.has(r.kind))
  const kind = v.model.types.filter((t) => text.includes(lower(t.label)) || text.includes(lower(t.key)))
  if (kind.length) return v.rows.filter((x) => kind.some((t) => x.kind === t.key))
  return v.rows.filter((x) => (v.descriptions.get(x.id) ?? []).some((t) => text.includes(lower(t))))
}
const lines = (
  type: Finding['type'],
  title: string,
  items: Line[],
  summary: string,
  focus?: string,
  summaryEn?: string,
): Finding => ({
  ...(summaryEn ? { summaryEn } : {}),
  type,
  title,
  summary,
  focus,
  count: items.length,
  lines: items.slice(0, 50),
})
export function answer(
  v: Scope,
  tools: Tool[],
  intent: Intent,
  q: string,
  prior?: string,
  ids: string[] = [],
): Finding {
  const type = intent.type
  if (type === 'memory') {
    ensure(tools.includes('recall'), '当前身份未开通企业知识', 403)
    if (goalQuestion(q))
      return lines(
        type,
        '目标与巡检',
        [],
        tools.includes('govern') ? '按授权范围追踪目标。' : '当前岗位无权查看企业运营目标。',
      )
    if (tools.includes('govern') && optimizationQuestion(q))
      return lines(
        type,
        '业务优化运营中心',
        [],
        '查看已签收的经营贡献，核对跨场景影响，在下方审批试用和调整方案。',
      )
    return lines(type, '企业知识', [], '只引用已确认、仍有效且当前身份可用的经验。')
  }
  if (type === 'help')
    return lines(
      type,
      '我能做什么',
      tools.map((t) => ({
        title: toolNames[t],
        detail: {
          recall: '查询本企业已审核的业务知识和处理经验。',
          govern: '查看冲突、过期、重复与执行偏差，核对引用、采纳和办理结果。',
          share: '确认依据和适用岗位后，提交给其他人审核。',
          curate: '独立核对知识建议，决定共享、退回或停用。',
          records: '按编号或名称查看记录、字段和两端的关联。',
          knowledge: '仅引用当前有效的业务资料，显示字段值和原文位置。',
          attach: '选定记录，登记资料出处、原文和可核对的字段。',
          checkSources: '核对原文和字段值，通过后按资料的查看范围生效。',
          quality: '查看哪些记录没有任何关联，便于补全。',
          suggest: '选择两条记录，写明依据，核对后提交。',
          prepare: '核对两条记录和影响范围，将建议送交他人审核。',
          review: '复核关联和业务依据，通过或退回。',
          publish: '把审核通过的关联写入当前工作区。',
        }[t],
      })),
      '每项操作都按你当前的身份和数据范围核对。',
    )
  if (type === 'tasks') return lines(type, '关联进度', [], '查看需要你处理的变更和自己提交的建议。')
  ensure(tools.includes(type), '当前身份未开通这项工具，请查看「我能做什么」。', 403)
  const typed = (r: Subject) => v.type(r)?.label ?? r.kind
  if (type === 'quality') {
    const linked = new Set(v.edges.flatMap((e) => [e.to_id, e.from_id]))
    const missing = v.rows.filter((r) => !linked.has(r.id))
    return lines(
      type,
      '需要补充关联的记录',
      missing.map((r) => ({ title: v.name(r), detail: typed(r), detailRef: 'type:' + r.kind })),
      '共 ' +
        v.rows.length +
        ' 条可见记录，' +
        linked.size +
        ' 条有关联，' +
        missing.length +
        ' 条尚未关联。这里只统计两端都可见的关联。',
      undefined,
      `Of ${v.rows.length} visible records, ${linked.size} have links and ${missing.length} have none. Only links between visible records count.`,
    )
  }
  const search = intent.term || q
  let records = matches(v, search, ids)
  const follow =
    /这条|这个|这台|它|上述|上条|刚才|上次|该记录|相关的|^查依据$|\b(?:its|that record|this record|the previous record)\b/i.test(
      q,
    )
  if (!records.length && follow && prior && v.records.has(prior)) records = [v.records.get(prior)!]
  const hint = search
    .replace(
      /\b(?:please|show|me|list|find|all|the|business|visible|records?|for|and|their|links?|fields?|details?|sources?|evidence|supporting|in|this|workspace)\b/gi,
      '',
    )
    .replace(
      /请|帮我|给我|看一?下|查[看询找]?|一下|哪些|所有|业务|记录|和|关联|关系|详情|字段|资料|依据|来源|知识|有|的|这条|这个|它|[？?，。\s]/g,
      '',
    )
  if (!records.length && hint.length >= 2 && !follow)
    records = v.rows.filter((r) => [r.code, r.title].some((t) => lower(t).includes(lower(hint))))
  const focus = records.length === 1 ? records[0].id : undefined
  if (type === 'attach')
    return lines(
      type,
      '为记录补充资料',
      [],
      '选好记录后，登记资料出处与对应的字段。业务资料经他人审核通过后才可查询。',
      focus,
    )
  if (type === 'checkSources')
    return lines(type, '审核资料', [], '逐项核对原文、字段和查看范围。审核通过后，资料按指定范围生效。')
  if (type === 'suggest') {
    const item = lines(type, '补充一条关联', [], '选择两条记录和关联方式，填写依据后预览影响。', focus)
    const mention = matches(v, q)
    const both =
      mention.length === 2
        ? mention
        : mention.length === 1 && follow && prior && v.records.has(prior) && prior !== mention[0].id
          ? [v.records.get(prior)!, mention[0]]
          : []
    if (both.length) {
      const pairs = both.flatMap((from, i) =>
        v.model.links
          .filter((l) => l.from === from.kind && l.to === both[1 - i].kind)
          .map((l) => ({ fromId: from.id, toId: both[1 - i].id, relation: l.key, label: l.label })),
      )
      const options =
        pairs.length > 1
          ? pairs.filter((p) => ids.includes('link:' + p.relation) || q.includes(p.label))
          : pairs
      const basis = q.match(/(?:依据|根据|based on |because )[是为：:，, ]*(.{3,120})$/)?.[1] ?? ''
      if (options.length === 1) {
        const { fromId, toId, relation } = options[0]
        item.suggestion = { fromId, toId, relation, basis }
        item.summary = '已按记录编号和关联方式填写。请核对关联方向与依据。'
      } else item.summary = '存在多种可能，或这两条记录不能直接关联。请核对关联方式。'
    }
    return item
  }
  if (type === 'knowledge') {
    const selected = new Set(records.map((x) => x.id))
    const fields = ids.filter((id) => id.startsWith('field:'))
    const hits = v.facts.filter((f) =>
      selected.size
        ? selected.has(f.object_id) &&
          (!fields.length || fields.includes('field:' + v.records.get(f.object_id)?.kind + '.' + f.property))
        : (!hint && !follow) ||
          (!!hint && lower(f.title + ' ' + f.ref + ' ' + f.excerpt).includes(lower(hint))),
    )
    const items = hits.map((f) => {
      const r = v.records.get(f.object_id)!
      const field = v.type(r)?.fields.find((x) => x.key === f.property)
      const value = formatValue(f.val, field?.type)
      return {
        title: v.name(r) + ' · ' + (field?.label || f.property) + ' = ' + value,
        evidenceField: {
          name: v.name(r),
          label: field?.label || f.property,
          ref: 'field:' + r.kind + '.' + f.property,
          value,
        },
        detail: f.title + ' · ' + f.locator,
        note: f.excerpt,
      }
    })
    return lines(
      type,
      '资料依据',
      items,
      items.length
        ? '找到 ' + items.length + ' 条已发布的有效业务依据。'
        : '没有找到可引用的资料。请提供记录编号或资料名称。',
      focus,
      items.length
        ? `Found ${items.length} published ${items.length === 1 ? 'source' : 'sources'} you can cite.`
        : 'No sources found. Enter a record ID or source name.',
    )
  }
  if (!focus) {
    if (!records.length && !hint && !follow) records = v.rows
    return lines(
      type,
      '查找记录',
      records.map((r) => ({ title: v.name(r), detail: typed(r), detailRef: 'type:' + r.kind })),
      records.length
        ? '找到 ' + records.length + ' 条记录。选择一条查看字段与关联。'
        : '未找到匹配的可见记录。请提供完整编号或名称。',
      undefined,
      records.length
        ? `Found ${records.length} ${records.length === 1 ? 'record' : 'records'}. Select one to see its fields and links.`
        : 'No matching records in your scope. Enter the full ID or name.',
    )
  }
  const me = records[0]
  const edges = v.edges.filter((e) => e.from_id === focus || e.to_id === focus)
  const fields = v.type(me)?.fields ?? []
  return lines(
    type,
    v.name(me),
    [
      ...edges.map((e) => ({
        title: v.name(v.records.get(e.from_id)!) + ' → ' + v.name(v.records.get(e.to_id)!),
        detail: v.label(e.relation),
        detailRef: 'link:' + e.relation,
        note: tools.includes('knowledge') ? e.basis : undefined,
      })),
      ...fields.map((f) => {
        const evidence = v.facts.filter((x) => x.object_id === focus && x.property === f.key)
        const values = Array.from(new Set(evidence.map((e) => formatValue(e.val, f.type))))
        const spec =
          { string: '文本', money: '金额', integer: '整数', boolean: '是或否' }[f.type] +
          (f.required ? ' · 必填' : ' · 选填')
        return {
          title: f.label,
          titleRef: 'field:' + me.kind + '.' + f.key,
          values,
          spec,
          detail: values.length ? values.join('、') + ' · ' + spec : spec,
          note: evidence.length
            ? evidence[0].title + ' · ' + evidence[0].locator + ' · ' + evidence[0].excerpt
            : undefined,
        }
      }),
    ],
    typed(me) + '，有 ' + fields.length + ' 个字段、' + edges.length + ' 条可见关联。',
    focus,
    `This record has ${fields.length} ${fields.length === 1 ? 'field' : 'fields'} and ${edges.length} visible ${edges.length === 1 ? 'link' : 'links'}.`,
  )
}

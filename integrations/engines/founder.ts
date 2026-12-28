import { pair, responseLanguage } from '../../src/response-language.ts'
import { z } from 'zod'
import type { Foundry } from './foundry.ts'
import { head, id, load } from './workbench.ts'
import { ensure } from '../../src/shared.ts'

const instructions =
  '请始终使用简体中文回答。仅查询当前页面已发布装载，先用分析助手核实，直接给出实际数值、依据和限制。不执行任何变更，不要输出内部标识、工具指令或链接。'
const legacy = instructions + '\n\n'
const prompts = {
  'zh-CN':
    instructions +
    '回答后另起一行写 [[en]]，再给出相同内容的自然英文。数字和单位保持一致。追问和选项也用此格式，业务数据保持原样。\n\n',
  en: 'Answer in English. Query only the current published graph. Check with the analyst first. Cite the figures, evidence and limitations. Make no changes. Omit internal IDs, tool commands and URLs. On a new line write [[zh-CN]] and repeat in Simplified Chinese with identical figures and units. Use this format for questions and options too. Preserve source data.\n\n',
}

// One read-only Helix turn, including support for pre-localization transcripts.
export function splitReply(text: string, streaming = false) {
  const parts = text.split(/\r?\n\[\[(en|zh-CN)\]\]\r?\n/)
  if (parts.length !== 3) return { text }
  const original = parts[0].trim()
  const display = streaming ? undefined : pair(original, parts[2].trim(), parts[1] === 'en' ? 'zh-CN' : 'en')
  return { text: original, display }
}
const question = z.object({
  id,
  text: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })).default([]),
  multiple: z.boolean().optional(),
  blocking: z.boolean().optional(),
  recommended: z.string().optional(),
})
const status = z.enum(['held', 'queued', 'running', 'done', 'failed', 'cancelled'])
const turn = z.object({
  id,
  threadId: id,
  status,
  text: z.string().optional(),
  attempts: z.number().optional(),
  pageContext: z.object({ ontologyId: z.string().optional(), loadId: z.string().optional() }).nullish(),
  asked: z
    .object({ questions: z.array(question).max(4).default([]), generation: z.unknown().nullish() })
    .nullish(),
})
const thread = z.object({ id, workspaceId: z.string().optional() })
export const answers = z
  .array(z.strictObject({ questionId: id, text: z.string().trim().min(1).max(900) }))
  .min(1)
  .max(4)
export type Ref = { thread: string; turn: string }
export type Pin = { load: string; version: string; release: string }
export const live = (s: string) => ['queued', 'held', 'running'].includes(s)
export async function verifyGraph(h: Foundry, p: Pin) {
  const [top, current] = await Promise.all([head(h), load(h, p.load, p.version)])
  ensure(
    top.load === p.load && current.current && current.status === 'ready' && !current.unread,
    '当前图谱和已审核版本不一致，请先核对装载',
  )
}

export async function sendTurn(
  h: Foundry,
  p: Pin,
  token: string,
  ref: Ref | undefined,
  request: { text: string } | { answers: z.infer<typeof answers> },
  context: string,
) {
  const payload =
    'answers' in request
      ? { answers: { turnId: ref!.turn, answers: request.answers } }
      : { text: prompts[responseLanguage()] + context + request.text }
  const response = await h.call('/agent/turns', {
    threadId: ref?.thread,
    readOnly: true,
    clientToken: token,
    pageContext: { ontologyId: h.ontologyId, loadId: p.load, timeZone: 'Asia/Shanghai' },
    ...payload,
  })
  const { thread: t, turn: v } = z.object({ thread, turn }).parse(response)
  check(h, p, t, v)
  ensure(!ref || ref.thread === t.id, '对话归属发生变化')
  return { thread: t.id, turn: v.id }
}

function check(h: Foundry, p: Pin, t: z.infer<typeof thread>, v: z.infer<typeof turn>) {
  ensure((!t.workspaceId || t.workspaceId === h.workspaceId) && v.threadId === t.id, '对话工作区不匹配', 403)
  ensure(
    v.pageContext?.ontologyId === h.ontologyId && v.pageContext.loadId === p.load,
    '对话引用了其他本体或装载',
    403,
  )
}

export async function getTurn(h: Foundry, p: Pin, ref: Ref) {
  const { thread: t, turns } = z
    .object({ thread, turns: z.array(turn) })
    .parse(await h.call('/agent/threads/' + id.parse(ref.thread)))
  const v = turns.find((x) => x.id === ref.turn)
  ensure(t.id === ref.thread && v, '对话已删除或暂无权限', 404)
  check(h, p, t, v)
  ensure(!v.asked?.generation, '建模问题请在对话中的建模卡片里回答')
  return v
}
export async function stopTurn(h: Foundry, p: Pin, ref: Ref) {
  const v = await getTurn(h, p, ref)
  if (live(v.status)) await h.call('/agent/turns/' + id.parse(ref.turn) + ':cancel', {})
}
const names: Record<string, string> = {
  helix_foundry_ask: '分析图谱',
  helix_foundry_read_graph: '读取图谱',
  helix_foundry_get_question: '核对分析结果',
  helix_foundry_get_ontology: '读取本体',
  helix_foundry_get_load: '核对装载',
  helix_foundry_ask_person: '请你确认',
  helix_foundry_get_version: '读取版本',
  helix_foundry_list_documents: '核对资料',
  helix_foundry_get_schema: '读取结构',
  helix_foundry_list_questions: '查看历史分析',
  helix_foundry_list_connectors: '核对连接器',
}
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()])
const block = z.object({
  para: z.string().optional(),
  heading: z.string().optional(),
  list: z.array(z.string()).optional(),
  table: z
    .object({
      headers: z.array(z.string()).optional(),
      columns: z.array(z.string()).optional(),
      rows: z.array(z.array(scalar)),
    })
    .optional(),
})
const event = z.object({
  type: z.string(),
  text: z.string().optional(),
  name: z.string().optional(),
  is_error: z.boolean().optional(),
  step: z.number().optional(),
  question: z.unknown().optional(),
  output: z.unknown().optional(),
})
const page = z.object({
  events: z.array(z.object({ eventJson: z.string(), seq: z.number() })).default([]),
  lastSeq: z.number().default(0),
})
const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
function evidence(h: Foundry, p: Pin, v: z.infer<typeof event>) {
  const out = asObject(v.output),
    q = asObject(v.question),
    result = asObject(out.result)
  for (const o of [q, out, result]) {
    ensure(!o.ontology_id || o.ontology_id === h.ontologyId, '分析引用了不同本体', 403)
    ensure(!o.load_id || o.load_id === p.load, '分析引用了不同装载', 403)
  }
  if (!out.load_id && !q.load_id) return
  const blocks = asObject(result.answer).blocks
  if (!Array.isArray(blocks)) return
  const lines = blocks.flatMap((b) => {
    const parsed = block.safeParse(b)
    if (!parsed.success) return []
    const { para, heading, list, table } = parsed.data
    return [
      para,
      heading,
      ...(list ?? []),
      ...(table
        ? [table.headers ?? table.columns ?? [], ...table.rows.slice(0, 30)].map((r) => r.join(' · '))
        : []),
    ].filter((s): s is string => !!s)
  })
  if (lines.length)
    return {
      text: lines.join('\n').slice(0, 5000),
      citations: Array.isArray(result.citations) ? result.citations.length : 0,
    }
}
export async function transcript(h: Foundry, p: Pin, ref: Ref, context: string) {
  const v = await getTurn(h, p, ref)
  const steps: string[] = [],
    proofs: { text: string; citations: number }[] = []
  const said = new Map<number, string>()
  let seq = 0
  for (let i = 0; i < 12; i++) {
    const part = page.parse(await h.call('/agent/turns/' + id.parse(ref.turn) + '/events?afterSeq=' + seq))
    for (const item of part.events) {
      ensure(item.seq > seq, '回复顺序发生变化，请刷新')
      seq = item.seq
      const e = event.parse(JSON.parse(item.eventJson))
      if (e.type === 'started') {
        said.clear()
        steps.length = proofs.length = 0
      }
      if (e.type === 'tool_call') steps.push(names[e.name ?? ''] || '核对工作区资料')
      if (e.type === 'tool_result' && !e.is_error) {
        const info = evidence(h, p, e)
        if (info && !proofs.some((x) => x.text === info.text)) proofs.push(info)
      }
      if (e.type === 'text' && e.text) said.set(e.step ?? 0, e.text)
      if (e.type === 'text_delta' && e.text && live(v.status))
        said.set(e.step ?? 0, (said.get(e.step ?? 0) ?? '') + e.text)
    }
    if (!part.events.length || part.lastSeq <= seq) break
    ensure(i < 11, '回复过长，请缩小查询范围')
  }
  const prompt = [legacy, ...Object.values(prompts)].find((prefix) => v.text?.startsWith(prefix))
  const text = prompt ? v.text?.slice(prompt.length) : v.text
  const reply = splitReply([...said.values()].join('\n'), live(v.status))
  const message = text?.startsWith(context)
    ? text.slice(context.length)
    : text?.startsWith(context.split('\n')[0] + '\n')
      ? text.slice(context.indexOf('\n') + 1)
      : text
  return {
    status: v.status,
    question: message || '已回答追问',
    reply: reply.text.slice(-9000),
    ...(reply.display && Object.values(reply.display).every((s) => s.length <= 9000)
      ? { display: reply.display }
      : {}),
    steps: steps.slice(-20),
    proofs: proofs.slice(-5),
    questions:
      v.status === 'done'
        ? (v.asked?.questions ?? []).map((q) => ({
            ...q,
            ...splitReply(q.text),
            options: q.options.map((o) => ({
              ...o,
              caption: splitReply(o.label),
              hint: o.description ? splitReply(o.description) : undefined,
            })),
          }))
        : [],
    attempts: v.attempts ?? 0,
  }
}
export type FounderMessage = Awaited<ReturnType<typeof transcript>>

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { aliasRequest, normalize, phrases, type Asset } from '../examples/semantics.ts'
import { chinese, type Batch, type Candidate, type Issue } from '../examples/learning.ts'
import { installed, parseFiles, validFile } from './modeling.ts'
import { assertSafe } from './implementation.ts'
import { ensure } from './shared.ts'

const reference = z.object({
  kind: z.enum(['document', 'sheet', 'conversation']),
  file: z.int().optional(),
  sheet: z.int().optional(),
  line: z.int(),
})
const lines = z
  .array(
    z.object({
      ref: reference,
      text: z.string(),
      words: z.array(z.string()),
      definitions: z.array(z.string()),
    }),
  )
  .max(500)
type Evidence = z.infer<typeof lines>[number]
const hint = z.object({
  index: z.int().min(0).max(3),
  word: z.string().default(''),
  alias: z.string().default(''),
  zh: z.string().trim().max(120),
  en: z.string().trim().max(120),
  zhDefinition: z.string().trim().min(2).max(600),
  enDefinition: z.string().trim().min(2).max(600),
})
const clean = (s: string) =>
  s
    .trim()
    .replace(/^[#*\s"“「《]+|[”」》"。?？!.；;\s*]+$/gu, '')
    .trim()
const term = (s: string) =>
  s.length >= 2 && s.length <= 120 && /\p{L}/u.test(s) && !/[，。；;！？!?@\p{C}]|\d{7}/u.test(s)
const split =
  /\s*(?:又称为?|也称为?|又叫|也叫|简称为?|别名(?:是|为)?|同义词(?:是|为)?|即为?|等同于|就是|[=＝]|\b(?:is also (?:called|known as)|also known as|also called|aka|is short for|refers to the same thing as|is another name for)\b)\s*/iu
function extract(line: Evidence) {
  if (line.words.length) return [{ words: line.words, definitions: line.definitions }]
  const request = aliasRequest(line.text)
  if (request) return [{ words: [request.subject, request.name], definitions: [] }]
  const results: { words: string[]; definitions: string[] }[] = []
  for (const chunk of line.text.split(/[。；;\n]|[.!?]\s+/u)) {
    const part = clean(chunk)
      .replace(
        /^(?:请问|什么是|解释|查询企业知识\s*|查看|查询|define |what (?:does|is) |explain |find shared knowledge for )/i,
        '',
      )
      .replace(/(?:的定义|是什么|是什么意思| mean)$/i, '')
    const [head, ...meaning] = part.split(
      /\s*(?:[：:]|[，,]\s*(?:指|是指|表示|意思是)|是指|定义为|\bmeans\b|\bis defined as\b)\s*/iu,
    )
    const words = head
      .replace(/[（(]([^()（）]+)[）)]$/u, '=$1')
      .split(split)
      .map((w) => clean(w.replace(/^(?:a |an |the )/i, '')))
    if (words.length > 1 || meaning.length || (line.ref.kind === 'conversation' && part !== clean(chunk))) {
      results.push({ words, definitions: meaning.length ? [meaning.join(' ').slice(0, 600)] : [] })
    }
  }
  return results
}

function vocabulary(assets: Asset[]) {
  const map = new Map<string, string[]>()
  for (const a of assets)
    for (const key of new Set([
      ...phrases(a),
      normalize(a.id),
      ...(a.kind === 'concept' || a.kind === 'knowledge' ? [] : [normalize(a.key)]),
    ])) {
      const ids = map.get(key) ?? []
      ids.push(a.id)
      map.set(key, ids)
    }
  return map
}
export function issues(assets: Asset[]) {
  const byId = new Map(assets.map((a) => [a.id, a]))
  const result: Issue[] = []
  for (const [word, ids] of vocabulary(assets)) {
    if (ids.length < 2) continue
    const types = ids.filter((id) => byId.get(id)?.kind === 'type')
    result.push({ kind: types.length > 1 ? 'duplicate' : 'shared', ids, word })
  }
  // A matching shape is a lead for a human investigator, never an instruction to merge.
  const shapes = new Map<string, string[]>()
  for (const a of assets.filter((a) => a.kind === 'type')) {
    const shape = assets
      .filter((f) => f.kind === 'field' && f.key.startsWith(a.key + '.'))
      .map((f) => normalize(f.key.slice(a.key.length + 1)) + ' ' + f.context?.split(' · ').at(-1))
      .sort()
    if (shape.length < 2) continue
    const key = JSON.stringify(shape),
      ids = shapes.get(key) ?? []
    ids.push(a.id)
    shapes.set(key, ids)
  }
  for (const ids of shapes.values()) if (ids.length > 1) result.push({ kind: 'shape', ids })
  return result
}

export function discover(
  assets: Asset[],
  evidence: Evidence[],
  guesses: unknown[],
  useModel: boolean,
  available: boolean,
): Batch {
  const map = vocabulary(assets),
    items: Candidate[] = []
  const batch: Batch = {
    id: randomUUID(),
    items,
    model: !useModel ? 'off' : available ? 'fallback' : 'unavailable',
    processed: evidence.length,
    limited: false,
  }
  // A bare query may repeat an alias found in a document. Attach the reference
  // to its unique supporting definition instead of suggesting a duplicate concept.
  const rowsByLine = evidence.map(extract)
  const anchors = new Map<string, Set<string>>()
  for (const rows of rowsByLine)
    for (const row of rows) {
      const known = [...new Set(row.words.flatMap((w) => map.get(normalize(clean(w))) ?? []))]
      if (known.length !== 1) continue
      for (const w of row.words) {
        const key = normalize(clean(w))
        const refs = anchors.get(key) ?? new Set<string>()
        refs.add(known[0])
        anchors.set(key, refs)
      }
    }
  const grouped = new Map<string, Candidate>()
  const byWord = new Map<string, Candidate[]>()
  for (const [i, line] of evidence.entries()) {
    const rows = rowsByLine[i]
    const raw = guesses.map((g) => hint.safeParse(g)).find((g) => g.success && g.data.index === i)?.data
    const source = normalize([line.text, ...line.words].join(' '))
    const literal = (w: string) => term(w) && source.includes(normalize(w))
    const ai =
      useModel &&
      available &&
      raw &&
      term(raw.zh) &&
      term(raw.en) &&
      chinese(raw.zh) &&
      /[a-z]/i.test(raw.en) &&
      chinese(raw.zhDefinition) &&
      !chinese(raw.en + raw.enDefinition) &&
      /[a-z]/i.test(raw.enDefinition)
        ? raw
        : undefined
    if (
      ai &&
      term(ai.alias) &&
      literal(ai.alias) &&
      literal(ai.word) &&
      normalize(ai.alias) !== normalize(ai.word)
    ) {
      const supported = rows.find((row) => row.words.some((w) => normalize(w) === normalize(ai.word)))
      if (supported && !supported.words.some((w) => normalize(w) === normalize(ai.alias)))
        supported.words.push(ai.alias)
    }
    if (ai && !rows.length) {
      const words = [ai.word, ai.alias, ai.zh, ai.en].map(clean).filter(literal)
      if (words.length) rows.push({ words, definitions: [] })
    }
    for (const row of rows) {
      const words = [
        ...new Map(
          row.words
            .map(clean)
            .filter(term)
            .map((w) => [normalize(w), w]),
        ).values(),
      ]
      if (!words.length) continue
      const targets = [...new Set(words.flatMap((w) => map.get(normalize(w)) ?? []))]
      if (!targets.length && words.length === 1) targets.push(...(anchors.get(normalize(words[0])) ?? []))
      const key = targets.length === 1 ? targets[0] : JSON.stringify(words.map(normalize).sort())
      const c: Candidate = grouped.get(key) ?? {
        id: randomUUID(),
        words: [],
        sources: [],
        targets,
        definitions: {},
        ai: false,
        conflicting: targets.length > 1,
      }
      if (!grouped.has(key)) {
        if (items.length >= 80) {
          batch.limited = true
          continue
        }
        grouped.set(key, c)
        items.push(c)
      }
      if (!c.sources.includes(line.ref)) {
        if (c.sources.length < 16) c.sources.push(line.ref)
        else if (!c.sources.some((s) => s.kind === line.ref.kind)) c.sources.push(line.ref)
      }
      for (const w of words) {
        const n = normalize(w)
        if (c.words.some((s) => normalize(s) === n)) continue
        if (c.words.length >= 32) {
          batch.limited = true
          continue
        }
        c.words.push(w)
        const prior = byWord.get(n) ?? []
        if (prior.length) {
          for (const p of prior) p.conflicting = true
          c.conflicting = true
        }
        prior.push(c)
        byWord.set(n, prior)
      }
      for (const d of row.definitions.map(clean).filter(Boolean)) {
        const lang = chinese(d) ? 'zh' : 'en'
        const prior = c.definitions[lang] || assets.find((a) => a.id === targets[0])?.text?.[lang].definition
        if (prior && normalize(clean(prior)) !== normalize(d)) {
          c.conflicting = true
          if (c.definitions[lang] && c.definitions[lang] !== d) {
            const alternatives = (c.alternatives ??= [])
            if (alternatives.length < 4 && !alternatives.includes(d)) alternatives.push(d)
          }
        }
        c.definitions[lang] ??= d
      }
      if (
        ai &&
        !c.ai &&
        [ai.zh, ai.en, ai.word].some((s) => words.some((w) => normalize(s) === normalize(w)))
      ) {
        c.suggested = {
          zh: { name: ai.zh, definition: ai.zhDefinition, terms: [], aliases: [] },
          en: { name: ai.en, definition: ai.enDefinition, terms: [], aliases: [] },
        }
        batch.model = 'used'
        c.ai = true
      }
    }
  }
  batch.items = items.filter(
    (c) =>
      c.conflicting ||
      !c.targets.length ||
      c.words.some((w) => !map.has(normalize(w))) ||
      !assets.find((a) => a.id === c.targets[0])?.text,
  )
  assertSafe(batch)
  return batch
}

let active = 0
export async function analyzeTerms(
  files: z.infer<typeof validFile>[],
  questions: string[],
  useModel: boolean,
  assets: Asset[],
) {
  const available = installed()
  ensure(files.length || questions.length, '请选择资料或包含提问的历史对话')
  ensure(
    files.reduce((n, f) => n + Buffer.byteLength(f.data, 'base64'), 0) <= 8 * 1024 * 1024,
    '上传内容过大，请分批上传',
    413,
  )
  ensure(active < 2, '有其他生成任务，请稍后重试', 429)
  const data = files.map((f) => ({ name: f.name, bytes: Buffer.from(f.data, 'base64') }))
  if (!data.length && !(useModel && available.deep))
    return discover(
      assets,
      questions.map((text, i) => ({
        text,
        ref: { kind: 'conversation', line: i + 1 },
        words: [],
        definitions: [],
      })),
      [],
      useModel,
      available.deep,
    )
  active++
  try {
    const raw = await parseFiles(data, useModel && available.deep, 'terminology', false, questions)
    const parsed = z.object({ lines, suggestions: z.array(z.unknown()).max(4) }).parse(raw)
    assertSafe(parsed.lines)
    return discover(assets, parsed.lines, parsed.suggestions, useModel, available.deep)
  } finally {
    active--
  }
}

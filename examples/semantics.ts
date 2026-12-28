import { semanticOperationsQuestion } from './semantic-operations.ts'
// Shared by the conversational router and the server. Terms are lookup data, never executable identifiers.
export type Wording = { name: string; definition: string; aliases: string[]; terms: string[] }
export type Translation = { zh: Wording; en: Wording }
export const assetKinds = {
  concept: '独立术语',
  type: '本体对象',
  field: '对象属性',
  link: '对象关系',
  rule: '已发布规则',
  policy: '业务条款',
  knowledge: '共享知识',
}
export type AssetKind = keyof typeof assetKinds
export type Asset = {
  id: string
  kind: AssetKind
  key: string
  label: string
  context?: string
  stamp: string
  version: number
  text?: Translation
  stale?: boolean
  editable: boolean
  pending?: {
    assessment?: import('./learning.ts').Assessment
    id: string
    text: Translation
    canReview: boolean
    mine: boolean
    stale: boolean
  }
  returned?: string
}
export type Resolution = { ids: string[]; ambiguous: boolean }
export type Terms = {
  tracking?: import('./semantic-operations.ts').Tracking
  feedback?: { sample: import('./learning.ts').Sample; shareable?: string }
  prompt?: import('./semantic-trial.ts').Signal[]
  optimized?: boolean
  canLearn?: boolean
  learning?: import('./learning.ts').Learning
  assets: Asset[]
  match?: Resolution
  open?: boolean
}
export function localizedName(a: Asset, lang: string) {
  return a.text?.[lang === 'en' ? 'en' : 'zh'].name ?? a.label
}
export const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_\-‐‑–—]+/gu, ' ')
    .trim()

export function phrases(a: Asset) {
  const forms = a.text ? [a.text.zh, a.text.en].flatMap((w) => [w.name, ...w.aliases, ...w.terms]) : []
  return [...new Set([a.label, ...forms].map(normalize))]
}

// Match full English tokens and Chinese phrases. Prefer a longer phrase to its overlapping parts.
// Never treat the first entry in a tenant's catalog as the default for a homonym.
function locate(q: string, word: string) {
  if (!word || (word.length < 2 && q !== word)) return -1
  const latin = /[\p{Script=Latin}\d]/u
  for (let i = q.indexOf(word); i >= 0; i = q.indexOf(word, i + 1)) {
    if (latin.test(word[0]) && i && latin.test(q[i - 1])) continue
    if (latin.test(word.at(-1)!) && latin.test(q[i + word.length] ?? '')) continue
    return i
  }
  return -1
}
function variants(word: string) {
  if (!/[a-z]{3}$/i.test(word) || /(?:s|ed|ing)$/i.test(word)) return [word]
  return [
    word,
    /[^aeiou]y$/i.test(word) ? word.slice(0, -1) + 'ies' : word + (/(ch|sh|x)$/i.test(word) ? 'es' : 's'),
  ]
}
export function mentions(text: string, words: string[]) {
  const query = normalize(text)
  return words.some((w) => variants(w).some((form) => locate(query, form) >= 0))
}
export function resolveTerms(assets: Asset[], question: string): Resolution {
  assets = assets.filter((a) => a.kind !== 'concept' || !!a.text)
  const q = normalize(question)
  const explicit = assets.filter((a) => locate(q, normalize(a.id)) >= 0)
  if (explicit.length) return { ids: explicit.map((a) => a.id), ambiguous: false }
  const spans = new Map<string, { start: number; end: number; refs: Asset[] }>()
  for (const a of assets) {
    const keys =
      a.kind === 'knowledge' || a.kind === 'concept'
        ? []
        : [normalize(a.key), normalize(a.key.replace(/([a-z])([A-Z])/g, '$1 $2'))]
    for (const word of new Set([...keys, ...phrases(a)].flatMap(variants))) {
      const start = locate(q, word)
      if (start < 0) continue
      const span = start + '/' + word.length
      const hit = spans.get(span) ?? { start, end: start + word.length, refs: [] }
      hit.refs.push(a)
      spans.set(span, hit)
    }
  }
  const kept: { start: number; end: number; refs: Asset[] }[] = []
  for (const span of [...spans.values()].sort(
    (a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start,
  )) {
    if (!kept.some((t) => span.start < t.end && span.end > t.start)) kept.push(span)
  }
  const types = kept.flatMap((t) => (t.refs.length === 1 && t.refs[0].kind === 'type' ? [t.refs[0].key] : []))
  const target = /\b(?:attribute|field|property)\b|属性|字段/i.test(q)
    ? ['field']
    : /\b(?:rule|policy)\b|规则|条款/i.test(q)
      ? ['rule', 'policy']
      : /\b(?:relationship|relation|link)\b|对象关系|关联方式/i.test(q)
        ? ['link']
        : /\b(?:object type|entity)\b|对象类型/i.test(q)
          ? ['type']
          : []
  let ambiguous = false
  const ids = kept
    .sort((a, b) => a.start - b.start)
    .flatMap((t) => {
      const narrowed = t.refs.filter((a) => target.includes(a.kind))
      let refs = narrowed.length ? narrowed : t.refs
      const scoped = refs.filter((a) => a.kind === 'field' && types.includes(a.key.split('.')[0]))
      if (scoped.length) refs = scoped
      if (refs.length > 1) ambiguous = true
      return refs.map((a) => a.id)
    })
  return { ids: [...new Set(ids)], ambiguous }
}

export function aliasRequest(text: string) {
  const en = text.trim().match(/^add (?:the )?alias ["“]?(.{1,80}?)["”]? (?:to|for) (.+?)[.。]?$/i)
  const zh = text.trim().match(/^(?:给|为)(.+?)(?:添加|新增|增加)别名[：:\s]*[“「"]?(.{1,80}?)[”」"]?[。]?$/)
  const name = (en?.[1] ?? zh?.[2])?.trim()
  const subject = (en?.[2] ?? zh?.[1])?.trim()
  if (name && subject)
    return { name, subject, lang: /\p{Script=Han}/u.test(name) ? ('zh' as const) : ('en' as const) }
}
export const optimizeQuestion = (q: string) =>
  /^(?:(?:打开|查看|进入)?(?:企业)?语义(?:持续)?优化(?:中心)?|(?:open )?semantic optimization)$/i.test(q.trim())
export const governanceQuestion = (q: string) =>
  semanticOperationsQuestion(q) ||
  optimizeQuestion(q) ||
  /^(?:(?:打开|进入|查看)?(?:企业)?术语治理(?:中心)?|(?:open )?term governance)$/i.test(q.trim())
export function glossaryQuestion(q: string) {
  return (
    governanceQuestion(q) ||
    !!aliasRequest(q) ||
    /术语表|业务词典|业务术语|别名|是什么含义|什么叫|怎么定义|的定义|是什么意思|\b(?:glossary|business terms?|aliases|define|definition of|what does .+ mean)\b/i.test(
      q,
    )
  )
}
export function termLookup(assets: Asset[], q: string) {
  if (!q.trim()) return false
  if (glossaryQuestion(q)) return true
  if (
    /\b(?:add|create|rename|change|edit|update|configure|install|delete|workflow|settings|threshold|simulate|permissions|role|schedule|approvals|frequency|how many|list all|show all|sources?|evidence|knowledge|records?|permissions?)\b|新增|创建|改名|调整|修改|设置|配置|怎么处理|工作流|权限|阈值|记录|岗位|同步|频率|列出所有|审核人|负责人|哪些订单|资料|依据|知识|来源|模拟|缺少|待办|巡检|多少|补充关联/i.test(
      q,
    )
  )
    return false
  return (
    (/^(?:what (?:is|are)|show|find|explain|look up|tell me about|describe|什么是|解释|查|查看|请问|介绍)/i.test(
      q.trim(),
    ) &&
      !!resolveTerms(assets, q).ids.length) ||
    assets.some((a) => phrases(a).includes(normalize(q)) || normalize(a.id) === normalize(q))
  )
}

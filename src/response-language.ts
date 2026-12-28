import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'

export type Locale = 'en' | 'zh-CN'
export type Pair = Record<Locale, string>
export type Presentation = {
  title?: Pair
  summary?: Pair
  questions?: Pair[]
  hypothesis?: Pair
  next?: Pair
  advice?: Pair
}

const scope = new AsyncLocalStorage<Locale>()
export function withLanguage<T>(candidate: unknown, task: () => T): T {
  return scope.run(candidate === 'en' ? 'en' : 'zh-CN', task)
}
export const responseLanguage = (): Locale => scope.getStore() ?? 'zh-CN'

export function dialogueInstructions() {
  const primary = responseLanguage() === 'en' ? 'English' : 'Simplified Chinese'
  const other = responseLanguage() === 'en' ? 'Simplified Chinese' : 'English'
  return `\nWrite assistant prose in ${primary}. Ask only for missing decisions. Use clear, idiomatic language.
For this response, include one additional top-level "display" object with the equivalent prose in ${other}.
Mirror only the keys present among question, questions (same order), title, summary, hypothesis, next and advice. Omit display for read or create routing.
Keep all amounts, units, IDs and conditions identical. Use no Chinese characters in English prose. Do not translate business data, field values, expressions, identifiers, explicit labels or commands. Never put actions or configuration in display.`
}

const line = z.string().trim().min(1).max(400)
const prose = z.strictObject({
  question: line.optional(),
  questions: z.array(line).min(1).max(5).optional(),
  title: line.optional(),
  hypothesis: line.optional(),
  next: line.optional(),
  advice: line.optional(),
  summary: z.string().trim().min(1).max(1200).optional(),
})

// A counterpart is optional display data. Never promote it into executable instructions.
export function pair(
  original: string,
  companion: string | undefined,
  locale = responseLanguage(),
): Pair | undefined {
  if (!companion || !original) return
  const result = locale === 'en' ? { en: original, 'zh-CN': companion } : { en: companion, 'zh-CN': original }
  const han = /\p{Script=Han}/u
  // A reversed threshold or a different reference must not pass as an equivalent translation.
  const facts = (s: string) =>
    s.match(/[a-zA-Z]+[-_]*\d+(?:[-_][a-zA-Z0-9]+)*|[-+]?\d+(?:[.,]\d+)*%?/g)?.join('|')
  if (han.test(result.en) || !han.test(result['zh-CN']) || facts(original) !== facts(companion)) return
  return result
}

export function presentation(primary: unknown, other: unknown): Presentation | undefined {
  const main = prose.partial().strip().safeParse(primary)
  const alt = prose.safeParse(other)
  if (!main.success || !alt.success) return
  const a = main.data,
    b = alt.data
  const questions = a.question ? [a.question] : a.questions
  if (questions) {
    const translated = b.question ? [b.question] : b.questions
    if (!translated || questions.length !== translated.length) return
    const pairs = questions.map((q, i) => pair(q, translated[i]))
    if (pairs.every((p): p is Pair => !!p)) return { questions: pairs }
    return
  }
  const result: Presentation = {}
  for (const key of ['title', 'summary', 'hypothesis', 'next', 'advice'] as const) {
    const text = a[key]
    const companion = text && pair(text, b[key])
    if (companion) result[key] = companion
  }
  if (Object.keys(result).length) return result
}

export function joined(questions?: Pair[]): Pair | undefined {
  if (!questions?.length) return
  return { en: questions.map((q) => q.en).join('\n'), 'zh-CN': questions.map((q) => q['zh-CN']).join('\n') }
}

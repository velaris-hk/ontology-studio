import type { Asset, Translation } from './semantics.ts'
import { normalize, phrases } from './semantics.ts'

export type Source = 'document' | 'sheet' | 'conversation'
export type Candidate = {
  id: string
  newStamp?: string
  words: string[]
  sources: { kind: Source; file?: number; line: number; sheet?: number }[]
  definitions: Partial<Record<'zh' | 'en', string>>
  alternatives?: string[]
  suggested?: Translation
  ai: boolean
  conflicting: boolean
  targets: string[]
}
export type Batch = {
  id: string
  items: Candidate[]
  model: 'off' | 'unavailable' | 'used' | 'fallback'
  processed: number
  limited: boolean
}
export type Counts = {
  total: number
  resolved: number
  ambiguous: number
  labeled: number
  correct: number
  relevant: number
  retrieved: number
}
export type Assessment = {
  regressions?: number
  contributed?: number
  before: Counts
  after: Counts
  changed: number
  lost: number
  gained: number
  addedArticles: number
  lostArticles: number
  collisions: number
  conflicting: boolean
  sources: Source[]
  ai: boolean
  digest: string
  candidate?: string
}
export type Sample = {
  contributed?: boolean
  eligible?: boolean
  followup?: boolean
  searched?: boolean
  id: string
  question: string
  predicted: string[]
  ambiguous: boolean
  recalled: string[]
  expected?: string[]
  relevant?: string[]
}
export type Issue = { kind: 'duplicate' | 'shared' | 'shape'; ids: string[]; word?: string }
export type Learning = {
  tuning?: import('./semantic-trial.ts').Tuning
  batch?: Batch
  issues: Issue[]
  metrics: Counts
  trend: { edition: number; counts: Counts }[]
  samples: Sample[]
  preview?: Assessment
  collisions?: string[]
  modelAvailable: boolean
  editor: boolean
}
export const chinese = (s: string) => /\p{Script=Han}/u.test(s)
export function concept(id: string, label: string, stamp: string, editable: boolean): Asset {
  return { id, key: id.slice(8), kind: 'concept', label, stamp, editable, version: 0 }
}
// Keep an approved name and definition intact when proposing an alias. An unfamiliar
// concept needs both names and definitions before it can enter the review queue.
export function wordingFor(a: Asset, c: Candidate): Translation {
  function side(lang: 'zh' | 'en') {
    const known = a.text?.[lang]
    const tokens = c.words.filter((s) => chinese(s) === (lang === 'zh'))
    const name =
      known?.name ||
      tokens[0] ||
      c.suggested?.[lang].name ||
      (chinese(a.label) === (lang === 'zh') ? a.label : '')
    const aliases = [...(known?.aliases ?? [])]
    const taken = new Set([normalize(name), ...(a.text ? phrases(a) : [])])
    for (const word of tokens)
      if (!taken.has(normalize(word))) {
        aliases.push(word)
        taken.add(normalize(word))
      }
    return {
      name,
      aliases,
      terms: known?.terms ?? [],
      definition: known?.definition ?? c.definitions[lang] ?? c.suggested?.[lang].definition ?? '',
    }
  }
  return { zh: side('zh'), en: side('en') }
}

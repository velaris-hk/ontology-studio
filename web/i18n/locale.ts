import messages from './en.json' with { type: 'json' }

export type Language = 'zh-CN' | 'en'
export const preference = 'velaris.studio.language'
const dictionary: Record<string, string> = messages
const han = /\p{Script=Han}/u
const subscribers = new Set<() => void>()
let current: Language = 'zh-CN'

export const language = () => current
export function subscribe(notify: () => void) {
  subscribers.add(notify)
  return () => { subscribers.delete(notify) }
}

function apply(next: Language) {
  current = next
  document.documentElement.lang = next
  document.title = next === 'en' ? 'Ontology Studio · Velaris' : '本体工作室 · Velaris'
  subscribers.forEach((notify) => notify())
}

export function initializeLanguage() {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(preference)
  } catch {
    // Private browsing may disable persistent storage.
  }
  const requested = new URLSearchParams(location.search).get('lang')
  if (requested === 'en' || requested === 'zh-CN') {
    remember(requested)
    apply(requested)
  } else apply(saved === 'en' ? 'en' : 'zh-CN')
}

function remember(next: Language) {
  try {
    localStorage.setItem(preference, next)
  } catch {
    // The switch still applies to this open tab.
  }
}

export function switchLanguage() {
  const next = current === 'en' ? 'zh-CN' : 'en'
  apply(next)
  remember(next)
  const url = new URL(location.href)
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', next)
    history.replaceState(history.state, '', url)
  }
}

// Compound labels may combine multiple captions, version IDs and counts.
// Match the most specific phrase first. Do not guess at unknown words.
const terms = new Map<string, string[]>()
for (const key of Object.keys(dictionary)) {
  if (key.length < 2 || !han.test(key)) continue
  if (!terms.has(key[0])) terms.set(key[0], [])
  terms.get(key[0])!.push(key)
}
for (const group of terms.values()) group.sort((a, b) => b.length - a.length)

function compose(source: string) {
  const result: string[] = []
  for (let i = 0; i < source.length;) {
    const key = terms.get(source[i])?.find((entry) => source.startsWith(entry, i))
    if (key) {
      const text = dictionary[key]
      if (/[a-z0-9]$/i.test(result.at(-1) ?? '') && /^[a-z]/i.test(text)) result.push(' ')
      result.push(text)
      i += key.length
    } else if (han.test(source[i])) {
      let end = i + 1
      while (end < source.length && han.test(source[end])) end++
      const word = source.slice(i, end)
      // A partial translation could change a customer-defined name.
      if (!Object.hasOwn(dictionary, word)) return source
      result.push(dictionary[word])
      i = end
    } else result.push(source[i++])
  }
  return result.join('')
}

export function english(source: string): string {
  if (!han.test(source)) return source
  const key = source.trim()
  // Keep English counts grammatical when the API formats compact summary labels.
  if (/^1\s/.test(key)) {
    const singular: Record<string, string> = {
      '种对象': 'object type', '种关联': 'link type', '条示例': 'example', '项规则': 'rule',
      '个类型': 'type', '个对象': 'object', '条关系': 'link', '个属性': 'field',
    }
    const unit = key.slice(1).trim()
    if (Object.hasOwn(singular, unit)) return source.replace(key, '1 ' + singular[unit])
  }
  if (Object.hasOwn(dictionary, key)) return source.replace(key, () => dictionary[key])
  const compact = key.replace(/\s*\n\s*/g, ' ')
  if (Object.hasOwn(dictionary, compact)) return source.replace(key, () => dictionary[compact])
  if (key.includes('\n')) return source.split('\n').map(english).join('\n')
  const result = compose(key)
  if (result === key) return source
  const formatted = result.replace(/[「」“”]/g, '"').replace(/（/g, ' (').replace(/）/g, ')')
    .replace(/[、，]/g, ', ').replace(/：/g, ': ').replace(/。/g, '. ')
    .replace(/？/g, '?').replace(/！/g, '!').trimEnd()
  return source.replace(key, () => formatted)
}

export function count(value: number, noun: string, plural = noun + 's') {
  return value.toLocaleString('en') + ' ' + (value === 1 ? noun : plural)
}

export const t = (text: string) => current === 'en' ? english(text) : text
export const searchText = (...labels: string[]) =>
  (current === 'en' ? labels.concat(labels.map(english)) : labels).join(' ').toLowerCase()

export function askForConfirmation(message: string) {
  return window.confirm(t(message))
}

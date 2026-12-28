import { Languages } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { language, subscribe, switchLanguage } from './locale.ts'

export function LanguageSwitch() {
  const en = useSyncExternalStore(subscribe, language) === 'en'
  const title = en ? 'Switch to Chinese' : '切换到英文'
  return (
    <button type="button" className="language-switch" title={title} aria-label={title} onClick={switchLanguage}>
      <Languages size={16} aria-hidden="true" />
      <span>{en ? 'ZH' : 'EN'}</span>
    </button>
  )
}

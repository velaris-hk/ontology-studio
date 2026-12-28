import { askForConfirmation } from './i18n/locale.ts'
import { createContext, useContext, useEffect, type RefObject } from 'react'

export const Unsaved = createContext<RefObject<boolean> | null>(null)
export function confirmDiscard() {
  return askForConfirmation('当前修改尚未保存，确定放弃这些修改吗？')
}
export function useUnsaved(dirty: boolean) {
  const ref = useContext(Unsaved)
  useEffect(() => {
    if (!dirty || !ref) return
    ref.current = true
    const prompt = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', prompt)
    return () => {
      window.removeEventListener('beforeunload', prompt)
      ref.current = false
    }
  }, [dirty, ref])
}

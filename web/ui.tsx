import { LanguageSwitch } from './i18n/language-switch.tsx'
import { useRef, useEffect, type ReactNode } from 'react'
import {
  FileText,
  Check,
  ReceiptText,
  Package,
  Truck,
  ShoppingBag,
  Send,
  RotateCcw,
  FileCheck2,
  Boxes,
  BookOpen,
  ChartNoAxesCombined,
  Calculator,
  Banknote,
  X,
  Inbox,
  Copy,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { statuses } from './data.ts'
const symbols: Record<string, [LucideIcon, string]> = {
  OrderLine: [ShoppingBag, 'indigo'],
  Shipment: [Truck, 'indigo'],
  Policy: [BookOpen, 'indigo'],
  ReturnParcel: [Package, 'amber'],
  Approval: [FileCheck2, 'amber'],
  Submission: [Send, 'amber'],
  Receipt: [ReceiptText, 'amber'],
  Reversal: [RotateCcw, 'violet'],
  Period: [Banknote, 'violet'],
  Allocation: [Calculator, 'violet'],
  Baseline: [ChartNoAxesCombined, 'violet'],
}
export function domainOf(kind: string) {
  return symbols[kind]?.[1] ?? 'indigo'
}
export function SymbolBox({ kind, large = false }: { kind: string; large?: boolean }) {
  const [Icon, color] = symbols[kind] ?? [Boxes, 'indigo']
  return (
    <span className={'symbol ' + color + (large ? ' large' : '')}>
      <Icon size={large ? 22 : 17} />
    </span>
  )
}
export function Status({ value }: { value: string }) {
  return <span className={'tag ' + value}>{statuses[value] ?? value}</span>
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={32} strokeWidth={1.3} />
      {children}
    </div>
  )
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header>
        <h2>{title}</h2>
        <LanguageSwitch />
        <button type="button" className="icon" aria-label="关闭" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="inner">{children}</div>
    </dialog>
  )
}
export function CopyKey({ value }: { value: string }) {
  const [copied, set] = useState(false)
  return (
    <button
      className="icon"
      title="复制编号"
      aria-label="复制编号"
      onClick={async () => {
        await navigator.clipboard.writeText(value)
        set(true)
        setTimeout(() => set(false), 1400)
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}
export function Evidence({
  title,
  excerpt,
  locator,
  rev,
}: {
  title: string
  excerpt: string
  locator: string
  rev: number
}) {
  return (
    <div className="excerpt">
      <strong>
        <FileText size={15} />
        {title}
      </strong>
      <p>{excerpt}</p>
      <small>
        {locator} · v{rev}
      </small>
    </div>
  )
}

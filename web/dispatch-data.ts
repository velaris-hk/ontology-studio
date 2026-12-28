import { language } from './i18n/locale.ts'
import type {
  Channel,
  Published,
  Message,
  Moment,
  DispatchEntry,
  DispatchRole,
  causes,
} from '../examples/dispatch.ts'
export type Ticket = {
  id: string
  alert: string
  number: string
  entry: Exclude<DispatchEntry, 'all'>
  title: string
  subject: string
  kind: keyof typeof causes
  node: string
  revision: number
  version: number
  handler: DispatchRole
  severity: string
  status: 'open' | 'working' | 'closed'
  org_version: number | null
  escalated: boolean
  blocked_reason: string | null
  tier: number
  total: number
  reminders: number
  created_at: string
  verified_at: string | null
  recovered_at: string | null
  remind_at: string | null
  escalate_at: string | null
}
export type Trail = {
  revision: number
  fresh: boolean
  events: {
    kind: Moment
    handler: DispatchRole
    severity: string
    created_at: string
    note: string
    agent: boolean
  }[]
}
export const labels = {
  queued: '待投递',
  sending: '发送中',
  sent: '已接收',
  failed: '投递失败',
  canceled: '已取消',
}
export type DispatchBoard = {
  tickets: Ticket[]
  policies: Published[]
  channels: Channel[]
  feeds: { id: string; title: string; node: string; demo: boolean }[]
  log: {
    id: string
    channel: string
    payload: Message
    attempts: number
    status: keyof typeof labels
    created_at: string
    receipt: string | null
    last_error: string | null
    due_at: string | null
    history: { attempt: number; message: string; at: string }[] | null
  }[]
}
export type Controls = {
  board: DispatchBoard
  busy: boolean
  save: (verb: string, body: object, success: string) => Promise<boolean>
  edit: (dirty: boolean) => void
  discard: () => boolean
}
export const stamp = (v: string) =>
  new Date(v).toLocaleString(language(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
export const serial = (t: Ticket) => 'WO-' + String(t.number).padStart(4, '0')

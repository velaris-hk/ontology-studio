export const channelNames = { feishu: '飞书群机器人', email: '电子邮件', webhook: 'Webhook' }
export const dispatchRoles: Record<string, string> = {
  logistics: '物流岗',
  care: '售后岗',
  finance: '财务岗',
  ops: '运营岗',
}
export const dispatchEntries = { all: '全部入口', native: '原生工作流', agent: 'Agent', local: '独立工作台' }
export const causes = { failure: '同步失败', timeout: '执行超时', expired: '数据过期', changed: '签发记录变更' }
export const moments = {
  opened: '新建工单',
  claimed: '接单',
  transferred: '转派',
  reminded: '超时催办',
  escalated: '超时升级',
  recovered: '来源恢复',
  verified: '重验通过',
  reopened: '再次异常',
  closed: '结单',
}
export type ChannelKind = keyof typeof channelNames
export type DispatchRole = string
export type DispatchEntry = keyof typeof dispatchEntries
export type Moment = keyof typeof moments
export type Channel = { id: string; kind: ChannelKind; title: string; enabled: boolean; demo: boolean }
export type Level = { handler: DispatchRole; severity: string; channels: string[] }
export type Policy = Level & {
  scope: string
  entry: DispatchEntry
  enabled: boolean
  kinds: (keyof typeof causes)[]
  events: Moment[]
  remind: number
  limit: number
  until: 'claim' | 'close'
  stages: (Level & { after: number })[]
  subject: string
}
export type Published = { id: string; config: Policy; version: number; author: string; published_at: string }
export type Message = {
  event: Moment | 'test'
  subject: string
  ticket: string
  node: string
  entry: DispatchEntry
  handler: DispatchRole
  severity: string
  count: number
  at: string
}
export function displayMessage(m: Message) {
  return [
    m.subject,
    m.event === 'test' ? '测试通知' : moments[m.event] + ' · ' + m.ticket,
    m.node + ' · ' + dispatchEntries[m.entry] + ' · ' + (dispatchRoles[m.handler] ?? m.handler),
    m.severity + ' · 关联 ' + m.count + ' 案',
    m.at,
  ].join('\n')
}
export function draftPolicy(scope: string, channels: string[]): Policy {
  return {
    scope,
    entry: 'all',
    enabled: true,
    kinds: ['failure', 'expired', 'timeout', 'changed'],
    events: ['opened', 'reminded', 'escalated', 'verified', 'closed'],
    subject: '验真来源异常',
    handler: 'logistics',
    severity: 'P2 重要',
    channels,
    remind: 900,
    limit: 2,
    until: 'claim',
    stages: [{ after: 1800, severity: 'P1 紧急', handler: 'ops', channels }],
  }
}

import { defaults } from './knowledge-trials.ts'
import { analyze, isRevision, revise, revisionActions } from './knowledge-governance.ts'
import { z } from 'zod'
import {
  categories,
  audiences,
  type Candidate,
  type Lesson,
  type Knowledge,
  type Audience,
} from '../examples/knowledge.ts'
import { includesOrder, restricted, type Profile } from '../examples/access.ts'
import { toolsFor } from '../examples/workspace.ts'
import { audit, type DB } from './db.ts'
import { ensure } from './shared.ts'
import { askModel, modelReady } from './model-gateway.ts'
import { assertSafe, fingerprint } from './implementation.ts'
import { discoveries, current, receipts, type Origin, type Identity } from './knowledge-signals.ts'
import type { Scope } from './workspace-data.ts'

const cursor = z.string().regex(/^[a-f0-9]{64}$/)
const audience = z
  .array(z.enum(['operator', 'manager', 'owner', 'reviewer', 'viewer']))
  .min(1)
  .max(5)
  .refine((a) => new Set(a).size === a.length)
const guidance = z.string().trim().min(6).max(500)
export const knowledgeActions = [
  ...revisionActions,
  z.strictObject({ action: z.literal('compose'), cursor, key: cursor }),
  z.strictObject({
    action: z.literal('submitKnowledge'),
    cursor,
    key: cursor,
    id: z.uuid(),
    category: z.enum(['definition', 'exception', 'habit', 'decision']),
    title: z.string().trim().min(2).max(80),
    guidance,
    evidence: z.string().trim().min(3).max(300),
    audience,
    days: z.number().int().min(1).max(365),
  }),
  z.strictObject({
    action: z.literal('reviewKnowledge'),
    cursor,
    id: z.uuid(),
    revision: z.number().int().positive(),
    step: z.enum(['approve', 'reject', 'withdraw']),
    note: z.string().trim().min(3).max(240),
  }),
] as const
type Command = z.infer<(typeof knowledgeActions)[number]>
export type Row = Pick<
  Lesson,
  'id' | 'category' | 'title' | 'guidance' | 'evidence' | 'revision' | 'audience' | 'note'
> & {
  slot: string
  scenario: string | null
  author: string
  origin: Origin
  policy: number
  state: 'published' | 'pending' | 'withdrawn' | 'rejected'
  valid_until: Date | null
  lifetime: number
  expired: boolean
}
export function canReadCase(p: Profile, scenario: string) {
  return includesOrder(p, scenario) && p.entries.includes('native') && p.entries.includes('agent')
}
function visible(p: Profile, r: Row) {
  return r.audience.includes(p.key as Audience) && (r.scenario ? canReadCase(p, r.scenario) : !restricted(p))
}

// Rank only the verified subset. Answers quote stored guidance, never model-authored alternatives.
export function matches(items: Lesson[], query: string, scope: Scope, focus?: string) {
  const q = query
    .toLowerCase()
    .replace(
      /帮我|请问|查看|查询|团队|企业知识|共享知识|企业记忆|处理经验|经验库|之前怎么|以往怎么|同类问题|复用经验|如何|怎么|哪些|是什么|处理|解决|请|[，。？！?\s]/g,
      '',
    )
  const selected = Object.entries(categories).find(([, label]) => q.includes(label))
  const term = selected ? q.replace(selected[1], '') : q
  const record = focus && scope.records.get(focus)
  const keys = [term, ...(record ? [record.code.toLowerCase(), record.title.toLowerCase()] : [])].filter(
    (k) => k.length >= 2,
  )
  return items
    .filter((i) => i.state === 'published' && (!selected || i.category === selected[0]))
    .map((i) => {
      const content = [i.title, i.guidance, i.evidence, i.scenario ?? ''].join(' ').toLowerCase()
      let score = 0
      for (const word of keys) {
        if (content.includes(word)) score += 20
        for (let j = 1; j < word.length; j++) if (content.includes(word.slice(j - 1, j + 1))) score++
      }
      return { id: i.id, score }
    })
    .filter((r) => r.score > 0 || (!keys.length && !!query))
    .sort((a, b) => b.score - a.score)
    .map((r) => r.id)
}
const asCandidate = ({ origin, slot, ...c }: Candidate & { origin: Origin; slot: string }) => c

export async function knowledge(
  tx: DB,
  who: Identity,
  p: Profile,
  v: Scope,
  actor: string,
  query: string,
  focus?: string,
  cmd?: Command,
): Promise<Knowledge | undefined> {
  const { space, issuer, member, policy } = who,
    tools = toolsFor(p)
  if (!tools.includes('recall')) {
    ensure(!cmd, '尚未开通企业知识', 403)
    return
  }
  const share = tools.includes('share'),
    curate = tools.includes('curate')
  const manage = curate || (p.key === 'owner' && share)
  const load = () => tx<
    Row[]
  >`select *, valid_until<=now() as expired from enterprise_lessons where space=${space} and issuer=${issuer}
   and (state in ('pending','published') or author=${member} or ${manage}) order by created_at desc,id`
  let stored = await load()
  const refs = stored.filter((r) => r.origin.type === 'case').flatMap((r) => r.origin.refs)
  const samples = share || refs.length ? await receipts(tx, space, refs) : []
  const signals = share ? await discoveries(tx, who, v, samples) : []
  const state = (r: Row): Lesson['state'] => {
    if (r.state === 'withdrawn' || r.state === 'rejected') return r.state
    if (r.expired) return 'expired'
    if ((r.state === 'pending' && r.policy !== policy) || !current(r.origin, r.scenario, v, samples))
      return 'outdated'
    return r.state
  }
  const canReview = (r: Row) => curate && r.author !== member && r.state === 'pending'
  const canWithdraw = (r: Row) =>
    (manage || (share && r.author === member)) && ['published', 'pending'].includes(r.state)
  if (cmd?.action === 'submitKnowledge' || cmd?.action === 'compose') {
    ensure(share, '当前身份不能提交经验', 403)
    const signal = signals.find((c) => c.key === cmd.key)
    ensure(signal, '建议或依据已更新，请重新查看')
    if (cmd.action === 'submitKnowledge') {
      const manual = signal.source === 'manual'
      ensure(
        manual || (signal.category === cmd.category && signal.evidence === cmd.evidence),
        '请重新核对建议和原始依据',
      )
      const slot = manual ? 'manual:' + fingerprint([cmd.category, cmd.title.toLowerCase()]) : signal.slot
      const old = stored.find((r) => r.id === cmd.id)
      if (old)
        ensure(
          old.author === member &&
            old.slot === slot &&
            old.title === cmd.title &&
            old.guidance === cmd.guidance &&
            old.evidence === cmd.evidence &&
            old.lifetime === cmd.days &&
            old.audience.join() === cmd.audience.join(),
          '提交内容已变化',
        )
      else {
        ensure(
          !stored.some((r) => r.slot === slot && state(r) === 'published'),
          '已有同一来源的有效知识，请先停用旧版',
        )
        const [created] =
          await tx`insert into enterprise_lessons(space,issuer,id,category,title,guidance,audience,origin,evidence,slot,scenario,policy,author,lifetime)
       values(${space},${issuer},${cmd.id},${cmd.category},${cmd.title},${cmd.guidance},${cmd.audience},${tx.json(signal.origin)},${cmd.evidence},${slot},${signal.scenario ?? null},${policy},${member},${cmd.days})
       on conflict do nothing returning id`
        ensure(created, '这条建议正在审核，请勿重复提交')
        await audit(tx, space, actor, '提交企业知识', cmd.id, { category: cmd.category })
      }
      stored = await load()
    }
  }
  if (cmd?.action === 'reviewKnowledge') {
    const r = stored.find((r) => r.id === cmd.id)
    ensure(
      r && (cmd.step === 'withdraw' ? canWithdraw(r) : canReview(r)),
      '没有可办理的知识建议，请核对身份',
      403,
    )
    ensure(r.revision === cmd.revision, '建议已变化，请刷新')
    if (cmd.step === 'approve') ensure(state(r) === 'pending', '来源或权限发生变化，请退回后重新提交')
    const next = cmd.step === 'approve' ? 'published' : cmd.step === 'reject' ? 'rejected' : 'withdrawn'
    const [updated] = await tx`update enterprise_lessons set state=${next},revision=revision+1,note=${cmd.note},
     reviewer=case when ${next}='withdrawn' then reviewer else ${member} end,
     reviewed_at=case when ${next}='withdrawn' then reviewed_at else now() end,
     valid_until=case when ${next}='published' then now()+lifetime*interval '1 day' else valid_until end
     where space=${space} and issuer=${issuer} and id=${r.id} and revision=${r.revision} returning id`
    ensure(updated, '处理状态已变化')
    if (next === 'published')
      await tx`insert into lesson_editions
      select space,issuer,id,revision,1,guidance,author,reviewer,note,reviewed_at,valid_until
      from enterprise_lessons where space=${space} and issuer=${issuer} and id=${cmd.id}`
    if (next === 'withdrawn') {
      await tx`update lesson_trials set state='withdrawn',ended_at=now() where space=${space} and issuer=${issuer} and lesson_id=${cmd.id} and state='running'`
      await tx`update trial_decisions set state='cancelled',reviewer=${member},note='原知识已停用',decided_at=now() where space=${space} and issuer=${issuer} and lesson_id=${cmd.id} and state='pending'`
      await tx`update lesson_changes set state='cancelled',reviewer=${member},note='原知识已停用',decided_at=now() where space=${space} and issuer=${issuer} and lesson_id=${cmd.id} and state='pending'`
    }
    await audit(
      tx,
      space,
      actor,
      { approve: '确认共享知识', reject: '退回知识建议', withdraw: '停用企业知识' }[cmd.step],
      cmd.id,
      { revision: cmd.revision + 1 },
    )
    stored = await load()
  }
  const context = () => ({
    who,
    profile: p,
    actor,
    rows: stored,
    valid: (r: Row) => current(r.origin, r.scenario, v, samples),
  })
  if (cmd && isRevision(cmd) && cmd.action !== 'previewImpact' && cmd.action !== 'refineRevision') {
    await revise(tx, context(), cmd)
    stored = await load()
  }
  const items: Lesson[] = (await defaults(tx, who, stored)).flatMap((r) => {
    const phase = state(r)
    const mine = r.author === member
    // Review access is not a permanent grant to read a publication outside one's audience.
    const ownReceipt = phase === 'published' && !visible(p, r) && mine && share
    if (
      phase === 'published'
        ? !visible(p, r) && !ownReceipt
        : !((r.state === 'pending' && (canReview(r) || (mine && share))) || (mine && share && !restricted(p)))
    )
      return []
    if (phase !== 'published' && restricted(p)) return []
    const invalid = phase === 'outdated' || phase === 'expired'
    return [
      {
        id: r.id,
        category: r.category,
        title: r.title,
        guidance: invalid || ownReceipt ? '' : r.guidance,
        evidence: ownReceipt
          ? '仅列出提交记录，当前身份不在复用范围。'
          : invalid
            ? '原依据或有效期已变化，请重新核对。'
            : r.evidence,
        scenario: r.scenario ?? undefined,
        revision: r.revision,
        audience: r.audience,
        state: ownReceipt ? 'submitted' : phase,
        note: phase === 'published' ? '' : r.note,
        days: r.lifetime,
        until: r.valid_until?.toISOString(),
        canReview: canReview(r),
        canWithdraw: canWithdraw(r),
        withdrawalRevision: canWithdraw(r) ? stored.find((item) => item.id === r.id)?.revision : undefined,
        mine,
      },
    ]
  })
  const candidates = signals
    .filter(
      (c) => !stored.some((r) => r.slot === c.slot && (r.state === 'pending' || state(r) === 'published')),
    )
    .map(asCandidate)
  return {
    governance: await analyze(tx, context(), cmd?.action === 'previewImpact' ? cmd : undefined),
    items,
    candidates,
    matched: matches(items, query, v, focus),
    pending: items.filter((r) => r.canReview).length,
    ai: modelReady(),
  }
}

// The provider receives fixed activity descriptions only. It cannot see evidence, questions or order data.
export async function compose(candidate: Candidate, send: typeof fetch) {
  const task = {
    case: '两个入口均有已签收的补证、审核和后续重算记录。提醒先核对原案、独立审核再复核重算。',
    field: '已有已发布的字段依据。提醒核对出处、位置和生效时间。',
    relationship: '已有人审核的关联决定。提醒维护人员调整前先核对关系两端和依据。',
    pattern: '反复执行同类维护操作。给出保留可追溯依据的做法。',
    manual: '',
  }[candidate.source]
  ensure(task, '手写经验请直接填写')
  // Match only a fixed vocabulary locally. Never interpolate source or user text in the prompt.
  const themes = [
    [/运单|退回包裹|退货物流|承运商/, '物流凭证与退货记录匹配'],
    [/支付渠道|到账|退款号|回执/, '退款到账与支付凭证核对'],
    [/成本|分摊|经营贡献/, '成本分摊与经营贡献复核'],
    [/车间|设备|交接/, '设备所在位置与交接资料'],
    [/必填/, '必填字段'],
    [/重复|已有的关联/, '避免重复关联'],
    [/原始依据|原文位置/, '材料来源与时效'],
    [/缺失关联/, '关联完整性'],
  ] as const
  const topic =
    themes.find(([match]) => match.test(candidate.title + ' ' + candidate.guidance))?.[1] ?? '业务数据维护'
  const { value } = await askModel(
    '用简体中文给业务维护人写一句具体的补充建议，指出需要留意的一个容易遗漏的核对点。不要复述已有步骤或编造事实、编号、金额、权限或规则。仅返回 JSON，字段 advice。',
    task + ' 核对主题是' + topic + '。',
    z.strictObject({ advice: z.string().trim().min(5).max(140) }),
    send,
  )
  assertSafe(value)
  return {
    key: candidate.key,
    title: candidate.title,
    guidance: (candidate.guidance + ' ' + value.advice).slice(0, 500),
  }
}

import { z } from 'zod'
import { can, restricted, type Profile } from '../examples/access.ts'
import { toolsFor } from '../examples/workspace.ts'
import { concept, type Batch, type Learning } from '../examples/learning.ts'
import type { Asset, Translation } from '../examples/semantics.ts'
import type { Knowledge } from '../examples/knowledge.ts'
import type { DB } from './db.ts'
import { installed, validFile } from './modeling.ts'
import { issues } from './term-discovery.ts'
import { report, replay } from './term-impact.ts'
import type { Identity } from './knowledge-signals.ts'
import { ensure } from './shared.ts'
import type { Scope } from './workspace-data.ts'
import type { Recall } from './workspace-query.ts'
import { fingerprint } from './implementation.ts'

const cursor = z.string().regex(/^[a-f0-9]{64}$/)
const labels = {
  cursor,
  id: z.uuid(),
  expected: z.array(z.string().max(160)).max(32),
  relevant: z.array(z.uuid()).max(32),
}
export const feedbackAction = z.strictObject({
  action: z.literal('rateLookup'),
  ...labels,
  contribute: z.boolean(),
})
export const learningActions = [
  z.strictObject({ action: z.literal('learning'), cursor }),
  z.strictObject({
    action: z.literal('discoverTerms'),
    cursor,
    files: z.array(validFile).max(6),
    history: z.boolean(),
    model: z.boolean(),
  }),
  z.strictObject({ action: z.literal('discardTerms'), cursor, batch: z.uuid() }),
  z.strictObject({ action: z.literal('enrichTerm'), cursor, candidate: z.uuid() }),
  z.strictObject({
    action: z.literal('labelQuery'),
    ...labels,
  }),
] as const
type Command = z.infer<(typeof learningActions)[number]>
export function learningCommand(x: { action: string }): x is Command {
  return learningActions.some((s) => s.shape.action.value === x.action)
}

export function permissions(p: Profile) {
  const tools = toolsFor(p)
  const allowed = tools.includes('records') && !restricted(p)
  const editor = allowed && p.key === 'owner' && can(p, 'model') && can(p, 'publish')
  const reviewer = allowed && p.key === 'reviewer' && can(p, 'check') && tools.includes('review')
  return { editor, reviewer, canLearn: (editor || reviewer) && tools.includes('govern') }
}

export function newConcept(id: string, label: string, editable: boolean) {
  return concept(id, label, fingerprint(['concept', id]), editable)
}

export function learningDesk(
  tx: DB,
  who: Identity,
  p: Profile,
  assets: Asset[],
  turns: Recall[],
  v: Scope,
  memory?: Knowledge,
) {
  const log = report(tx, who)
  const { editor, canLearn } = permissions(p)
  async function open(cmd?: Command, scan?: Batch): Promise<Learning> {
    ensure(canLearn, '当前身份未获此操作权限', 403)
    if (cmd?.action === 'labelQuery') await log.label(turns, assets, cmd.id, cmd.expected, cmd.relevant)
    if (cmd?.action === 'discoverTerms' || cmd?.action === 'enrichTerm' || cmd?.action === 'discardTerms') {
      ensure(editor, '当前身份未获此操作权限', 403)
      if (cmd.action === 'enrichTerm') {
        const batch = await log.latest()
        ensure(
          batch?.items.some((c) => c.id === cmd.candidate),
          '候选批次已变化，请重新打开术语治理',
        )
      }
      if (scan) {
        for (const c of scan.items) c.newStamp = newConcept('concept:' + c.id, c.words[0], true).stamp
        await log.save(scan)
      }
      if (cmd.action === 'discardTerms') {
        ensure((await log.latest())?.id === cmd.batch, '候选批次已变化，请重新打开术语治理')
        await log.discard()
      }
    }
    return {
      editor,
      modelAvailable: installed().deep,
      issues: issues(assets),
      batch: editor ? await log.latest() : undefined,
      samples: await log.samples(turns, assets),
      ...(await log.trends()),
    }
  }
  async function assess(cmd: {
    target: string
    stamp: string
    version: number
    text: Translation
    candidate?: string
  }) {
    let a = assets.find((a) => a.id === cmd.target)
    const c = cmd.candidate ? (await log.latest())?.items.find((i) => i.id === cmd.candidate) : undefined
    if (cmd.candidate) {
      ensure(editor && canLearn, '当前身份未获此操作权限', 403)
      ensure(c, '候选批次已变化，请重新打开术语治理')
      if (!a && cmd.target === 'concept:' + c.id) {
        ensure(!c.targets.length, '请复用已有资产，避免重复创建术语')
        a = newConcept(cmd.target, cmd.text.zh.name, true)
      }
    }
    ensure(a?.editable, '当前身份无法维护这个术语', 403)
    ensure(a.stamp === cmd.stamp && a.version === cmd.version, '业务定义或术语版本已变化，请刷新')
    const result = replay(assets, a, cmd.text, v, memory, turns, await log.samples(turns, assets), c)
    return { a, ...result }
  }
  return { open, assess }
}

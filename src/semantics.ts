import { z } from 'zod'
import { learningDesk, learningActions, learningCommand, newConcept, permissions } from './term-learning.ts'
import { collisions } from './term-impact.ts'
import type { Assessment, Batch } from '../examples/learning.ts'
import type { Recall } from './workspace-query.ts'
import { isDeepStrictEqual } from 'node:util'
import { can, restricted, type Profile } from '../examples/access.ts'
import {
  normalize,
  phrases,
  resolveTerms,
  type Translation,
  type Asset,
  type AssetKind,
  type Terms,
} from '../examples/semantics.ts'
import type { Knowledge } from '../examples/knowledge.ts'
import { toolsFor } from '../examples/workspace.ts'
import { solutionTerms } from '../solutions/terminology.ts'
import { audit, type DB } from './db.ts'
import { fingerprint } from './implementation.ts'
import type { Identity } from './knowledge-signals.ts'
import type { Spec } from './rulebook.ts'
import { ensure, type Model } from './shared.ts'
import type { Scope } from './workspace-data.ts'

const stamp = z.string().regex(/^[a-f0-9]{64}$/)
const word = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{C}]+$/u)
const wording = z
  .strictObject({
    name: word,
    definition: z
      .string()
      .trim()
      .min(2)
      .max(600)
      .regex(/^[^\p{C}]+$/u),
    aliases: z.array(word).max(16),
    terms: z.array(word).max(16),
  })
  .refine((w) => {
    const forms = [w.name, ...w.aliases, ...w.terms].map(normalize)
    return forms.every((s) => /[\p{L}\p{N}]/u.test(s)) && forms.length === new Set(forms).size
  })
const text = z
  .strictObject({ zh: wording, en: wording })
  .refine((t) => !/\p{Script=Han}/u.test(JSON.stringify(t.en)))
const proposed = {
  cursor: stamp,
  target: z.string().max(160),
  stamp,
  version: z.number().int().nonnegative(),
  text,
  candidate: z.uuid().optional(),
}
export const termActions = [
  ...learningActions,
  z.strictObject({ action: z.literal('previewTerm'), ...proposed }),
  z.strictObject({ action: z.literal('submitTerm'), ...proposed, id: z.uuid(), impact: stamp.optional() }),
  z.strictObject({
    action: z.literal('decideTerm'),
    cursor: stamp,
    id: z.uuid(),
    decision: z.enum(['published', 'returned', 'withdrawn']),
    note: z.string().trim().min(3).max(240),
  }),
] as const
type Command = z.infer<(typeof termActions)[number]>
type Row = {
  id: string
  target: string
  stamp: string
  base: number
  policy: number
  wording: Translation
  assessment: Assessment | null
  author: string
  state: string
  note: string
  decided_by: string | null
}

function catalog(p: Profile, model: Model, program: Spec[], memory?: Knowledge, visible?: Set<string>) {
  const assets: Asset[] = []
  const tools = toolsFor(p)
  const edit = p.key === 'owner' && !restricted(p) && can(p, 'model') && can(p, 'publish')
  const defaults = solutionTerms(model)
  const add = (kind: AssetKind, key: string, label: string, source: unknown, context?: string) => {
    const id = kind + ':' + key
    const editable =
      edit && (kind !== 'rule' || can(p, 'rule')) && (kind !== 'knowledge' || tools.includes('share'))
    assets.push({
      id,
      kind,
      key,
      label,
      context,
      editable,
      version: 0,
      stamp: fingerprint([id, label, source]),
      text: defaults(id, label),
    })
  }
  if (tools.includes('records')) {
    const seen = (key: string) => !visible || visible.has(key)
    for (const t of model.types.filter((t) => seen(t.key))) {
      add(
        'type',
        t.key,
        t.label,
        t.fields.map((f) => [f.key, f.type, f.required]),
      )
      for (const f of t.fields)
        add('field', t.key + '.' + f.key, f.label, [f.type, f.required], t.key + ' · ' + f.type)
    }
    for (const l of model.links)
      if (seen(l.from) && seen(l.to)) add('link', l.key, l.label, [l.from, l.to], l.from + ' → ' + l.to)
  }
  if (!restricted(p) && p.menus.includes('rules') && ['owner', 'reviewer'].includes(p.key)) {
    for (const r of model.rules ?? []) add('policy', r.key, r.label, r, r.statement)
    for (const r of program) add('rule', r.step, r.label, r, r.expression)
  }
  for (const k of memory?.items ?? [])
    if (k.state === 'published') {
      add('knowledge', k.id, k.title, [k.revision, k.guidance, k.audience])
      if (!k.audience.includes('reviewer')) assets.at(-1)!.editable = false
    }
  return assets
}

async function publications(db: DB, space: string, issuer: string, assets: Asset[], p?: Profile) {
  const records = await db<Row[]>`select distinct on(target) * from studio_terms
    where space=${space} and issuer=${issuer} and state='published' order by target,base desc`
  const byId = new Map(records.map((r) => [r.target, r]))
  if (p && !restricted(p) && toolsFor(p).includes('records'))
    for (const r of records) {
      if (r.target.startsWith('concept:'))
        assets.push(newConcept(r.target, r.wording.zh.name, permissions(p).editor))
    }
  for (const a of assets) {
    const row = byId.get(a.id)
    if (!row) continue
    a.version = row.base + 1
    if (a.stamp === row.stamp) a.text = row.wording
    else {
      a.stale = true
      a.text = undefined
    }
  }
}

export async function currentCatalog(
  tx: DB,
  space: string,
  issuer: string,
  p: Profile,
  v: { model: Model; rev: number; rows: { kind: string }[] },
  memory?: Knowledge,
) {
  const [live] =
    p.menus.includes('rules') && !restricted(p) && ['owner', 'reviewer'].includes(p.key)
      ? await tx`select program,model_rev,rev from rule_versions where space=${space} and state='published' order by rev desc limit 1`
      : []
  const rule = live?.model_rev === v.rev ? live : undefined
  const assets = catalog(
    p,
    v.model,
    rule?.program ?? [],
    memory,
    restricted(p) ? new Set(v.rows.map((r) => r.kind)) : undefined,
  )
  await publications(tx, space, issuer, assets, p)
  return { assets, revision: rule?.rev as number | undefined }
}

// Keep the original published model intact for editing, hashing and submission.
export async function displayTerms(
  tx: DB,
  space: string,
  issuer: string,
  p: Profile,
  v: { model: Model; rev: number; rows: { kind: string }[] },
) {
  if (!toolsFor(p).includes('records')) return
  const { assets, revision } = await currentCatalog(tx, space, issuer, p, v)
  const labels = Object.fromEntries(
    assets.flatMap((a) =>
      a.text ? [[a.id, { zh: a.text.zh.name, en: a.text.en.name, forms: phrases(a) }] as const] : [],
    ),
  )
  return { labels, revision }
}

// Called only inside the workspace lock, after checking the current profile and the knowledge audience.
export async function terminology(
  tx: DB,
  who: Identity,
  p: Profile,
  v: Scope,
  actor: string,
  memory?: Knowledge,
  cmd?: Command,
  turns: Recall[] = [],
  scan?: Batch,
): Promise<Terms> {
  const { space, issuer, member, policy } = who
  const { assets } = await currentCatalog(tx, space, issuer, p, v, memory)
  const { editor, reviewer: review, canLearn } = permissions(p)
  const board = learningDesk(tx, who, p, assets, turns, v, memory)
  const terms: Terms = { assets, canLearn }
  if (cmd && learningCommand(cmd)) {
    terms.learning = await board.open(cmd, scan)
  }
  if (cmd?.action === 'previewTerm') {
    const { preview, collisions } = await board.assess(cmd)
    terms.learning = { ...(await board.open()), preview, collisions }
  }
  const byId = new Map(assets.map((a) => [a.id, a]))
  function current(r: Row, a: Asset) {
    return r.stamp === a.stamp && r.base === a.version && r.policy === policy
  }
  if (cmd && (cmd.action === 'submitTerm' || cmd.action === 'decideTerm')) {
    const [row] = await tx<
      Row[]
    >`select * from studio_terms where space=${space} and issuer=${issuer} and id=${cmd.id} for update`
    if (cmd.action === 'submitTerm') {
      if (row) {
        ensure(
          editor && (byId.get(cmd.target)?.editable || row.target.startsWith('concept:')),
          '当前身份无法维护这个术语',
          403,
        )
        ensure(
          row.author === member &&
            row.target === cmd.target &&
            row.stamp === cmd.stamp &&
            row.base === cmd.version &&
            row.assessment?.candidate === cmd.candidate &&
            (!cmd.impact || cmd.impact === row.assessment?.digest) &&
            isDeepStrictEqual(row.wording, cmd.text),
          '同一请求不能更换术语内容',
        )
      } else {
        const { a, preview } = await board.assess(cmd)
        if (cmd.candidate || cmd.impact) ensure(cmd.impact === preview.digest, '回放依据已变化，请重新回放')
        if (cmd.candidate) ensure(!preview.collisions, '新增词义和现有资产冲突，请调整后重试')
        ensure(!isDeepStrictEqual(a.text, cmd.text), '请先修改术语内容')
        const [created] =
          await tx`insert into studio_terms(space,issuer,id,target,base,stamp,policy,wording,author,assessment)
          values(${space},${issuer},${cmd.id},${a.id},${a.version},${a.stamp},${policy},${tx.json(cmd.text)},${member},${tx.json(preview)})
          on conflict do nothing returning id`
        ensure(created, '该术语已有待审核的修改')
        await audit(tx, space, actor, '术语送审', a.id, { request: cmd.id, from: a.version })
      }
    } else {
      let a = row && byId.get(row.target)
      if (row && !a && row.target.startsWith('concept:') && (review || (editor && row.author === member))) {
        a = newConcept(row.target, row.wording.zh.name, editor)
        if (cmd.decision === 'published') assets.push(a)
      }
      ensure(row && a, '当前工作区没有这条可见的术语申请', 404)
      ensure(
        cmd.decision === 'withdrawn' ? row.author === member && a.editable : review && row.author !== member,
        '请由另一位有权限的审核人处理',
        403,
      )
      if (row.state !== 'pending')
        ensure(
          row.state === cmd.decision && row.decided_by === member && row.note === cmd.note,
          '术语审核已经结束',
        )
      else {
        if (cmd.decision === 'published') {
          ensure(current(row, a), '业务定义、权限或术语版本已变化，请退回重提')
          if (row.assessment?.candidate) {
            ensure(canLearn, '当前身份未获此操作权限', 403)
            ensure(!collisions(assets, a, row.wording).length, '新增词义和现有资产冲突，请调整后重试')
          }
        }
        const [done] =
          await tx`update studio_terms set state=${cmd.decision},decided_by=${member},note=${cmd.note},decided_at=now()
          where space=${space} and issuer=${issuer} and id=${cmd.id} and state='pending' returning id`
        ensure(done, '术语审核已经结束')
        await audit(tx, space, actor, '术语审核', a.id, { request: cmd.id, decision: cmd.decision })
        if (cmd.decision === 'published') {
          a.text = row.wording
          if (a.kind === 'concept') a.label = row.wording.zh.name
          a.version++
          a.stale = false
        }
      }
    }
  }
  if (review || editor) {
    const recent = await tx<
      Row[]
    >`select distinct on(target) * from studio_terms where space=${space} and issuer=${issuer}
      order by target,created_at desc,id`
    for (const r of recent) {
      let a = byId.get(r.target)
      if (!a && r.state === 'pending' && r.target.startsWith('concept:') && (review || r.author === member)) {
        a = newConcept(r.target, r.wording.zh.name, editor)
        assets.push(a)
      }
      if (!a) continue
      const mine = r.author === member && a.editable
      if (r.state === 'returned' && mine) a.returned = r.note
      if (r.state === 'pending' && (review || mine))
        a.pending = {
          id: r.id,
          text: r.wording,
          assessment: canLearn ? (r.assessment ?? undefined) : undefined,
          mine,
          canReview: review && r.author !== member,
          stale:
            !current(r, a) ||
            !!(r.assessment?.candidate && (!canLearn || collisions(assets, a, r.wording).length)),
        }
    }
  }
  return terms
}

// Pass only canonical references for terms the user actually mentioned. No source data,
// definitions, alias lists or enterprise lessons are forwarded to the configuration model.
export async function configTerms(
  db: DB,
  space: string,
  issuer: string,
  p: Profile,
  model: Model,
  program: Spec[],
  question: string,
) {
  const assets = catalog(p, model, program)
  await publications(db, space, issuer, assets)
  const match = resolveTerms(assets, question)
  const linked = assets.filter((a) => match.ids.includes(a.id) && a.text)
  if (!linked.length) return
  return { ids: linked.map((a) => a.id), ambiguous: match.ambiguous }
}

// Check generated asset names on the server. A translated label cannot silently create a second
// object, field in the same object, directed link between the same types, or executable rule.
export async function verifyNewNames(
  tx: DB,
  space: string,
  issuer: string,
  p: Profile,
  model: Model,
  program: Spec[],
  input: import('./config-language.ts').Intent,
) {
  if (!input.types.length && !input.links.length && !input.rules.length) return
  const assets = catalog(p, model, program)
  await publications(tx, space, issuer, assets, p)
  const conflict = (
    kind: AssetKind,
    key: string,
    name: string,
    applies: (a: Asset) => boolean = () => true,
  ) => {
    const found = assets.find(
      (a) => a.kind === kind && a.key !== key && a.text && applies(a) && phrases(a).includes(normalize(name)),
    )
    ensure(!found, '该名称已有对应资产，请复用原标识 · ' + found?.id, 409)
  }
  for (const t of input.types) {
    if (!model.types.some((o) => o.key === t.key)) conflict('type', t.key, t.label)
    for (const f of t.fields)
      conflict('field', t.key + '.' + f.key, f.label, (a) => a.key.startsWith(t.key + '.'))
  }
  for (const l of input.links)
    conflict('link', l.key, l.label, (a) =>
      model.links.some(
        (existing) => existing.key === a.key && existing.from === l.from && existing.to === l.to,
      ),
    )
  for (const r of input.rules) conflict('rule', r.step, r.label)
}

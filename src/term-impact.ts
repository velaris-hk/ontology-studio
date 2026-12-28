import { covers, topic, type Change, type Exposure } from '../examples/semantic-trial.ts'
import { signals, topicHash } from './semantic-signals.ts'
import { randomUUID } from 'node:crypto'
import {
  governanceQuestion,
  aliasRequest,
  mentions,
  phrases,
  resolveTerms,
  termLookup,
  type Asset,
  type Translation,
} from '../examples/semantics.ts'
import type { Assessment, Counts, Sample, Candidate, Batch } from '../examples/learning.ts'
import type { Knowledge } from '../examples/knowledge.ts'
import type { DB } from './db.ts'
import type { Identity } from './knowledge-signals.ts'
import { matches } from './knowledge.ts'
import { fingerprint } from './implementation.ts'
import { ensure } from './shared.ts'
import type { Scope } from './workspace-data.ts'
import type { Recall } from './workspace-query.ts'

export const entry = (q: string) => governanceQuestion(q) || /^(业务术语表|Business glossary)$/i.test(q.trim())
export function queryTerms(assets: Asset[], turn: Recall, memory?: Knowledge, route?: Change) {
  const q = turn.question
  const override =
    route &&
    ['records', 'memory', 'knowledge'].includes(turn.intent.type) &&
    covers(route, q) &&
    assets.some((a) => a.id === route.target)
  const match = override
    ? { ids: [route.target], ambiguous: false }
    : resolveTerms(assets, aliasRequest(q)?.subject ?? q)
  const open =
    (!!override && turn.intent.type === 'records' && !/records?|记录|清单/i.test(q)) ||
    termLookup(assets, q) ||
    (match.ambiguous && ['suggest', 'knowledge', 'records', 'memory'].includes(turn.intent.type))
  if (memory && match.ids.length) {
    if (match.ambiguous) memory.matched = []
    else recallTerms(memory, assets, match.ids, turn.intent.type === 'memory' || open)
  }
  if (override && memory) {
    const visible = route.articles.filter((id) =>
      memory.items.some((i) => i.id === id && i.state === 'published'),
    )
    memory.matched = [...new Set([...visible, ...memory.matched])]
  }
  return { match, open }
}

export function recallTerms(memory: Knowledge, assets: Asset[], ids: string[], primary: boolean) {
  const targets = assets.filter((a) => ids.includes(a.id))
  const vocabulary = targets
    .filter((a) => a.kind !== 'knowledge')
    .flatMap((a) => phrases(a).filter((w) => w.length >= 2))
  const matches = memory.items
    .filter(
      (i) =>
        i.state === 'published' &&
        (ids.includes('knowledge:' + i.id) ||
          mentions([i.title, i.guidance, i.evidence].join(' '), vocabulary)),
    )
    .map((i) => i.id)
  memory.matched = [...new Set([...matches, ...(primary ? [] : memory.matched)])]
}

export function empty(): Counts {
  return { total: 0, resolved: 0, ambiguous: 0, labeled: 0, correct: 0, relevant: 0, retrieved: 0 }
}
type Outcome = Omit<Sample, 'id' | 'question'>
export function score(c: Counts, r: Outcome) {
  c.total++
  if (r.ambiguous) c.ambiguous++
  else if (r.predicted.length) c.resolved++
  if (r.expected) {
    c.labeled++
    if (
      !r.ambiguous &&
      r.predicted.length === r.expected.length &&
      r.expected.every((x) => r.predicted.includes(x))
    )
      c.correct++
  }
  if (r.relevant) {
    c.relevant += r.relevant.length
    c.retrieved += r.relevant.filter((x) => r.recalled.includes(x)).length
  }
}

export function report(tx: DB, who: Identity) {
  const { space, issuer, member, profile, policy } = who
  const principal = tx`space=${space} and issuer=${issuer} and member=${member} and profile=${profile}`
  const scope = tx`${principal} and policy=${policy}`
  return {
    async observe(turn: Recall, r: Outcome, exposure?: Exposure) {
      if (entry(turn.question)) return
      const id = randomUUID()
      turn.observation = id
      const phrase = ['records', 'memory', 'knowledge'].includes(turn.intent.type)
        ? topic(turn.question)
        : undefined
      const language =
        phrase && /\p{Script=Han}/u.test(phrase) ? 'zh' : phrase && /[a-z]/i.test(phrase) ? 'en' : 'other'
      const hash = phrase ? topicHash(who, phrase) : null
      const [recent] = hash
        ? await tx`select id from term_observations where ${scope} and topic_hash=${hash}
        and observed_at>=now()-interval '30 minutes' limit 1`
        : []
      const searched = turn.intent.type === 'memory'
      await tx`insert into term_observations(space,issuer,member,profile,policy,id,predicted,ambiguous,recalled,language,topic_hash,followup,searched,trial,arm,alternative,edition)
        values(${space},${issuer},${member},${profile},${policy},${id},${r.predicted},${r.ambiguous},${r.recalled},${language},${hash},${!!recent},${searched},
        ${exposure?.trial ?? null},${exposure?.arm ?? null},${exposure ? tx.json(exposure.alternative) : null},
        (select count(*) from studio_terms where space=${space} and issuer=${issuer} and state='published'))`
      await tx`delete from term_observations where space=${space} and issuer=${issuer} and observed_at<now()-interval '30 days'`
      return phrase ? signals({ ...r, followup: !!recent, searched }) : []
    },
    async forget() {
      await tx`delete from term_observations where ${principal}`
      await tx`delete from term_discovery where ${principal}`
    },
    async save(batch: Batch) {
      await tx`insert into term_discovery(space,issuer,member,profile,policy,batch)
        values(${space},${issuer},${member},${profile},${policy},${tx.json(batch)})
        on conflict(space,issuer,member,profile,policy) do update set batch=excluded.batch,created_at=now()`
    },
    async discard() {
      await tx`delete from term_discovery where ${scope}`
    },
    async latest(): Promise<Batch | undefined> {
      const [row] = await tx`select batch from term_discovery where ${scope}`
      return row?.batch
    },
    async label(
      turns: Recall[],
      assets: Asset[],
      id: string,
      expected: string[],
      relevant: string[],
      contribution?: string,
    ) {
      ensure(
        turns.some((t) => t.observation === id),
        '提问已不在当前对话中，请刷新',
        404,
      )
      ensure(
        expected.every((e) => assets.some((a) => a.id === e)) &&
          relevant.every((k) => assets.some((a) => a.id === 'knowledge:' + k)),
        '请在当前权限内选择预期结果',
        403,
      )
      const [row] =
        await tx`update term_observations set expected=${[...new Set(expected)]},relevant=${[...new Set(relevant)]},contributed_phrase=${contribution ?? null}
        where ${scope} and id=${id} and observed_at>=now()-interval '30 days' returning id`
      ensure(row, '提问已不在当前对话中，请刷新', 404)
    },
    async samples(turns: Recall[], assets: Asset[]) {
      const ids = turns.flatMap((t) => (t.observation ? [t.observation] : []))
      if (!ids.length) return []
      const rows = await tx<
        (Outcome & { id: string })[]
      >`select id,predicted,ambiguous,recalled,expected,relevant,followup,searched,topic_hash is not null as eligible,contributed_phrase is not null as contributed from term_observations
        where ${scope} and id=any(${ids}::uuid[]) and observed_at>=now()-interval '30 days'`
      const visible = new Set(assets.map((a) => a.id))
      return turns.flatMap((t) => {
        const r = rows.find((o) => o.id === t.observation)
        if (
          !r ||
          [
            ...r.predicted,
            ...(r.expected ?? []),
            ...[...r.recalled, ...(r.relevant ?? [])].map((k) => 'knowledge:' + k),
          ].some((id) => !visible.has(id))
        )
          return []
        return [
          { ...r, question: t.question, expected: r.expected ?? undefined, relevant: r.relevant ?? undefined },
        ]
      })
    },
    async trends() {
      // The dashboard receives counts only. Never expose another member's questions, judgments or IDs.
      const rows = await tx<
        (Outcome & { edition: number })[]
      >`select edition,predicted,ambiguous,recalled,expected,relevant from term_observations
        where space=${space} and issuer=${issuer} and policy=${policy} and observed_at>=now()-interval '30 days'
        order by observed_at desc,id limit 1000`
      const metrics = empty(),
        editions = new Map<number, Counts>()
      for (const r of rows) {
        const c = editions.get(r.edition) ?? empty()
        score(c, r)
        score(metrics, r)
        editions.set(r.edition, c)
      }
      const trend = [...editions].slice(0, 6).map(([edition, counts]) => ({ edition, counts }))
      return { metrics, trend }
    },
  }
}

// Newly introduced ambiguity requires changing the learned draft. Existing homonyms stay intact.
export function collisions(assets: Asset[], a: Asset, text: Translation) {
  const old = a.version || a.kind !== 'concept' ? phrases(a) : []
  const names = phrases({ ...a, label: text.zh.name, text }).filter((n) => !old.includes(n))
  const others = assets.filter((x) => x.id !== a.id)
  return [
    ...new Set(
      names.flatMap((n) => {
        const result = resolveTerms(others, n)
        return result.ids.filter((id) => {
          const x = others.find((t) => t.id === id)!
          return (
            phrases(x).includes(n) ||
            resolveTerms([x, { ...a, text }], n).ambiguous ||
            (x.kind !== 'concept' && x.kind !== 'knowledge' && x.key.toLowerCase() === n)
          )
        })
      }),
    ),
  ]
}

export function catalogStamp(assets: Asset[]) {
  return fingerprint(
    assets.map((a) => [a.id, a.version, a.stamp]).sort(([a], [b]) => String(a).localeCompare(String(b))),
  )
}

export function replay(
  assets: Asset[],
  a: Asset,
  text: Translation | undefined,
  v: Scope,
  memory: Knowledge | undefined,
  turns: Recall[],
  samples: Sample[],
  candidate?: Candidate,
  adjustment?: Change,
  active: Change[] = [],
) {
  const next = [
    ...assets.filter((x) => x.id !== a.id),
    { ...a, text, label: a.kind === 'concept' && text ? text.zh.name : a.label },
  ]
  const conflicts = adjustment || !text ? [] : collisions(assets, a, text)
  const result: Assessment = {
    before: empty(),
    after: empty(),
    changed: 0,
    gained: 0,
    lost: 0,
    addedArticles: 0,
    lostArticles: 0,
    collisions: conflicts.length,
    conflicting: candidate?.conflicting ?? false,
    ai: candidate?.ai ?? false,
    candidate: candidate?.id,
    sources: [...new Set(candidate?.sources.map((s) => s.kind))],
    digest: '',
  }
  for (const turn of turns.filter((t) => !entry(t.question))) {
    const truth = samples.find((s) => s.id === turn.observation)
    const run = (catalog: Asset[], c: Counts, route?: Change) => {
      const view = memory && { ...memory, matched: matches(memory.items, turn.question, v, turn.focus) }
      const { match } = queryTerms(catalog, turn, view, route)
      const recalled = view?.matched ?? []
      score(c, {
        predicted: match.ids,
        ambiguous: match.ambiguous,
        recalled,
        expected: truth?.expected,
        relevant: truth?.relevant,
      })
      return { ids: match.ids.sort(), ambiguous: match.ambiguous, knowledge: recalled.toSorted() }
    }
    const current = active.find((plan) => covers(plan, turn.question))
    const before = run(assets, result.before, current),
      after = run(adjustment ? assets : next, result.after, current ?? adjustment)
    if (adjustment && truth) {
      const right = (o: typeof before) =>
        truth.expected &&
        !o.ambiguous &&
        truth.expected.length === o.ids.length &&
        truth.expected.every((id) => o.ids.includes(id))
      const lost = truth.relevant?.some((id) => before.knowledge.includes(id) && !after.knowledge.includes(id))
      if ((right(before) && !right(after)) || lost) result.regressions = (result.regressions ?? 0) + 1
    }
    if (fingerprint(before) !== fingerprint(after)) result.changed++
    result.addedArticles += after.knowledge.filter((id) => !before.knowledge.includes(id)).length
    result.lostArticles += before.knowledge.filter((id) => !after.knowledge.includes(id)).length
    const resolved = !!before.ids.length && !before.ambiguous,
      now = !!after.ids.length && !after.ambiguous
    if (!resolved && now) result.gained++
    if (resolved && (!now || before.ids.some((id) => !after.ids.includes(id)))) result.lost++
  }
  // Even equal counts can refer to different questions or corrected labels.
  result.digest = fingerprint([
    a.id,
    a.stamp,
    a.version,
    text,
    catalogStamp(assets),
    adjustment,
    active,
    turns.map((t) => [t.observation, t.when]),
    samples.map((s) => [s.id, s.expected, s.relevant]),
    result,
    conflicts,
  ])
  return { preview: result, collisions: conflicts }
}

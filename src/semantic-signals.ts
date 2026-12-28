import { normalize, mentions, phrases, type Asset } from '../examples/semantics.ts'
import type { Sample } from '../examples/learning.ts'
import { topic, type Signal, type Idea } from '../examples/semantic-trial.ts'
import { fingerprint } from './implementation.ts'
import type { Identity } from './knowledge-signals.ts'
import type { Recall } from './workspace-query.ts'
import type { DB } from './db.ts'

type Evidence = Omit<Sample, 'id' | 'question'> & { followup?: boolean; searched?: boolean }
export function signals(r: Evidence) {
  const flags: Signal[] = []
  if (!r.predicted.length && r.expected?.length !== 0) flags.push('unknown')
  if (r.followup) flags.push('repeat')
  if (r.relevant?.length ? r.relevant.some((id) => !r.recalled.includes(id)) : r.searched && !r.recalled.length)
    flags.push('miss')
  if (
    r.expected &&
    r.predicted.length &&
    (r.ambiguous ||
      r.expected.length !== r.predicted.length ||
      r.expected.some((id) => !r.predicted.includes(id)))
  )
    flags.push('wrong')
  return flags
}

export function topicHash(who: Identity, phrase: string) {
  return fingerprint([who.space, who.issuer, who.policy, normalize(phrase)])
}
export async function signalCounts(tx: DB, who: Identity) {
  const rows = await tx<
    Evidence[]
  >`select predicted,ambiguous,recalled,expected,relevant,searched,followup from term_observations
 where space=${who.space} and issuer=${who.issuer} and policy=${who.policy} and topic_hash is not null
 and observed_at>=now()-interval '30 days' order by observed_at desc,id limit 1000`
  const counts = { unknown: 0, repeat: 0, wrong: 0, miss: 0 }
  for (const row of rows) for (const flag of signals(row)) counts[flag]++
  return counts
}

// A contribution includes a phrase and labels. Never retrieve another member's
// conversation, author, order, focus or timestamps. Replay as a normalized lookup.
export async function contributions(tx: DB, who: Identity, assets: Asset[]) {
  const rows = await tx<
    (Evidence & { id: string; phrase: string })[]
  >`select id,contributed_phrase as phrase,predicted,ambiguous,recalled,expected,relevant,followup,searched
    from term_observations where space=${who.space} and issuer=${who.issuer} and policy=${who.policy}
    and member<>${who.member} and contributed_phrase is not null and observed_at>=now()-interval '30 days'
    order by observed_at desc,id limit 40`
  const visible = new Set(assets.map((a) => a.id))
  const turns: Recall[] = [],
    samples: Sample[] = []
  for (const { phrase, ...row } of rows.toReversed()) {
    if (
      [
        ...row.predicted,
        ...(row.expected ?? []),
        ...[...row.recalled, ...(row.relevant ?? [])].map((k) => 'knowledge:' + k),
      ].some((id) => !visible.has(id))
    )
      continue
    const question = (row.searched ? 'Find shared knowledge for ' : 'Define ') + phrase
    if (topic(question) !== phrase) continue
    turns.push({
      question,
      when: '',
      observation: row.id,
      intent: { type: row.searched ? 'memory' : 'records' },
    })
    samples.push({ ...row, eligible: true, contributed: true, question })
  }
  return { turns, samples }
}

export function ideasFor(samples: Sample[], assets: Asset[], who: Identity): Idea[] {
  const byId = new Map(assets.map((a) => [a.id, a]))
  const groups = new Map<string, Sample[]>()
  for (const sample of samples) {
    const phrase = topic(sample.question)
    if (!phrase || !sample.eligible) continue
    const key = normalize(phrase)
    const list = groups.get(key) ?? []
    list.push(sample)
    groups.set(key, list)
  }
  const ideas: Idea[] = []
  for (const [name, rows] of groups) {
    const last = rows.at(-1)!
    const flags = [...new Set(rows.flatMap(signals))]
    if (!flags.length) continue
    const expected = [...new Set(rows.flatMap((r) => r.expected ?? []))]
    const conflict = expected.length > 1 || rows.some((r) => r.expected?.length === 0)
    const articles = [
      ...new Set(rows.flatMap((r) => (r.relevant ?? []).filter((k) => !r.recalled.includes(k)))),
    ].filter((k) => byId.get('knowledge:' + k)?.editable)
    let why: Idea['why'] = 'choose',
      target: string | undefined
    if (!conflict && expected.length === 1) {
      target = expected[0]
      why = 'label'
    } else if (!conflict && articles.length === 1) {
      target = 'knowledge:' + articles[0]
      why = 'knowledge'
    } else if (!conflict) {
      // A repeated lookup followed by a unique successful rephrasing is a weak suggestion only.
      const following = samples[samples.indexOf(last) + 1]
      if (
        !last.contributed &&
        !following?.contributed &&
        !last.predicted.length &&
        flags.includes('repeat') &&
        following?.predicted.length === 1 &&
        !following.ambiguous
      ) {
        target = following.predicted[0]
        why = 'correction'
      } else {
        const rank = assets
          .filter((a) => a.editable)
          .map((a) => ({
            id: a.id,
            score: Math.max(
              0,
              ...phrases(a)
                .filter((p) => p.length >= 2 && mentions(name, [p]))
                .map((p) => p.length),
            ),
          }))
          .sort((a, b) => b.score - a.score)
        if (rank[0]?.score > 0 && rank[0].score > (rank[1]?.score ?? 0)) {
          target = rank[0].id
          why = 'related'
        }
      }
    }
    if (!target || !byId.get(target)?.editable) {
      target = undefined
      why = 'choose'
    }
    const phrase = topic(last.question)!
    ideas.push({
      shared: rows.some((r) => r.contributed),
      key: fingerprint([who, name, rows.map((r) => [r.id, r.expected, r.relevant]), flags]),
      phrase,
      count: rows.length,
      signals: flags,
      target,
      articles,
      why,
      conflict,
    })
  }
  return ideas.sort(
    (a, b) =>
      Number(!!b.target) - Number(!!a.target) || b.signals.length - a.signals.length || b.count - a.count,
  )
}

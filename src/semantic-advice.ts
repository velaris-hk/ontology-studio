import { z } from 'zod'
import type { Asset } from '../examples/semantics.ts'
import type { Idea } from '../examples/semantic-trial.ts'
import { installed, parseFiles } from './modeling.ts'

// The offline model gets short phrases and authorized names only. It can point at
// an existing entry or abstain. No model output is a command or a publication.
export async function recommend(assets: Asset[], ideas: Idea[]) {
  const options = assets
    .filter((a) => a.editable && !a.stale && !a.pending)
    .sort((a, b) => Number(b.kind === 'type') - Number(a.kind === 'type'))
    .slice(0, 40)
  const pending = ideas.filter((i) => !i.conflict && !i.target).slice(0, 3)
  const hints = new Map<string, string>()
  if (!pending.length || !options.length) return hints
  if (!installed().deep) return
  const input = {
    phrases: pending.map((i) => i.phrase),
    options: options.map((a, i) => [i + 1, a.text?.zh.name || a.label, a.text?.en.name || '']),
  }
  try {
    const choices = z
      .array(z.int().min(0).max(options.length))
      .length(pending.length)
      .parse(
        await parseFiles(
          [{ name: 'choices.json', bytes: Buffer.from(JSON.stringify(input)) }],
          true,
          'semantic_advice',
        ),
      )
    choices.forEach((n, i) => {
      if (n) hints.set(pending[i].key, options[n - 1].id)
    })
    return hints
  } catch {
    return
  }
}

// Model decisions are permutations, never asset identifiers, target values or actions.
export async function planOrder(focus: string[], groups: [string, Idea[]][]) {
  if (!installed().deep || groups.length < 2) return
  const options = groups.slice(0, 8)
  const candidates = options.map(([, ideas], index) => ({
    number: index + 1,
    observations: ideas.reduce((n, i) => n + i.count, 0),
    signals: [...new Set(ideas.flatMap((i) => i.signals))],
    corrections: ideas.filter((i) => i.why === 'label').length,
    scripts: new Set(ideas.map((i) => (/\p{Script=Han}/u.test(i.phrase) ? 'zh' : 'en'))).size,
  }))
  try {
    const order = z
      .array(z.int().min(1).max(options.length))
      .length(options.length)
      .parse(
        await parseFiles(
          [{ name: 'metrics.json', bytes: Buffer.from(JSON.stringify({ focus, candidates })) }],
          true,
          'semantic_plan',
        ),
      )
    if (new Set(order).size === order.length) return order.map((n) => options[n - 1][0])
  } catch {
    // Local evidence ranking remains available when inference cannot finish.
    return
  }
}

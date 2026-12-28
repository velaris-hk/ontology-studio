import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import {
  dialogueInstructions,
  joined,
  presentation,
  responseLanguage,
  withLanguage,
} from '../src/response-language.ts'
import { askModel } from '../src/model-gateway.ts'
import { interpret } from '../src/config-language.ts'
import { interpret as classify } from '../src/workspace-query.ts'
import { requestChange } from '../src/studio-language.ts'
import { maintenanceQuestion } from '../examples/workspace.ts'
import { routeFounder } from '../src/founder.ts'
import { splitReply } from '../integrations/engines/founder.ts'
import { intakeMaterial } from '../src/module-intake.ts'
import { impactQuestion } from '../src/studio-jobs.ts'
import type { Report } from '../integrations/engines/plan.ts'

test('simultaneous requests keep separate locales and unsupported headers use the default', async () => {
  assert.equal(responseLanguage(), 'zh-CN')
  const results = await Promise.all(
    ['en', 'zh-CN', 'en\nunexpected', undefined].map((header) =>
      withLanguage(header, async () => {
        await new Promise<void>((resolve) => setImmediate(resolve))
        return dialogueInstructions().trim().split('.')[0]
      }),
    ),
  )
  const en = 'Write assistant prose in English'
  const zh = 'Write assistant prose in Simplified Chinese'
  assert.deepEqual(results, [en, zh, zh, zh])
  assert.equal(responseLanguage(), 'zh-CN')
})

test('pairing is all-or-nothing for follow-ups and rejects different amounts, mixed English and action fields', () => {
  const q = { questions: ['限额为 20 元吗？', '由谁审核？'] }
  const translated = { questions: ['Is the limit CNY 20?', 'Who reviews it?'] }
  assert.deepEqual(joined(presentation(q, translated)?.questions), {
    en: translated.questions.join('\n'),
    'zh-CN': q.questions.join('\n'),
  })
  for (const invalid of [
    { questions: ['Is the limit CNY 20?'] },
    { questions: ['Is the limit CNY 21?', 'Who reviews it?'] },
    { questions: ['限额 CNY 20?', 'Who reviews it?'] },
    { ...translated, access: ['grant'] },
  ])
    assert.equal(presentation(q, invalid), undefined)
  assert.equal(presentation(q, undefined), undefined)
  assert.equal(presentation({ question: '从 10 调到 12？' }, { question: 'Change from 12 to 10?' }), undefined)
  assert.equal(presentation({ question: '确认 R12？' }, { question: 'Confirm O12?' }), undefined)
  assert.equal(
    presentation({ advice: '核对原单。' }, { advice: 'Check the original order.' })?.advice?.en,
    'Check the original order.',
  )
})

test('one model response supplies both languages without rewriting source data or relaxing the contract', async (ctx) => {
  const old = { ...process.env }
  Object.assign(process.env, {
    STUDIO_AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'fixture',
    STUDIO_AI_MODEL: 'fixture',
  })
  ctx.after(() => {
    for (const k of ['STUDIO_AI_PROVIDER', 'STUDIO_AI_MODEL', 'GEMINI_API_KEY'])
      if (old[k] === undefined) delete process.env[k]
      else process.env[k] = old[k]
  })
  let calls = 0
  const original = '已发布 · 甲厂 0030'
  const proposal = {
    title: 'Supplier eligibility',
    summary: 'Require 30 days of activity.',
    display: { title: '供应商准入', summary: '至少合作 30 天。' },
    types: [
      {
        key: 'Supplier',
        label: original,
        fields: [{ key: 'days', label: '天数', type: 'integer', required: true }],
      },
    ],
  }
  const stub =
    (result: unknown): typeof fetch =>
    async (_, init) => {
      calls++
      const request = JSON.parse(String(init?.body))
      assert.match(request.systemInstruction.parts[0].text, /Write assistant prose in English/)
      assert.ok(!request.contents[0].parts[0].text.includes('注释译文'))
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }],
      })
    }
  const catalog = {
    model: { types: [], links: [] },
    linked: false,
    steps: [],
    sources: [],
    rules: [],
    roles: [],
  }
  const turns = [
    {
      who: 'assistant' as const,
      text: 'How many days?',
      display: { en: 'How many days?', 'zh-CN': '注释译文' },
    },
    { who: 'user' as const, text: original },
  ]
  const result = await withLanguage('en', () => interpret(catalog, turns, stub(proposal)))
  assert.equal(calls, 1)
  assert.ok('types' in result.value)
  assert.deepEqual(result.value.types, proposal.types)
  assert.equal('display' in result.value, false)
  assert.equal(result.display?.summary?.['zh-CN'], proposal.display.summary)
  assert.equal(result.value.summary, proposal.summary)
  const shape = z.strictObject({ question: z.string() })
  const unknown = withLanguage('en', () =>
    askModel('', '', shape, stub({ question: 'What?', publish: true }), 'dialogue'),
  )
  await assert.rejects(unknown, /配置不完整/)
  const legacy = await withLanguage('en', () =>
    askModel('', '', shape, stub({ question: 'Original message' }), 'dialogue'),
  )
  assert.deepEqual(legacy.value, { question: 'Original message' })
  assert.equal(legacy.display, undefined)
})

test('English queries, missing links, follow-up sources and approval boundaries', async () => {
  for (const [q, type] of [
    ['Which records are missing links?', 'quality'],
    ['Show all records', 'records'],
    ['What are its sources?', 'knowledge'],
    ['What can I do?', 'help'],
  ]) {
    assert.equal(maintenanceQuestion(q), true)
    assert.equal((await classify(q, fetch)).type, type)
  }
  assert.equal(maintenanceQuestion('Change the model for records'), false)
  for (const q of ['How do I add an object?', 'Do not update the role', 'Show dataset fields', 'What changed?'])
    assert.equal(requestChange(q), false, q)
  assert.equal(requestChange('Add a supplier'), true)
  for (const [q, mode] of [
    ['Publish this version', 'clarify'],
    ['Please approve the proposal', 'clarify'],
    ['Build an ontology from my files', 'model'],
    ['Show cost allocation rules', 'settings'],
    ['Analyze contribution margin', 'graph'],
  ])
    assert.equal((await routeFounder(q, false)).route, mode)
})

test('a native answer can be reread in either language without exposing a partial second answer', () => {
  const source = 'Margin is CNY 76.\n[[zh-CN]]\n经营贡献为 76 元。'
  assert.equal(splitReply(source).display?.['zh-CN'], '经营贡献为 76 元。')
  assert.equal(splitReply(source, true).text, 'Margin is CNY 76.')
  assert.equal(splitReply(source, true).display, undefined)
  assert.equal(splitReply('原始内容').text, '原始内容')
  assert.equal(splitReply('原案 40\n[[en]]\nCase 44').display, undefined)
})

test('blank workspace parses English schema requests locally and keeps the supplied names', async () => {
  const { intent } = await intakeMaterial({
    question: 'Machine has ID, name and hours. Machine belongs to Workshop. Workshop has name.',
    files: [],
    ai: false,
  })
  assert.deepEqual(
    intent.types.map((t) => t.label),
    ['Machine', 'Workshop'],
  )
  assert.deepEqual(intent.types[0].fields, ['ID', 'name', 'hours'])
  assert.deepEqual(intent.links, [{ from: 'Machine', label: 'belongs to', to: 'Workshop' }])
})

test('cost, replay and access confirmations derive both languages from one unchanged report', () => {
  const report = {
    routes: [
      { node: 'R12', before: 'Allocation.unallocated <= 1200', expression: 'Allocation.unallocated <= 1000' },
    ],
    replay: { history: { compared: 20, before: 0, after: 4 } },
    diff: [{ field: 'orders' }],
    affected: 2,
  } as unknown as Report
  const before = structuredClone(report)
  const confirm = impactQuestion(report)!
  assert.match(confirm.display!.en, /CNY 12 to CNY 10/)
  assert.match(confirm.display!.en, /20 closed cases predicts 4 more/)
  assert.match(confirm.display!.en, /2 members/)
  assert.equal(confirm.message, confirm.display!['zh-CN'])
  assert.deepEqual(report, before)
})

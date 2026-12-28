// Replace only the model transport. Run the actual request handler, job queue and simulation.
import assert from 'node:assert/strict'
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/studio_test')
assert.equal(process.env.ZHIMAI_ORIGIN, undefined)
Object.assign(process.env, {
  STUDIO_AI_PROVIDER: 'gemini',
  STUDIO_AI_MODEL: 'fixture',
  GEMINI_API_KEY: 'fixture',
})
const original = globalThis.fetch
globalThis.fetch = async (url, request) => {
  if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return original(url, request)
  const payload = JSON.parse(request.body)
  const system = payload.systemInstruction.parts[0].text
  const input = JSON.parse(payload.contents[0].parts[0].text)
  const turns = input.对话
  assert.ok(turns.every((t) => !('display' in t)))
  const [code] = turns[0].text.match(/Trial[a-f0-9]{8}|Supplier/)
  const zh = turns.at(-1).text.startsWith('新增')
  assert.ok(system.includes('Write assistant prose in ' + (zh ? 'Simplified Chinese.' : 'English.')))
  const bilingual = (english, chinese) =>
    zh ? { ...chinese, display: english } : { ...english, display: chinese }
  const routed = system.includes('"mode":"ask"')
  const value =
    turns.length === 1
      ? {
          mode: 'ask',
          ...bilingual(
            { question: 'How many days must a supplier be active?' },
            { question: '供应商至少需要合作多少天？' },
          ),
        }
      : routed
        ? { mode: 'create' }
        : {
            ...bilingual(
              {
                title: 'Supplier eligibility',
                summary: 'Add a supplier type and require at least 30 days of activity.',
              },
              { title: '供应商准入', summary: '新增供应商对象，合作满 30 天才可准入。' },
            ),
            types: [
              {
                key: code,
                label: code === 'Supplier' ? 'Supplier account' : 'Supplier ' + code,
                fields: [{ key: 'days', label: 'Days active', type: 'integer', required: true }],
              },
            ],
            rules: [
              {
                step: 'Custom391',
                label: 'Minimum time as a supplier',
                expression: code + '.days >= 30',
                samples: [29, 30].map((n) => ({
                  label: n + ' days',
                  values: { [code + '.days']: n },
                  expected: n >= 30,
                })),
              },
            ],
          }
  return Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
  })
}
await import('../src/server.ts')

// Only the disposable studio_test process uses this provider. No network calls to a model.
import assert from 'node:assert/strict'
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/studio_test')
const cloud = process.env.STUDIO_CLOUD_UI === '1'
if (cloud) assert.match(process.env.ZHIMAI_ORIGIN, /^http:\/\/127\.0\.0\.1:\d+$/)
else assert.equal(process.env.ZHIMAI_ORIGIN, undefined)
Object.assign(process.env, {
  STUDIO_AI_PROVIDER: 'gemini',
  STUDIO_AI_MODEL: 'fixture',
  GEMINI_API_KEY: 'fixture',
})
const replies = [
  401,
  503,
  { mode: 'ask', question: '合作期限按什么单位计算？' },
  { mode: 'create' },
  {
    title: '供应商测试方案',
    summary: '按天记录合作期限',
    types: [
      {
        key: 'JobsSupplier',
        label: '供应商测试',
        fields: [{ key: 'days', label: '合作期限', type: 'integer', required: true }],
      },
    ],
  },
]
if (cloud) replies.splice(0, 2)
const original = globalThis.fetch
globalThis.fetch = async (url, request) => {
  if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return original(url, request)
  const value = replies.shift()
  if (typeof value === 'number') return new Response(null, { status: value })
  assert.ok(value)
  return Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
  })
}
await import('../src/server.ts')

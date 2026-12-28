import { dialogueInstructions, presentation } from './response-language.ts'
import { span } from './runtime-metrics.ts'
import { ensure, Problem } from './shared.ts'
import { z } from 'zod'

export function provider() {
  const e = process.env
  const kind = e.STUDIO_AI_PROVIDER ?? (e.STUDIO_ACCESS_AI === '1' ? 'anthropic' : 'off')
  if (kind === '97api' && e.API97_GEMINI_KEY) {
    const model = e.STUDIO_AI_MODEL || 'gemini-4-neon'
    const base = e.API97_BASE_URL || 'https://www.97api.com'
    if (
      ['https://www.97api.com', 'https://nocfapi.97api.com'].includes(base) &&
      /^gemini-[a-zA-Z0-9._-]{1,88}$/.test(model)
    )
      return { kind, model, base } as const
  }
  if (kind === 'gemini' && (e.ZHIMAI_GEMINI_KEY || e.GEMINI_API_KEY)) {
    const model = e.STUDIO_AI_MODEL || e.ZHIMAI_KNOWLEDGE_MODEL || 'gemini-3.6-flash'
    if (/^[a-zA-Z0-9._-]{1,96}$/.test(model)) return { kind, model } as const
  }
  if (
    kind === 'anthropic' &&
    e.ANTHROPIC_MODEL &&
    e.ANTHROPIC_BASE_URL?.startsWith('https://') &&
    (e.ANTHROPIC_AUTH_TOKEN || e.ANTHROPIC_API_KEY)
  )
    return { kind, model: e.ANTHROPIC_MODEL } as const
  return null
}
export const modelReady = () => !!provider()
let inFlight = 0
export async function askModel<T>(
  system: string,
  text: string,
  shape: z.ZodType<T>,
  send: typeof fetch = fetch,
  mode: 'default' | 'planning' | 'dialogue' = 'default',
) {
  const settings = provider()
  ensure(settings, '尚未配置模型服务，请先为工作台启用服务端连接。', 409)
  ensure(inFlight < 3, '有其他生成任务，请稍后重试', 429)
  const { kind, model } = settings
  const e = process.env
  const google = kind === 'gemini' || kind === '97api'
  // Small bounded classification calls use the same 97API chat transport as the engine bridge.
  const chat =
    mode === 'planning' && settings.kind === '97api' && ['gemini-4-neon', 'gemini-4-hydrogen'].includes(model)
  const url = chat
    ? settings.base + '/v1/chat/completions'
    : google
      ? (settings.kind === '97api' ? settings.base : 'https://generativelanguage.googleapis.com') +
        '/v1beta/models/' +
        model +
        ':generateContent'
      : e.ANTHROPIC_BASE_URL!.replace(/\/$/, '') + '/v1/messages'
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (chat) headers.authorization = 'Bearer ' + e.API97_GEMINI_KEY!
  else if (kind === '97api') headers['x-goog-api-key'] = e.API97_GEMINI_KEY!
  else if (google) headers['x-goog-api-key'] = e.ZHIMAI_GEMINI_KEY || e.GEMINI_API_KEY!
  else {
    headers['anthropic-version'] = '2023-06-01'
    if (e.ANTHROPIC_AUTH_TOKEN) headers.authorization = 'Bearer ' + e.ANTHROPIC_AUTH_TOKEN
    else headers['x-api-key'] = e.ANTHROPIC_API_KEY!
  }
  if (mode === 'dialogue') system += dialogueInstructions()
  const payload = chat
    ? {
        model,
        max_tokens: 4096,
        reasoning_effort: 'none',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: text },
        ],
      }
    : google
      ? {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 8192, temperature: 0.2 },
        }
      : { model, max_tokens: 6000, system, messages: [{ role: 'user', content: text }] }
  return span('model', kind + ':' + model, async (usage) => {
    ensure(inFlight < 3, '有其他生成任务，请稍后重试', 429)
    const start = Date.now()
    inFlight++
    try {
      const response = await send(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(90000),
      })
      if (!response.ok) usage.evidence = 'HTTP ' + response.status
      // A provider rejection must never invalidate a Studio session or forward credentials elsewhere.
      if ([401, 403].includes(response.status))
        throw new Problem(
          502,
          '模型服务拒绝认证（HTTP ' + response.status + '），请核对所选服务的服务端凭据及模型权限。',
        )
      ensure(response.status !== 429, '模型额度或频率受限，请稍后重试。', 429)
      ensure(response.ok, '模型请求未完成（HTTP ' + response.status + '）', 502)
      const data = await response.json()
      usage.tokens = chat
        ? data.usage?.total_tokens
        : google
          ? data.usageMetadata?.totalTokenCount
          : (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0)
      const choice = chat ? data.choices?.[0] : undefined
      const output = google ? data.candidates?.[0] : data
      const parts = chat
        ? [{ text: choice?.message?.content }]
        : google
          ? output?.content?.parts
          : output?.content
      const raw = Array.isArray(parts)
        ? parts
            .filter((p) => !p.thought && typeof p.text === 'string')
            .map((p) => p.text)
            .join('')
            .trim()
        : ''
      ensure(
        raw.length > 0 &&
          raw.length < 48000 &&
          (chat
            ? choice?.finish_reason === 'stop'
            : google
              ? output.finishReason === 'STOP'
              : data.stop_reason !== 'max_tokens'),
        '模型未返回完整指令，请缩小需求后重试',
        422,
      )
      const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''))
      const other: unknown = mode === 'dialogue' ? parsed?.display : undefined
      if (other !== undefined) delete parsed.display
      const value = shape.parse(parsed)
      const display = other === undefined ? undefined : presentation(value, other)
      const tokens = chat
        ? data.usage?.total_tokens
        : google
          ? data.usageMetadata?.totalTokenCount
          : (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0)
      const version = chat ? model : google ? data.modelVersion : data.model
      return {
        value,
        ...(display ? { display } : {}),
        receipt: {
          kind,
          model: typeof version === 'string' ? version.slice(0, 100) : model,
          tokens: Number.isSafeInteger(tokens) ? tokens : 0,
          elapsed: Date.now() - start,
        },
      }
    } catch (err) {
      const code = (err as { cause?: { code?: unknown } })?.cause?.code
      usage.evidence ??=
        err instanceof z.ZodError || err instanceof SyntaxError
          ? 'format'
          : err instanceof Problem
            ? 'response'
            : err instanceof Error && err.name === 'TimeoutError'
              ? 'timeout'
              : typeof code === 'string' &&
                  [
                    'ECONNRESET',
                    'EAI_AGAIN',
                    'ENOTFOUND',
                    'ECONNREFUSED',
                    'UND_ERR_CONNECT_TIMEOUT',
                    'UND_ERR_SOCKET',
                  ].includes(code)
                ? code
                : 'connection'
      if (err instanceof Problem) throw err
      if (err instanceof z.ZodError)
        throw new Problem(
          422,
          '模型返回的配置不完整，请补充或重新描述。请核对 ' +
            err.issues
              .slice(0, 3)
              .map((v) => v.path.join('.'))
              .join('、'),
        )
      if (err instanceof SyntaxError) throw new Problem(422, '模型未返回有效的结构化配置，请重新描述。')
      throw new Problem(502, '模型连接失败或超时，未应用任何变更。')
    } finally {
      inFlight--
    }
  })
}

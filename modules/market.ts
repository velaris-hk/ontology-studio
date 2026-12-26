// Partner SDK. Signed documents can carry data or a worker manifest, never a URL or executable code.
import { generateKeyPairSync, sign, verify as verifySignature, createPublicKey, createHash } from 'node:crypto'
import { z } from 'zod'
import { manifest, solution, slug, version, verify, type Blueprint, type Report } from './contract.ts'
import { ensure, text } from '../src/shared.ts'

export const partnerId = z.string().regex(/^[a-z][a-z0-9-]{1,29}$/)
export const metric = z.enum([
  'objects',
  'links',
  'fields',
  'missing',
  'isolated',
  'unused',
  'sources',
  'records',
])
export type Metric = z.infer<typeof metric>
const releaseVersion = version.refine((v) => v.split('.').every((n) => String(Number(n)) === n))
export const release = z.strictObject({
  format: z.literal('studio.market/1'),
  publisher: partnerId,
  tags: z.array(z.string().trim().min(1).max(24)).min(1).max(10),
  notes: z.string().trim().min(1).max(320),
  requires: z.array(z.strictObject({ publisher: partnerId, id: slug, minimum: releaseVersion })).max(8),
  item: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('module'),
      manifest: manifest.extend({ version: releaseVersion }),
      metrics: z.array(metric).min(1).max(8).optional(),
    }),
    z.strictObject({ kind: z.literal('solution'), pack: solution.extend({ version: releaseVersion }) }),
  ]),
})
export type Release = z.infer<typeof release>
export const envelope = z.strictObject({ release, signature: z.string().base64().length(88) })
export function validateRelease(input: unknown) {
  const r = release.parse(input)
  const item = r.item
  if (item.kind === 'solution') verify(item.pack.blueprint)
  else if (item.metrics)
    ensure(
      ['quality', 'coverage', 'impact'].includes(item.manifest.stage) &&
        new Set(item.metrics).size === item.metrics.length,
      '指标模块必须声明可用且不重复的指标',
      400,
    )
  const pin = item.kind === 'solution' ? item.pack : item.manifest
  ensure(!r.requires.some((t) => t.publisher === r.publisher && t.id === pin.id), '不能依赖自身', 400)
  return r
}
export function releaseBytes(value: Release) {
  return Buffer.from(
    JSON.stringify(value, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ),
  )
}
export const digestOf = (value: Release) => createHash('sha256').update(releaseBytes(value)).digest('hex')
export function createPublisher() {
  return generateKeyPairSync('ed25519', {
    publicKeyEncoding: { format: 'pem', type: 'spki' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
}
export function seal(input: unknown, privateKey: string) {
  const release = validateRelease(input)
  return envelope.parse({
    release,
    signature: sign(null, releaseBytes(release), privateKey).toString('base64'),
  })
}
export function authenticate(data: z.infer<typeof envelope>, publicKey: string) {
  const key = createPublicKey(publicKey)
  ensure(
    key.asymmetricKeyType === 'ed25519' &&
      verifySignature(null, releaseBytes(data.release), key, Buffer.from(data.signature, 'base64')),
    '发布者签名不匹配',
    403,
  )
  return validateRelease(data.release)
}
export function compareVersion(a: string, b: string) {
  const v = b.split('.').map(Number)
  for (const [i, n] of a.split('.').entries()) if (Number(n) !== v[i]) return Number(n) - v[i]
  return 0
}
export function evaluate(metrics: Metric[], b: Blueprint): Report {
  const connected = new Set(b.edges.flatMap((e) => [e.from, e.to]))
  const gaps = b.nodes.reduce(
    (a, n) =>
      a +
      b.definition.types
        .find((t) => t.key === n.kind)!
        .fields.filter((f) => !Object.hasOwn(n.values, f.key) || n.values[f.key] === '').length,
    0,
  )
  const counters: Record<Metric, [string, number]> = {
    objects: ['对象类型', b.definition.types.length],
    links: ['关联类型', b.definition.links.length],
    fields: ['字段', b.definition.types.reduce((a, t) => a + t.fields.length, 0)],
    missing: ['空缺字段', gaps],
    isolated: ['孤立记录', b.nodes.length - connected.size],
    unused: ['未使用关系', b.definition.links.filter((t) => !b.edges.some((e) => e.relation === t.key)).length],
    sources: ['来源位置', new Set(b.nodes.map((n) => n.locator)).size],
    records: ['核对记录', b.nodes.length],
  }
  const items = metrics.map((m) => ({ label: counters[m][0], value: counters[m][1] }))
  return {
    items,
    warnings: metrics
      .filter((m) => ['missing', 'isolated', 'unused'].includes(m) && counters[m][1] > 0)
      .map((m) => counters[m][0] + ' · ' + counters[m][1]),
  }
}

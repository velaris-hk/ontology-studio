import { roleCode } from '../integrations/zhimai/directory.ts'
import { z } from 'zod'
import { ensure } from './shared.ts'
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{C}]+$/u)
const secret = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[^\p{C}]+$/u)
const endpoint = z
  .url()
  .max(1700)
  .refine((v) => {
    const u = new URL(v)
    return (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      /^[\da-z.-]+$/i.test(u.hostname)
    )
  })
const bot = z.strictObject({
  kind: z.literal('feishu'),
  url: endpoint.refine((v) =>
    /^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-z0-9-]{12,128}$/i.test(v),
  ),
  secret: secret.optional(),
})
const webhook = z.strictObject({ kind: z.literal('webhook'), url: endpoint, token: secret.optional() })
const email = z.strictObject({
  kind: z.literal('email'),
  host: z
    .string()
    .max(253)
    .regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/i),
  port: z.union([z.literal(465), z.literal(587)]),
  user: text(254),
  password: secret,
  from: z.email().max(254),
  to: z.array(z.email().max(254)).min(1).max(10),
})
export const destination = z.discriminatedUnion('kind', [bot, webhook, email])
export type Destination = z.infer<typeof destination>
export const newChannel = z
  .strictObject({
    title: text(45),
    kind: z.enum(['feishu', 'email', 'webhook']),
    demo: z.boolean(),
    destination: destination.optional(),
  })
  .refine((x) => (x.demo ? !x.destination : x.destination?.kind === x.kind))
const unique = <T>(xs: T[]) => new Set(xs).size === xs.length
const role = roleCode
const level = z.strictObject({
  handler: role,
  severity: text(18),
  channels: z.array(z.uuid()).min(1).max(8).refine(unique),
})
export const policy = level.extend({
  scope: z.union([z.literal('*'), z.uuid()]),
  entry: z.enum(['all', 'native', 'agent', 'local']),
  enabled: z.boolean(),
  kinds: z
    .array(z.enum(['failure', 'expired', 'timeout', 'changed']))
    .min(1)
    .refine(unique),
  events: z
    .array(
      z.enum([
        'opened',
        'claimed',
        'transferred',
        'reminded',
        'escalated',
        'recovered',
        'verified',
        'reopened',
        'closed',
      ]),
    )
    .min(1)
    .refine(unique),
  remind: z.number().int().min(10).max(604800),
  limit: z.number().int().min(0).max(20),
  until: z.enum(['claim', 'close']),
  stages: z.array(level.extend({ after: z.number().int().min(10).max(2592000) })).max(3),
  subject: text(50),
})
export const publish = z.strictObject({ config: policy, previous: z.number().int().nonnegative() })
export function checkSchedule(x: z.infer<typeof policy>) {
  let last = 0
  for (const step of x.stages) {
    ensure(step.after > last, '升级时间按建单后累计时长依次递增', 400)
    last = step.after
  }
  ensure(!x.limit || !x.stages.length || x.remind < x.stages[0].after, '首次催办应早于首次升级', 400)
}
export const move = z.strictObject({
  ticket: z.uuid(),
  revision: z.number().int().positive(),
  action: z.enum(['claim', 'transfer', 'close']),
  to: role.optional(),
  note: text(200).min(3),
})
export type Move = z.infer<typeof move>

import { z } from 'zod'
import { key, text } from './shared.ts'
import { ruleSpec } from './rulebook.ts'
import { menus } from '../examples/access.ts'

const node = z.enum(['O04', 'O09', 'R12'])
const entry = z.enum(['native', 'agent'])
const post = z.enum(['care', 'finance', 'ops', 'logistics'])
const minutes = z.number().int().min(1).max(10080)
const names = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{C}]+$/u)
export const changeSet = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('route'),
    node,
    thresholdFen: z.number().int().nonnegative().max(100000000).optional(),
    entries: z.array(entry).min(1).max(2).optional(),
    targets: z
      .array(z.enum(['R02', 'R10', 'R12']))
      .min(1)
      .max(3)
      .optional(),
    reviewer: post.optional(),
    template: names.optional(),
    sourceTitle: names.optional(),
  }),
  z.strictObject({
    kind: z.literal('feed'),
    node,
    title: names.optional(),
    every: minutes.optional(),
    failure: z.enum(['retry', 'block', 'pause']).optional(),
  }),
  z.strictObject({
    kind: z.literal('notice'),
    node,
    entry: z.enum(['all', 'native', 'agent', 'local']),
    remind: z.number().int().min(10).max(604800).optional(),
    limit: z.number().int().min(0).max(20).optional(),
    severity: z.string().trim().min(1).max(18).optional(),
    handler: post.optional(),
    escalateAfter: z.number().int().min(10).max(604800).optional(),
  }),
  z.strictObject({
    kind: z.literal('assignment'),
    node,
    entry: z.enum(['all', 'native', 'agent']),
    handler: post.optional(),
    escalation: post.optional(),
    reviewer: post.optional(),
  }),
  z.strictObject({
    kind: z.literal('label'),
    target: z.enum(['object', 'field', 'link']),
    key: key,
    field: key.optional(),
    label: names,
  }),
  z.strictObject({
    kind: z.literal('rule'),
    step: key,
    expression: ruleSpec.shape.expression,
    samples: ruleSpec.shape.samples,
  }),
  z.strictObject({ kind: z.literal('access'), command: z.string().trim().min(2).max(250) }),
])
export type Change = z.infer<typeof changeSet>
export type Difference = { target: string; field: string; before: string; after: string }
export const topics = ['inbox', ...Object.keys(menus).filter((t) => t !== 'center')] as const
export const responseSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('read'),
    topics: z.array(z.enum(topics)).max(17),
    nodes: z.array(node).max(3).default([]),
    term: z.string().trim().max(60).default(''),
  }),
  z.strictObject({ mode: z.literal('ask'), question: z.string().trim().min(2).max(220) }),
  z.strictObject({ mode: z.literal('edit'), title: text, changes: z.array(changeSet).min(1).max(20) }),
  z.strictObject({ mode: z.literal('create') }),
])
export type StudioResponse = z.infer<typeof responseSchema>
export type FactRow = { topic: string; ref: string; name: string; value: string; node?: string }
export type Reading = {
  question: string
  stamp: string
  answer: string
  rows: FactRow[]
  versions: string
  receipt?: { model: string }
}

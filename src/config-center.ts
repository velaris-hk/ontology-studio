import { discover, implementation, modelInput, grounded, assertSafe } from './implementation.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { audit, type Pool, type DB } from './db.ts'
import { lock } from './catalog.ts'
import { ensure } from './shared.ts'
import { provider } from './model-gateway.ts'
import { interpret, type Turn, resultSchema } from './config-language.ts'
import { applyBundle, context } from './config-runtime.ts'
import type { Access } from './access.ts'
import { checkRequest } from './permissions.ts'
import type { Connection } from '../integrations/zhimai/client.ts'

const ref = z.strictObject({ id: z.uuid(), revision: z.number().int().positive() })
const comment = z.string().trim().min(3).max(180)
const describe = ref
  .partial()
  .extend({ discovery: z.uuid().optional(), text: z.string().trim().min(3).max(2500) })
const review = ref.extend({ accept: z.boolean(), note: comment })
const authorStages = ['draft', 'clarifying', 'rejected', 'approved', 'pending']
const editable = (stage: string) => authorStages.includes(stage)
async function current(tx: DB, s: string, x: z.infer<typeof ref>, write = false) {
  const [row] =
    await tx`select * from configuration_plans where space=${s} and id=${x.id} ${write ? tx`for update` : tx``}`
  ensure(row, '方案不存在', 404)
  ensure(row.revision === x.revision, '方案已变更，请刷新后重试')
  return row
}
export async function center(
  db: Pool,
  s: string,
  a: Access,
  c: Connection | null,
  verb: string,
  input: unknown,
  send: typeof fetch = fetch,
) {
  checkRequest(a.view.current, '/api/center/' + verb)
  const actor = a.actor.id,
    owner = a.view.current.key === 'owner'
  if (verb === 'discover') return discover(db, s, a, c, await context(db, s, a, c), input)
  if (verb === 'tasks') {
    return db`select id,stage,coalesce(body->'value'->>'title',left(body->'turns'->0->>'text',60)) as title
      from configuration_plans where space=${s}
      and ${owner ? db`author=${actor} and stage in ('approved','rejected','clarifying','draft')` : db`stage='pending' and author<>${actor}`}
      order by (stage='approved') desc,changed_at desc`
  }
  if (verb === 'overview') {
    const { selected } = z.object({ selected: z.uuid().optional() }).parse(input)
    const rows = await db`select * from configuration_plans where space=${s}
      and ${owner ? db`author=${actor}` : db`stage in ('pending','approved','rejected','published')`}
      order by (id=${selected ?? null}::uuid) desc,(stage='pending') desc,changed_at desc limit 40`
    const { base, catalog } = await context(db, s, a, c)
    return {
      provider: provider(),
      plans: rows.map((row) => {
        const { model, rules, flow, access, org } = row.body.base
        return { ...row, body: { ...row.body, base: { model, rules, flow, access, org } } }
      }),
      counts: {
        model: base.model,
        types: catalog.model.types.length,
        rules: catalog.rules.length,
        sources: catalog.sources.length,
        access: base.access,
        linked: !!c,
      },
    }
  }
  if (verb === 'describe') {
    const x = describe.parse(input)
    ensure(!!x.id === !!x.revision, '请提供方案版本', 400)
    assertSafe(x.text)
    const id = x.id ?? randomUUID()
    const reference = x.id ? ref.parse({ id, revision: x.revision }) : null
    const prior = reference ? await current(db, s, reference) : null
    if (prior) ensure(prior.author === actor && editable(prior.stage), '该方案不可修改', 403)
    const turns: Turn[] = [...(prior?.body.turns ?? []), { who: 'user', text: x.text }]
    ensure(turns.length <= 19, '本方案已有十轮对话，请新建方案', 400)
    const scope = await context(db, s, a, c)
    const { base, catalog } = scope
    const sourceId = x.discovery ?? prior?.body.discovery?.id
    const discovery = sourceId ? (await implementation(db, s, sourceId, actor, c, scope)).snapshot : undefined
    const vocabulary = discovery
      ? { ...catalog, sources: discovery.feeds.map((t) => t.node + '/' + t.kind) }
      : catalog
    const { value, receipt } = await interpret(
      vocabulary,
      turns,
      send,
      discovery ? modelInput(discovery) : undefined,
    )
    if (discovery && !('questions' in value)) {
      grounded(discovery, value)
      ensure(
        !value.access.length ||
          turns.some(
            (t) =>
              t.who === 'user' &&
              /(授权给|仅可|只看|只能|授予|调整权限|更改权限|修改权限|限制|空闲|访问范围|grant|restrict)/i.test(
                t.text,
              ),
          ),
        '实施资料不能单独触发权限变更，请在对话中明确授权要求',
        422,
      )
    }
    const stage = 'questions' in value ? 'clarifying' : 'draft'
    turns.push({ who: 'assistant', text: 'questions' in value ? value.questions.join('\n') : value.summary })
    const body = {
      base,
      turns,
      value,
      ...(discovery ? { discovery } : {}),
      receipts: [...(prior?.body.receipts ?? []), receipt],
    }
    return db.begin(async (tx) => {
      await lock(tx, s)
      ensure(isDeepStrictEqual(base, (await context(tx, s, a, c)).base), '生成期间依赖发生变化，请重试')
      if (reference) {
        await current(tx, s, reference, true)
        await tx`update configuration_plans set revision=revision+1,body=${tx.json(body)},stage=${stage},reviewer=null,review_note=null,reviewed_at=null,changed_at=clock_timestamp() where space=${s} and id=${id}`
      } else {
        await tx`insert into configuration_plans(space,id,author,stage,body) values(${s},${id},${actor},${stage},${tx.json(body)})`
      }
      await audit(tx, s, actor, stage === 'draft' ? '生成配置方案' : '澄清配置需求', id, {
        model: receipt.model,
        tokens: receipt.tokens,
        revision: (x.revision ?? 0) + 1,
      })
      return { id, stage }
    })
  }
  ensure(['simulate', 'review', 'publish'].includes(verb), '不存在的配置中心操作', 404)
  const x = verb === 'review' ? review.parse(input) : ref.parse(input)
  return db.begin(async (tx) => {
    await lock(tx, s)
    const row = await current(tx, s, x, true)
    const { id, body, author } = row
    if (verb === 'review') {
      const x = review.parse(input)
      ensure(row.stage === 'pending' && body.report, '请先完成模拟')
      ensure(!owner && author !== actor, '不能审核本人方案', 403)
      if (x.accept && body.discovery) {
        const ctx = await context(tx, s, a, c)
        const original = await implementation(tx, s, body.discovery.id, author, c, ctx)
        ensure(isDeepStrictEqual(original.snapshot, body.discovery), '提案依据已变化，请重新读取')
      }
      const stage = x.accept ? 'approved' : 'rejected'
      await tx`update configuration_plans set stage=${stage},reviewer=${actor},review_note=${x.note},reviewed_at=clock_timestamp(),revision=revision+1,changed_at=clock_timestamp() where space=${s} and id=${id}`
      await audit(tx, s, actor, x.accept ? '审核通过配置' : '退回配置', id, {
        revision: x.revision,
        note: x.note,
      })
      return { id, stage }
    }
    ensure(owner && author === actor, '仅方案作者可操作', 403)
    const publish = verb === 'publish'
    ensure(
      publish
        ? row.stage === 'approved' && row.reviewer && row.reviewer !== actor && body.report
        : row.stage === 'draft',
      '请先完成方案、模拟及独立审核',
    )
    const ctx = await context(tx, s, a, c)
    ensure(
      isDeepStrictEqual(ctx.base, body.base),
      '模型、权限、岗位、规则或数据源已变化，请补充需求重新生成并模拟',
    )
    const intent = resultSchema.parse(body.value)
    ensure(!('questions' in intent), '请先回答追问')
    const source = body.discovery ? await implementation(tx, s, body.discovery.id, author, c, ctx) : undefined
    if (source) {
      ensure(isDeepStrictEqual(source.snapshot, body.discovery), '提案依据已变化，请重新读取')
      grounded(source.snapshot, intent)
    }
    if (publish) {
      const actual = await applyBundle(
        db,
        tx,
        s,
        a,
        c,
        ctx,
        intent,
        {
          id: row.reviewer,
          note: row.review_note,
        },
        source,
      )
      ensure(isDeepStrictEqual(body.report, actual), '实际变更与已审核的模拟结果不一致，请重新生成并模拟')
    } else {
      // Exercise real validators and writes. Only the resulting comparison survives the savepoint.
      const rollback = new Error('simulation')
      try {
        await tx.savepoint(async (inner) => {
          body.report = await applyBundle(db, inner, s, a, c, ctx, intent, undefined, source)
          throw rollback
        })
      } catch (err) {
        if (err !== rollback) throw err
      }
      ensure(body.report, '模拟未完成')
    }
    const stage = publish ? 'published' : 'pending'
    await tx`update configuration_plans set stage=${stage},revision=revision+1,body=${tx.json(body)},changed_at=clock_timestamp() where space=${s} and id=${id}`
    await audit(tx, s, actor, publish ? '发布整套配置' : '模拟配置并送审', id, {
      revision: x.revision,
      passed: body.report.passed,
      proofs: body.report.proofs.length,
    })
    return { id, stage }
  })
}

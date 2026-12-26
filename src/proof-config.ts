import { mapping, pilotSpace } from '../integrations/zhimai/pilot.ts'
import { readFile } from 'node:fs/promises'
import { feeds, resolveFeed } from './feeds.ts'
import { parseRegister } from './register.ts'
export { parseRegister } from './register.ts'
import { z } from 'zod'
import { capabilities, type Plan } from '../examples/recovery.ts'
import { writeIn, audit, type DB, type Pool } from './db.ts'
import { model, lock } from './catalog.ts'
import { ensure, type Actor } from './shared.ts'
import { routeSchema, type Route } from './routing.ts'
import { validatePolicy } from './verification-schema.ts'
import { configured, type Register } from './policy-engine.ts'
import { ledger, fingerprint, readVoucher } from './recognition.ts'

const node = z.string().refine((k) => Object.hasOwn(capabilities, k))
const scope = z.strictObject({ node })
const withPlan = scope.extend({ plan: routeSchema.shape.recovery.unwrap() })
const upload = scope.extend({ title: z.string().trim().min(1).max(50), csv: z.string().min(1).max(500000) })
const demo = withPlan.extend({
  scenario: z.string().trim().min(1).max(50),
  entry: z.enum(['native', 'agent']),
  file: z.strictObject({ name: z.string().max(140), base64: z.string().max(6990508).base64() }).optional(),
})
export async function resolveSource(tx: DB, s: string, node: string, p: Plan): Promise<Register> {
  if (!p.policy || p.policy.source === 'demo') return { title: '内置合成签发台账', records: await ledger() }
  const feed = await resolveFeed(tx, s, node, p)
  if (feed) return feed
  const [source] =
    await tx`select * from proof_ledgers where space=${s} and id=${p.policy.source} and node=${node}`
  ensure(source, '找不到当前节点的验真台账', 400)
  ensure(
    p.policy.fields.every((f) => source.headers.includes(f.column)),
    '台账缺少字段映射所选的列',
    400,
  )
  return { title: source.title, records: source.records }
}
async function trial(tx: DB, s: string, node: string, plan: Plan, rev: number) {
  const [row] =
    await tx`select summary,entry,scenario,created_at,author from proof_trials where space=${s} and node=${node} and model_rev=${rev} and plan=${tx.json(plan)}::jsonb order by created_at desc limit 1`
  if (row?.summary?.batch) {
    const current = await resolveFeed(tx, s, node, plan)
    if (!current || current.blocked || current.batch?.id !== row.summary.batch) return null
  }
  return row ?? null
}
export async function confirmTrials(tx: DB, s: string, rev: number, program: { binding?: Route }[]) {
  for (const { binding: b } of program) {
    const p = b?.recovery
    if (!b || !p?.policy) continue
    validatePolicy(b.node, p)
    const register = await resolveSource(tx, s, b.node, p)
    const proof = await trial(tx, s, b.node, p, rev)
    ensure(
      proof &&
        b.entries.includes(proof.entry) &&
        proof.summary.tamperBlocked &&
        proof.summary.batch === register.batch?.id &&
        register.records.some(
          (t) =>
            t.sha256 === proof.summary.digest &&
            t.node === b.node &&
            t.entry === proof.entry &&
            t.status === 'valid' &&
            t.scenario === proof.scenario,
        ),
      '请先在 ' + b.node + ' 的「试识别」用当前配置和启用入口完成正反例核验',
      400,
    )
  }
}
export async function configCommand(
  db: Pool,
  s: string,
  a: Actor,
  verb: string,
  payload: unknown,
  transaction?: DB,
) {
  const view = verb === 'catalog' || verb === 'trial-state' || verb === 'sample-ledger'
  ensure(
    s === pilotSpace && !a.post && (a.role === 'owner' || (view && a.role === 'reviewer')),
    '当前身份不能操作验真配置',
    403,
  )
  if (verb === 'catalog') {
    const { node } = scope.parse(payload)
    const connections = await feeds(db, s, node)
    const sources =
      await db`select id,title,headers,digest,author,jsonb_array_length(records) as count from proof_ledgers where space=${s} and node=${node} order by created_at desc`
    const templates =
      await db`select id,title,plan from proof_templates where space=${s} and node=${node} order by created_at desc`
    const examples = (await ledger()).filter((t) => t.node === node)
    return {
      sources: [
        {
          id: 'demo',
          title: '内置合成签发台账',
          headers: Object.keys(examples[0]?.fields ?? {}),
          digest: '',
          count: examples.length,
          author: '内置',
        },
        ...connections.map((f) => ({
          id: f.id,
          title: f.title,
          count: f.count,
          digest: f.digest,
          author: f.author,
          headers: (f.config as import('../examples/feeds.ts').FeedConfig).mapping
            .map((t) => t.to)
            .filter((t) => !['所属订单', '入口', '签发方', '状态', 'SHA256'].includes(t)),
          feed: f,
        })),
        ...sources,
      ],
      templates,
    }
  }
  if (verb === 'sample-ledger') {
    const { node } = scope.parse(payload)
    const rows = (await ledger()).filter((t) => t.node === node)
    return { rows }
  }
  if (verb === 'import-ledger') {
    const { title, node, csv } = upload.parse(payload)
    const { records, headers } = parseRegister(csv, node)
    const digest = fingerprint(Buffer.from(csv))
    return db.begin(async (tx) => {
      await lock(tx, s)
      const [old] =
        await tx`select id,title from proof_ledgers where space=${s} and node=${node} and digest=${digest}`
      if (old) return { ...old, replay: true }
      const [created] = await tx`insert into proof_ledgers(space,node,title,digest,author,records,headers)
      values(${s},${node},${title},${digest},${a.id},${tx.json(records)},${tx.json(headers)}) returning id,title`
      await audit(tx, s, a.id, '导入凭证验真台账', node, { source: created.id, count: records.length, digest })
      return created
    })
  }
  if (verb === 'trial-state') {
    const { node, plan } = withPlan.parse(payload)
    return { trial: await trial(db, s, node, plan, (await model(db, s)).rev) }
  }
  if (verb === 'template') {
    const { node, plan } = withPlan.parse(payload)
    validatePolicy(node, plan)
    await resolveSource(db, s, node, plan)
    const title = plan.policy!.name
    return db.begin(async (tx) => {
      await lock(tx, s)
      const [row] =
        await tx`insert into proof_templates(space,node,title,author,plan) values(${s},${node},${title},${a.id},${tx.json(plan)}) returning id`
      await audit(tx, s, a.id, '另存凭证模板', node, { name: title, template: row.id })
      return row
    })
  }
  ensure(verb === 'trial', '没有该操作', 404)
  const { node, plan, entry, scenario, file } = demo.parse(payload)
  validatePolicy(node, plan)
  const sample = (await ledger()).find((t) => t.entry === entry && t.node === node && t.scenario === scenario)
  ensure(file || sample, '此订单没有内置样例，请选择本地凭证', 400)
  const name = file?.name ?? sample!.name
  ensure(!name.includes('/') && !name.includes('\\'), '文件名无效', 400)
  const bytes = file
    ? Buffer.from(file.base64, 'base64')
    : await readFile(new URL('../examples/vouchers/' + name, import.meta.url))
  const lines = await readVoucher(name, bytes)
  return writeIn(db, transaction, async (tx) => {
    await lock(tx, s)
    const rev = (await model(tx, s)).rev
    const [kind, , keys] = mapping[node]
    const [o] = await tx`select obj.code,jsonb_object_agg(f.property,f.val) as vals from scenarios sc
    join objects obj on obj.space=sc.space and obj.id::text=sc.object_ids->>${kind} and obj.kind=${kind}
    join facts f on f.space=obj.space and f.object_id=obj.id and f.superseded_by is null
    join evidence e on e.space=f.space and e.fact_id=f.id
    join sources u on u.space=e.space and u.id=e.source_id and u.state='published' and (u.valid_until is null or u.valid_until>now())
    where sc.space=${s} and sc.code=${scenario} and f.property in ${tx(Object.keys(keys))} group by obj.code`
    ensure(o && Object.keys(keys).every((k) => Object.hasOwn(o.vals, k)), '所选订单缺少该节点的已发布事实', 400)
    const register = await resolveSource(tx, s, node, plan)
    const original = { node, plan, entry, scenario, code: o.code, vals: o.vals }
    const report = configured(original, name, bytes, lines, register)
    const negative = configured(original, name, bytes, lines, {
      ...register,
      records: register.records.filter((i) => i.sha256 !== report.digest),
    })
    const tamperBlocked = !negative.verified && negative.exception?.category === 'source'
    if (report.verified && tamperBlocked) {
      const summary = {
        digest: report.digest,
        ...(register.batch ? { batch: register.batch.id } : {}),
        source: report.sourceName!,
        issuer: report.issuer,
        tamperBlocked,
        count: report.rows.length,
        changes: report.rows.filter((r) => r.state === 'change').length,
      }
      await tx`insert into proof_trials(space,node,author,model_rev,plan,scenario,entry,summary) values(${s},${node},${a.id},${rev},${tx.json(plan)},${scenario},${entry},${tx.json(summary)})`
      await audit(tx, s, a.id, '凭证模板试识别通过', node, {
        name: plan.policy!.name,
        scenario,
        entry,
        digest: report.digest,
      })
    }
    return { report, tamperBlocked }
  })
}

import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { audit, type DB } from './db.ts'
import {
  ensure,
  text,
  key,
  schema,
  validateFacts,
  validateModel,
  type Actor,
  type Model,
  type Facts,
} from './shared.ts'
export const sid = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,50}$/)
export const uuid = z.uuid()
const fields = z.record(key, z.union([z.string(), z.boolean(), z.number().int()]))
export const intake = z.strictObject({
  objectId: uuid,
  title: text,
  ref: text,
  locator: text,
  excerpt: z.string().trim().min(1).max(1600),
  values: fields,
  audience: z.enum(['business', 'finance']),
  validUntil: z.iso.datetime({ offset: true }).optional(),
})
export const newObj = z.strictObject({ kind: key, namespace: text, code: text, title: text })
export const newLink = z.strictObject({ fromId: uuid, toId: uuid, relation: key, basis: text })
export async function lock(db: DB, s: string) {
  const [space] = await db`select * from spaces where id=${s} for update`
  ensure(space, '工作区不可用', 404)
  return space
}
export async function model(db: DB, s: string) {
  const [m] =
    await db`select r.rev,r.definition from releases r join spaces w on w.id=r.space and w.model_rev=r.rev where r.space=${s}`
  ensure(m, '请先发布模型')
  return { rev: m.rev as number, definition: m.definition as Model }
}
export async function saveModel(
  db: DB,
  s: string,
  a: Actor,
  data: unknown,
  publish: boolean,
  reviewedRules = false,
) {
  const { definition, seq, note } = z
    .strictObject({ definition: schema, seq: z.number().int(), note: text.optional() })
    .parse(data)
  const space = await lock(db, s)
  ensure(space.edit_seq === seq, '模型已更新，请刷新后重新编辑')
  const prev = space.model_rev ? (await model(db, s)).definition : undefined
  ensure(
    (publish && reviewedRules) || isDeepStrictEqual(definition.rules ?? [], prev?.rules ?? []),
    '规则变更需要经过建模审核',
    403,
  )
  validateModel(definition, prev)
  const rev = space.model_rev + (publish ? 1 : 0)
  if (publish) {
    const [active] = await db`select id from runs where space=${s} and state in ('running','waiting') limit 1`
    ensure(!active, '存在运行中或待裁定案件，请先办结')
    ensure(note, '请填写发布说明', 400)
    ensure(!isDeepStrictEqual(prev, definition), '模型没有变化')
    await db`insert into releases(space,rev,definition,actor,note) values(${s},${rev},${db.json(definition)},${a.id},${note})`
  }
  await db`update spaces set model_rev=${rev},draft=${db.json(definition)},edit_seq=edit_seq+1 where id=${s}`
  await audit(db, s, a.id, publish ? '发布模型' : '保存草稿', space.title, { rev })
  return { rev, seq: seq + 1 }
}
export async function addObject(db: DB, s: string, a: Actor, data: unknown) {
  await lock(db, s)
  const x = newObj.parse(data),
    m = await model(db, s)
  ensure(
    m.definition.types.some((k) => k.key === x.kind),
    '请先发布该类型',
  )
  const [o] =
    await db`insert into objects(space,kind,namespace,code,title,rev) values(${s},${x.kind},${x.namespace},${x.code},${x.title},${m.rev}) returning *`
  await audit(db, s, a.id, '新建对象', o.code)
  return o
}
export async function addLink(db: DB, s: string, a: Actor, data: unknown) {
  await lock(db, s)
  const x = newLink.parse(data),
    m = await model(db, s)
  const pair = await db`select * from objects where space=${s} and id in (${x.fromId},${x.toId})`
  const l = m.definition.links.find((l) => l.key === x.relation)
  ensure(
    l &&
      pair.length === 2 &&
      pair.some((o) => o.id === x.fromId && o.kind === l.from) &&
      pair.some((o) => o.id === x.toId && o.kind === l.to),
    '对象与关系的起止类型不匹配',
    400,
  )
  const [row] = await db`insert into links(space,from_id,to_id,relation,basis,actor,rev)
    values(${s},${x.fromId},${x.toId},${x.relation},${x.basis},${a.id},${m.rev}) returning *`
  await audit(db, s, a.id, '创建关系', l.label)
  return row
}
export async function submit(db: DB, s: string, a: Actor, data: unknown) {
  const x = intake.parse(data)
  await lock(db, s)
  const [obj] = await db`select * from objects where space=${s} and id=${x.objectId}`
  ensure(obj, '找不到目标对象', 404)
  const m = await model(db, s)
  validateFacts(m.definition, obj.kind, x.values as Facts)
  if (x.validUntil) ensure(Date.parse(x.validUntil) > Date.now(), '授权有效期已结束', 400)
  const [dup] = await db`select id from sources where space=${s} and ref=${x.ref}`
  ensure(!dup, '来源编号已使用，请使用新的资料编号')
  const [source] =
    await db`insert into sources(space,ref,title,content_rev,policy_rev,state,submitted_by,audience,valid_until)
    values(${s},${x.ref},${x.title},1,1,'pending',${a.id},${x.audience},${x.validUntil ?? null}) returning *`
  for (const [prop, val] of Object.entries(x.values)) {
    const [r] =
      await db`insert into facts(space,object_id,property,val,rev) values(${s},${x.objectId},${prop},${db.json(val)},${m.rev}) returning id`
    await db`insert into evidence(space,source_id,fact_id,locator,excerpt) values(${s},${source.id},${r.id},${x.locator},${x.excerpt})`
  }
  await audit(db, s, a.id, '提交资料', x.ref, { fields: Object.keys(x.values).length })
  return source
}
export async function decide(db: DB, s: string, a: Actor, id: string, input: unknown) {
  const x = z
    .strictObject({
      decision: z.enum(['publish', 'reject', 'revoke']),
      reason: text,
      replace: z.boolean().default(false),
    })
    .parse(input)
  await lock(db, s)
  ensure(['owner', 'reviewer'].includes(a.role), '无审核权限', 403)
  const [row] = await db`select * from sources where space=${s} and id=${uuid.parse(id)} for update`
  ensure(row, '资料不可用', 404)
  const revoke = x.decision === 'revoke',
    publish = x.decision === 'publish'
  ensure(row.state === (revoke ? 'published' : 'pending'), '资料状态已变化，请重新加载')
  if (!revoke) ensure(row.submitted_by !== a.id, '提交人不能审核自己的资料', 403)
  if (publish) {
    ensure(!row.valid_until || new Date(row.valid_until).getTime() > Date.now(), '有效期已结束')
    const conflicts =
      await db`select old.id,new.id as replacement from facts new join evidence ne on ne.space=new.space and ne.fact_id=new.id
      join facts old on old.space=new.space and old.object_id=new.object_id and old.property=new.property and old.val<>new.val
      join evidence e on e.space=old.space and e.fact_id=old.id join sources so on so.space=e.space and so.id=e.source_id
      where new.space=${s} and ne.source_id=${id} and old.superseded_by is null and so.state='published'`
    ensure(!conflicts.length || x.replace, '存在不同的已发布值。核对后请明确选择替代旧值。')
    for (const c of conflicts)
      await db`update facts set superseded_by=${c.replacement} where space=${s} and id=${c.id}`
  }
  const state = publish ? 'published' : revoke ? 'revoked' : 'rejected'
  await db`update sources set state=${state},policy_rev=policy_rev+${revoke ? 1 : 0},reviewer=${a.id},reason=${x.reason},changed_at=now() where space=${s} and id=${id}`
  await audit(db, s, a.id, publish ? '审核发布' : revoke ? '撤销资料' : '驳回资料', row.ref, {
    replace: x.replace,
  })
  return { id, state }
}
export async function readState(db: DB, s: string, a: Actor) {
  const [space] = await db`select * from spaces where id=${s}`
  ensure(space, '工作区不可用', 404)
  const fin = a.role !== 'viewer'
  const revs = await db`select * from releases where space=${s} order by rev desc`
  if (!fin) {
    for (const r of revs) delete r.definition.rules
    space.draft = revs[0]?.definition ?? { types: [], links: [] }
  }
  const objects = await db`select * from objects where space=${s} order by created_at,code`
  const links = await db`select * from links where space=${s} order by created_at`
  const sources = await db`select *,valid_until is not null and valid_until<=now() as expired from sources
    where space=${s} and (${fin} or (audience='business' and state='published' and (valid_until is null or valid_until>now()))) order by changed_at desc,ref`
  const facts =
    await db`select f.*,e.source_id,e.locator,e.excerpt,e.id as evidence_id from facts f join evidence e on e.space=f.space and e.fact_id=f.id
    join sources u on u.id=e.source_id and u.space=e.space where f.space=${s} and u.state in ('published','pending')
    and (u.valid_until is null or u.valid_until>now()) and (${fin} or (u.audience='business' and u.state='published' and f.superseded_by is null)) order by f.property`
  const history = fin ? await db`select * from audit where space=${s} order by seq desc limit 150` : []
  return { space, objects, links, sources, facts, history, releases: revs }
}

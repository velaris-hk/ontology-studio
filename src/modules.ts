import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { catalog } from '../solutions/catalog.ts'
import { blueprint, slug, verify, version, type Blueprint } from '../modules/contract.ts'
import { chain, defaults, registry, type Entry } from '../modules/registry.ts'
import { intake, intakeMaterial } from './module-intake.ts'
import { lock, saveModel, submit, decide, addObject, addLink, model } from './catalog.ts'
import { audit, type Pool, type DB } from './db.ts'
import { ensure, text, type Actor } from './shared.ts'
import { verifyAccess } from './foundry-workbench.ts'
import { provider } from './model-gateway.ts'
import type { Access } from './access.ts'
import { checkRequest } from './permissions.ts'

const revision = z.number().int().nonnegative()
const source = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('package'), id: slug, version, samples: z.boolean() }),
  intake.extend({ kind: z.literal('materials') }),
])
const ticket = { id: z.uuid(), fingerprint: z.string().length(64) }
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('configure'), revision, aliases: chain }),
  z.strictObject({ action: z.literal('preview'), revision, source }),
  z.strictObject({ action: z.literal('inspect'), revision }),
  z.strictObject({ action: z.literal('submit'), ...ticket }),
  z.strictObject({ action: z.literal('withdraw'), ...ticket }),
  z.strictObject({ action: z.literal('review'), ...ticket, approve: z.boolean(), reason: text }),
])
const hash = (v: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(v, (_, a) =>
        a && typeof a === 'object' && !Array.isArray(a)
          ? Object.fromEntries(Object.entries(a).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
          : a,
      ),
    )
    .digest('hex')

async function apply(
  tx: DB,
  s: string,
  author: Actor,
  reviewer: Actor,
  b: Blueprint,
  note: string,
  reason: string,
) {
  verify(b)
  await saveModel(tx, s, author, { seq: 0, definition: b.definition, note }, true)
  const ids = new Map<string, string>()
  let i = 0
  for (const n of b.nodes) {
    const obj = await addObject(tx, s, author, {
      kind: n.kind,
      namespace: 'initial',
      code: n.code,
      title: n.title,
    })
    ids.set(n.code, obj.id)
    const src = await submit(tx, s, author, {
      objectId: obj.id,
      ref: 'INITIAL-' + ++i,
      title: n.title,
      locator: n.locator,
      excerpt: n.excerpt,
      values: n.values,
      audience: n.audience,
    })
    await decide(tx, s, reviewer, src.id, { decision: 'publish', reason })
  }
  for (const e of b.edges)
    await addLink(tx, s, author, {
      relation: e.relation,
      basis: e.basis,
      fromId: ids.get(e.from),
      toId: ids.get(e.to),
    })
  for (const c of b.cases) {
    const mapped = Object.fromEntries(Object.entries(c.ids).map(([key, code]) => [key, ids.get(code)!]))
    await tx`insert into scenarios(space,code,label,object_ids) values(${s},${c.code},${c.label},${tx.json(mapped)})`
  }
}

export async function modules(db: Pool, s: string, u: Access, body: unknown) {
  const x = command.parse(body)
  checkRequest(u.view.current, '/api/modules', x)
  const issuer = u.identity.issuer,
    policy = u.view.version
  const actor = u.actor
  const member =
    u.identity.user.local && ['demo', 'local_implicit'].includes(u.view.mode) ? actor.id : u.identity.user.key
  const owner = u.view.current.key === 'owner'
  const current = async (tx: DB) => {
    ensure(
      u.spaces.some((w) => w.id === s) &&
        u.identity.user.status === 'active' &&
        u.identity.user.key === u.view.subject &&
        u.session.selected.get(s) === u.view.current.key,
      '工作区或身份已切换',
      403,
    )
    await verifyAccess(tx, s, u)
  }
  await current(db)
  const hub = await registry(s),
    packs = await catalog()
  const pipeline = async (tx: DB) => {
    const [row] = await tx`select issuer,revision,pins from module_pipelines where space=${s}`
    ensure(!row || row.issuer === issuer, '工作区绑定不匹配', 403)
    const pins: Entry[] = row?.pins ?? hub.compose(defaults)
    const valid = pins.every((pin) => isDeepStrictEqual(hub.entries.get(pin.alias), pin))
    return { pins, revision: Number(row?.revision ?? 0), valid }
  }
  const lookup = async (tx: DB) => {
    const [r] =
      await tx`select id,author,state,body,policy,revision,fingerprint,reason,actor from solution_installs
 where space=${s} and issuer=${issuer} order by changed_at desc,id desc limit 1`
    return r
  }
  const prepare = async () => {
    if (x.action !== 'preview' && x.action !== 'inspect') return
    const p = await pipeline(db)
    ensure(p.valid && x.revision === p.revision, '模块组合已变化，请刷新后重试')
    if (x.action === 'inspect') {
      const m = await model(db, s)
      const graph = {
        definition: { types: m.definition.types, links: m.definition.links },
        nodes: [],
        edges: [],
        cases: [],
      }
      return { rev: m.rev, ...(await hub.run(p.pins, { pack: graph })) }
    }
    const [blank] = await db`select 1 from spaces where id=${s} and model_rev=0 and edit_seq=0`
    ensure(blank, '只允许初始化空白工作区')
    const src = x.source
    if (src.kind === 'package') {
      const pack = packs.find((p) => p.id === src.id && p.version === src.version)
      ensure(pack, '方案包版本已变化')
      const graph = src.samples ? pack.blueprint : { ...pack.blueprint, nodes: [], edges: [], cases: [] }
      return {
        title: pack.title,
        package: { id: pack.id, version: pack.version, samples: src.samples, digest: hash(pack) },
        ...(await hub.run(p.pins, { pack: graph })),
      }
    }
    const data = await intakeMaterial(src)
    return {
      title: '自定义本体',
      materials: {
        question: src.question,
        files: src.files.map((f) => ({ name: f.name, digest: hash(f.data) })),
        ai: src.ai,
      },
      ...(await hub.run(p.pins, { data })),
    }
  }
  const result = await prepare()
  // The route or its version may change while remote steps are in flight.
  const fresh = result ? await registry(s) : hub
  return db.begin(async (tx) => {
    const space = await lock(tx, s)
    await current(tx)
    const p = await pipeline(tx)
    const r = await lookup(tx)
    const open = r && ['preview', 'pending'].includes(r.state)
    if (x.action === 'status') {
      const show = r && (owner || r.state === 'pending' || r.state === 'installed')
      const record = show
        ? {
            id: r.id,
            state: r.state,
            title: r.body.title,
            reason: r.reason,
            fingerprint: r.fingerprint,
            mine: r.author === member,
            stale:
              r.policy !== policy ||
              r.revision !== p.revision ||
              !p.valid ||
              !!(open && space.edit_seq) ||
              !!(open && r.body.package && !packs.some((pack) => hash(pack) === r.body.package.digest)),
            ...((open && r.policy === policy) || r.state === 'installed'
              ? {
                  body:
                    r.state === 'installed'
                      ? { title: r.body.title, package: r.body.package, steps: r.body.steps }
                      : r.body,
                }
              : {}),
          }
        : null
      return {
        pipeline: p,
        catalog: Array.from(hub.entries.values()),
        ai: !!provider(),
        record,
        blank: !space.model_rev && !space.edit_seq,
        packs: packs.map(({ id, title, version, description, blueprint: b }) => ({
          id,
          title,
          version,
          description,
          types: b.definition.types.length,
          links: b.definition.links.length,
          samples: b.nodes.length,
          topology: {
            types: b.definition.types.map(({ key, label }) => ({ key, label, fields: [] })),
            links: b.definition.links,
          },
        })),
      }
    }
    if (x.action === 'configure') {
      const pins = hub.compose(x.aliases)
      ensure(!open, '请先处理当前初始化申请')
      if (isDeepStrictEqual(p.pins, pins) && p.revision) return { revision: p.revision }
      ensure(x.revision === p.revision, '其他管理员已调整组合，请刷新')
      const revision = p.revision + 1
      await tx`insert into module_pipelines(space,issuer,revision,pins,actor) values(${s},${issuer},${revision},${tx.json(pins)},${actor.id}) on conflict(space) do update set revision=excluded.revision,pins=excluded.pins,actor=excluded.actor`
      await audit(tx, s, actor.id, '注册模块组合', x.aliases.join(' / '), { revision })
      return { revision }
    }
    if (x.action === 'inspect' || x.action === 'preview') {
      ensure(
        p.valid &&
          p.revision === x.revision &&
          result &&
          p.pins.every((pin) => isDeepStrictEqual(fresh.entries.get(pin.alias), pin)),
        '组合已变更',
      )
      if (x.action === 'inspect') {
        ensure('rev' in result && result.rev === space.model_rev, '模型版本已变更')
        return { steps: result.steps, rev: result.rev }
      }
      ensure(!space.model_rev && !space.edit_seq, '仅空白工作区可安装')
      const fingerprint = hash({ s, issuer, policy, member, pins: p.pins, result })
      if (open && r.fingerprint === fingerprint) return { id: r.id, fingerprint }
      ensure(!open, '已有预览或待审核申请，请先处理')
      const [item] =
        await tx`insert into solution_installs(space,issuer,policy,author,actor,revision,fingerprint,state,body)
 values(${s},${issuer},${policy},${member},${actor.id},${p.revision},${fingerprint},'preview',${tx.json(result)}) returning id`
      await audit(tx, s, actor.id, '预览工作区初始化', item.id, { fingerprint })
      return { id: item.id, fingerprint }
    }
    ensure(r && r.id === x.id && r.fingerprint === x.fingerprint, '未找到当前工作区的申请', 404)
    let state: string,
      reason = '',
      reviewer: string | null = null
    if (x.action === 'withdraw') {
      if (r.state === 'withdrawn') return { state: r.state }
      ensure(open, '申请已完成')
      state = 'withdrawn'
    } else {
      if (x.action === 'submit') {
        ensure(r.author === member, '仅发起人可以提交', 403)
        if (r.state === 'pending') return { state: r.state }
        ensure(r.state === 'preview', '申请状态已变化')
        state = 'pending'
      } else {
        ensure(member !== r.author && actor.id !== r.actor, '需要另一位审核人', 403)
        reviewer = member
        reason = x.reason
        state = x.approve ? 'installed' : 'rejected'
        if (r.state === state && r.reason === reason) {
          const [done] = await tx`select reviewer from solution_installs where space=${s} and id=${x.id}`
          ensure(done.reviewer === member, '申请已处理')
          return { state }
        }
        ensure(r.state === 'pending', '仅可处理待审核申请')
      }
      ensure(
        p.valid && p.revision === r.revision && policy === r.policy && !space.edit_seq && !space.model_rev,
        '授权、模型或组合已变化，请撤回并重新预览',
      )
      ensure(
        hash({ s, issuer, policy, member: r.author, pins: p.pins, result: r.body }) === r.fingerprint,
        '预览内容已变化',
      )
      if (r.body.package)
        ensure(
          packs.some((pack) => hash(pack) === r.body.package.digest),
          '行业包内容已更新，请重新预览',
        )
      if (state === 'installed')
        await apply(
          tx,
          s,
          { id: r.actor, role: 'owner' },
          actor,
          blueprint.parse(r.body.blueprint),
          r.body.title,
          reason,
        )
    }
    await tx`update solution_installs set state=${state},reviewer=${reviewer},reason=${reason},changed_at=now() where space=${s} and id=${r.id}`
    await audit(tx, s, actor.id, '初始化 · ' + state, r.id, { fingerprint: r.fingerprint })
    return { state }
  })
}

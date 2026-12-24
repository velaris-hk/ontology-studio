import { parse } from 'csv-parse/sync'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { addObject, lock, model, submit } from './catalog.ts'
import { ensure, Problem, key, type Actor, type Facts } from './shared.ts'
import { audit, type DB, type Pool } from './db.ts'

// Use exactly the same validations as a real import, including conflicts *within* the file.
// A successful rehearsal must roll back too, including its inbox entries and audit rows.
export async function previewCsv(db: Pool, s: string, a: Actor, input: unknown) {
  ensure(a.role === 'owner', '需要建模管理员权限', 403)
  class Preview extends Error {
    counts: Awaited<ReturnType<typeof importCsv>>
    constructor(counts: Awaited<ReturnType<typeof importCsv>>) {
      super('preview')
      this.counts = counts
    }
  }
  try {
    await db.begin(async (tx) => {
      throw new Preview(await importCsv(tx, s, a, input))
    })
  } catch (e) {
    if (e instanceof Preview) return e.counts
    throw e
  }
  throw new Error('预检事务未回滚')
}

const required = ['namespace', 'code', 'title', 'ref', 'source', 'locator', 'excerpt', 'audience']
export async function importCsv(db: DB, s: string, a: Actor, input: unknown) {
  const x = z.strictObject({ kind: key, csv: z.string().min(1).max(180000) }).parse(input)
  await lock(db, s)
  const m = await model(db, s),
    type = m.definition.types.find((t) => t.key === x.kind)
  ensure(type, '请先发布要导入的类型', 400)
  let rows: { record: string[]; info: { lines: number } }[]
  try {
    rows = parse(x.csv, {
      bom: true,
      info: true,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 16000,
    }) as unknown as typeof rows
  } catch (e) {
    throw new Problem(400, 'CSV 列数或引号有误，请检查第 ' + ((e as { lines?: number }).lines ?? 1) + ' 行')
  }
  ensure(rows.length > 1 && rows.length <= 201, '每次导入 1 到 200 条记录', 400)
  const header = rows.shift()!.record
  const allowed = [...required, 'validUntil', ...type.fields.map((f) => 'prop.' + f.key)]
  ensure(
    header.length === new Set(header).size &&
      required.every((k) => header.includes(k)) &&
      header.every((k) => allowed.includes(k)),
    'CSV 表头缺列、重复或含未知字段，请使用对应模板',
    400,
  )
  let created = 0,
    skipped = 0,
    objects = 0
  for (const { record, info } of rows) {
    try {
      const r = Object.fromEntries(header.map((h, i) => [h, record[i].trim()]))
      const body = { kind: x.kind, ...r }
      const [old] = await db`select body from inbox where space=${s} and actor=${a.id} and idem=${r.ref}`
      if (old) {
        ensure(isDeepStrictEqual(old.body, body), '该来源编号已用于不同内容')
        skipped++
        continue
      }
      const values: Facts = {}
      for (const f of type.fields) {
        const v = r['prop.' + f.key]
        if (!v) continue
        if (f.type === 'boolean') ensure(['true', 'false'].includes(v), f.label + ' 必须填写 true 或 false')
        if (f.type === 'money' || f.type === 'integer') ensure(/^-?\d+$/.test(v), f.label + ' 请填整数')
        values[f.key] = f.type === 'string' ? v : f.type === 'boolean' ? v === 'true' : Number(v)
      }
      const [found] =
        await db`select * from objects where space=${s} and kind=${x.kind} and namespace=${r.namespace} and code=${r.code}`
      ensure(!found || found.title === r.title, '同编号对象名称不一致')
      const obj =
        found ??
        (await addObject(db, s, a, { kind: x.kind, namespace: r.namespace, code: r.code, title: r.title }))
      if (!found) objects++
      const src = await submit(db, s, a, {
        objectId: obj.id,
        title: r.source,
        ref: r.ref,
        locator: r.locator,
        excerpt: r.excerpt,
        audience: r.audience,
        validUntil: r.validUntil || undefined,
        values,
      })
      await db`insert into inbox(space,actor,idem,body,source_id) values(${s},${a.id},${r.ref},${db.json(body)},${src.id})`
      created++
    } catch (err) {
      if (err instanceof Problem || err instanceof z.ZodError) {
        const reason =
          err instanceof Problem ? err.message : '请检查 ' + err.issues.map((i) => i.path.join('.')).join('、')
        throw new Problem(400, '第 ' + info.lines + ' 行有误，整批未写入。' + reason)
      }
      throw err
    }
  }
  await audit(db, s, a.id, '导入 CSV', type.label, { created, skipped, objects })
  return { created, skipped, objects }
}

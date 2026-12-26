import type { Actor } from '../../src/shared.ts'
import { saveModel, submit, decide, addObject, addLink } from '../../src/catalog.ts'
import type { Pool } from '../../src/db.ts'

// Seed only the isolated host fixture. Portable installs go through the generic review transaction.
import { definition, scenarios } from './index.ts'
export { definition, mapping } from './index.ts'
const author: Actor = { id: 'sample-import', role: 'owner' },
  reviewer: Actor = { id: 'sample-audit', role: 'reviewer' }
export async function seed(pool: Pool, extended = false) {
  const s = 'haohu'
  await pool.begin(async (db) => {
    const [created] =
      await db`insert into spaces(id,title) values(${s},'皓湖电商') on conflict do nothing returning id`
    if (!created && !extended) return
    if (created)
      await saveModel(db, s, author, { definition, seq: 0, note: '退款与经营贡献 · 合成样例模型' }, true)
    for (const { line, label, data } of scenarios(extended)) {
      if (
        !created &&
        (!['D1011-L1', 'D1012-L1', 'D1013-L1'].includes(line) ||
          (await db`select code from scenarios where space=${s} and code=${line}`).length)
      )
        continue
      const n = line.slice(1, 5)
      const ids: Record<string, string> = {}
      for (const [kind, [code, values, excerpt]] of Object.entries(data)) {
        const title = definition.types.find((t) => t.key === kind)!.label
        const obj = await addObject(db, s, author, { kind, namespace: 'demo-shop', code, title })
        ids[kind] = obj.id
        const src = await submit(db, s, author, {
          objectId: obj.id,
          ref: 'SRC-' + code,
          title: title + ' · ' + code,
          locator: '演练台账 / ' + code,
          values,
          excerpt,
          audience: ['Period', 'Allocation', 'Reversal'].includes(kind) ? 'finance' : 'business',
        })
        await decide(db, s, reviewer, src.id, { decision: 'publish', reason: '已核对合成数据与场景定义' })
      }
      for (const edge of definition.links)
        if (ids[edge.to])
          await addLink(db, s, author, {
            relation: edge.key,
            fromId: ids[edge.from],
            toId: ids[edge.to],
            basis: '台账关联键 ' + line,
          })
      await db`insert into scenarios(space,code,label,object_ids) values(${s},${line},${label},${db.json(ids)})`
      if (n === '1007')
        await submit(db, s, author, {
          objectId: ids.OrderLine,
          ref: 'MEMO-1007',
          title: '客服跟进记录',
          locator: '跟进日志 / 第 2 行',
          values: { note: '客户希望核验后同步处理进度' },
          excerpt: '处理完毕后请同步进度。',
          audience: 'business',
        })
    }
  })
}

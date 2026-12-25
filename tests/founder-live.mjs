// Owner-only, explicit opt-in. Calls the real Founder worker on two isolated graphs.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
const origin = 'http://127.0.0.1:' + (process.env.STUDIO_PORT || 39850)
async function connect(space) {
  const r = await fetch(origin + '/api/state?space=' + space, { redirect: 'error' })
  const d = await r.json()
  assert.equal(d.access.mode, 'local_implicit')
  if (space === 'haohu') assert.equal(d.integration.name, '皓湖电商 · 本体隔离联调')
  else {
    assert.equal(d.space.title, '独立企业 · 库存样例')
    assert.equal(d.runs.length, 0)
  }
  assert.equal(d.access.current.key, 'owner')
  const headers = {
    cookie: r.headers.get('set-cookie').split(';')[0],
    origin,
    'content-type': 'application/json',
  }
  const request = async (path, body) =>
    fetch(origin + '/api/center/' + path + '?space=' + space, {
      headers,
      method: 'POST',
      body: JSON.stringify(body),
    })
  const post = async (body, expected = 200) => {
    const res = await request('founder', body)
    if (res.status !== expected) throw Error('Founder HTTP ' + res.status + ' ' + (await res.json()).error)
    return res.json()
  }
  const graph = await (await request('foundry', { seq: 0, command: { action: 'status' } })).json()
  assert.ok(graph.release && graph.release.id === graph.published && !graph.changed)
  const read = () => post({ action: 'status' })
  const check = async (q, re) => {
    let before = await read()
    assert.equal(before.release, graph.release.id)
    if (before.messages.length && !process.argv.includes('--read'))
      before = await post({ action: 'new', cursor: before.cursor })
    const body = { action: 'send', cursor: before.cursor, text: q, token: crypto.randomUUID() }
    const sent = process.argv.includes('--read') ? before : await post(body)
    assert.ok(sent.cursor && sent.messages.length > 0)
    if (!process.argv.includes('--read')) assert.equal((await post(body)).cursor, sent.cursor)
    let after = sent
    for (let i = 0; i < 105; i++) {
      const msg = after.messages.at(-1)
      assert.equal(msg.question, q)
      if (msg.status === 'done') {
        assert.equal(msg.questions.length, 0)
        const content = [msg.reply, ...msg.proofs.map((t) => t.text)].join(' ')
        assert.ok(/[\u4e00-\u9fff]/.test(content) && re.test(content), 'missing expected graph answer')
        assert.ok(msg.steps.includes('分析图谱') && msg.proofs.length, 'expected a checked Analyst result')
        assert.equal(after.release, graph.published)
        console.log(
          'PASS',
          space,
          'Chinese Founder answer,',
          msg.steps.length,
          'steps,',
          msg.proofs.length,
          'graph answers',
        )
        return after
      }
      assert.notEqual(msg.status, 'failed')
      await wait(1800)
      after = await read()
    }
    throw Error('Timed out waiting for Founder')
  }
  return { post, read, check }
}
const shop = await connect('haohu'),
  stock = await connect('blank23')
const a = await shop.read(),
  b = await stock.read()
assert.notEqual(a.cursor, b.cursor)
assert.notEqual(a.release, b.release)
for (const [client, other] of [
  [shop, b],
  [stock, a],
]) {
  await client.post({ action: 'new', cursor: other.cursor }, 409)
  await client.post({ action: 'status', threadId: 'not-a-client-field' }, 400)
}
console.log('PASS foreign cursors and raw thread identifiers denied')
await shop.check(
  '请通过分析助手查询已发布图谱。分别比较退货物流、退款到账、成本分摊三个场景的原生工作流与 Agent 的经营贡献。按每案列出金额，不要合并两个入口。',
  /250|245/,
)
await stock.check('请通过分析助手查询当前图谱中每个对象类型各有多少个对象，列出类型名称和数量。', /2|两/)

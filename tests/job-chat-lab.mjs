// Deliberately no public HTTP callback for fixture events. This harness only addresses loopback sinks.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { connection } from '../integrations/zhimai/client.ts'
import { pool } from '../src/db.ts'
import { labBot, receiveFeishu } from '../src/job-feishu.ts'
const stage = process.argv[2]
const space = 'haohu',
  c = connection()
assert.deepEqual(JSON.parse(readFileSync('.local/task-feishu.json', 'utf8')), { mode: 'lab', space })
const db = pool(),
  bot = labBot(space)
try {
  const origin = 'http://127.0.0.1:' + Number(process.env.STUDIO_PORT)
  const resp = await fetch(origin + '/api/state?space=haohu')
  const state = await resp.json()
  assert.ok(
    state.integration?.online &&
      state.integration?.name === '皓湖电商 · 本体隔离联调' &&
      state.access.mode === 'local_implicit',
  )
  const cookie = resp.headers.get('set-cookie').split(';')[0]
  async function settings(action, other = {}) {
    const reply = await fetch(origin + '/api/center/communication?space=haohu', {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...other }),
    })
    const r = await reply.json()
    assert.equal(reply.status, 200, r.error)
    return r
  }
  const send = (text, parent_id, open = 'fixture') =>
    receiveFeishu(db, c, bot, {
      app_id: bot.app,
      tenant_key: bot.tenant,
      sender: { sender_type: 'user', sender_id: { open_id: open } },
      message: {
        message_id: 'om_' + randomUUID(),
        chat_type: 'p2p',
        chat_id: 'oc_fixture',
        parent_id,
        message_type: 'text',
        create_time: String(Date.now()),
        content: JSON.stringify({ text }),
      },
    })
  let view = await settings('read')
  assert.equal(view.bot, 'lab')
  const channels = view.options.filter((t) => t.demo)
  assert.deepEqual(
    channels.map((t) => t.kind),
    ['email', 'feishu', 'webhook'],
  )
  assert.ok(view.policy.channels.every((id) => channels.some((t) => t.id === id)))
  if (stage === 'communications-pair') {
    if (!view.policy.paired) {
      const { code } = await settings('pair', { version: view.policy.version })
      assert.ok(await send(code))
      assert.equal(await send(code), false)
      view = await settings('read')
    }
    if (!view.policy.direct)
      await settings('save', {
        version: view.policy.version,
        channels: channels.map((t) => t.id),
        events: ['progress', 'question', 'failure', 'completion'],
        external: false,
        direct: true,
      })
    assert.ok((await settings('read')).policy.direct)
    console.log('PASS single-use DM binding and three isolated channels')
  } else {
    const id = readFileSync('.local/jobs22-job.txt', 'utf8')
    const messages =
      await db`select d.*,n.demo from studio_deliveries d left join notice_channels n on n.space=d.space and n.id=d.channel where d.space=${space} and d.job=${id}`
    assert.ok(
      messages.length &&
        messages.every(
          (t) =>
            (!t.channel || t.demo) &&
            (t.status === 'sent' ||
              (t.event === 'progress' &&
                t.status === 'canceled' &&
                ['任务已有后续进展', '授权、订阅或任务状态已变化'].includes(t.receipt))),
        ),
    )
    console.log('Superseded progress', messages.filter((t) => t.status === 'canceled').length)
    const dm = messages.find((t) => t.thread && t.event === 'question')
    assert.ok(dm)
    if (stage === 'communications-confirm') {
      const parent = 'om_' + dm.id
      assert.equal(await send('确认', parent, 'stranger'), false)
      assert.equal(await send('确认', 'om_wrong'), false)
      assert.equal(await send('发布', parent), false)
      assert.ok(await send('确认', parent))
      assert.equal(await send('确认', parent), false)
      console.log('PASS Feishu reply, wrong sender, wrong thread, forbidden decision and duplicate rejected')
    } else {
      assert.ok(dm.reply && dm.replied_at)
      for (const event of ['progress', 'question', 'completion']) {
        const rows = messages.filter((t) => t.event === event && t.status === 'sent')
        assert.equal(new Set(rows.map((t) => t.channel)).size, 4)
        console.log(event, rows.length, 'receipts')
      }
    }
  }
} finally {
  await db.end()
}

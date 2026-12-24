import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium, type Browser } from 'playwright-core'
import { firstPolicy } from '../examples/access.ts'
import { seed } from '../examples/haohu.ts'
import type { Connection } from '../integrations/zhimai/client.ts'
import { hostRequest } from '../integrations/zhimai/session.ts'
import { principal } from '../src/access.ts'
import { migrate, pool, type Pool } from '../src/db.ts'
import { labBot, receiveFeishu } from '../src/job-feishu.ts'

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return address.port
}
async function until<T>(read: () => Promise<T | undefined>, what: string) {
  for (let i = 0; i < 120; i++) {
    const result = await read()
    if (result) return result
    await wait(200)
  }
  throw Error('Timed out waiting for ' + what)
}
// Own schema and working directory keep real connector settings and existing cases out of this browser run.
export async function exercise(parent: Pool, c: Connection, cloud: Record<string, string>) {
  const root = process.cwd(),
    url = process.env.DATABASE_URL!
  assert.equal(new URL(url).pathname, '/studio_test')
  const schema = 'sso_' + randomUUID().replaceAll('-', '')
  const tmp = await mkdtemp(join(root, '.local', 'sso-'))
  const screens = join(root, '.local/screens')
  await mkdir(screens, { recursive: true })
  await parent`create schema ${parent(schema)}`
  const source = new URL(url)
  source.searchParams.set('options', '-csearch_path=' + schema)
  process.env.DATABASE_URL = source.toString()
  const db = pool()
  let child: ChildProcess | undefined, browser: Browser | undefined, proxy: Server | undefined
  const workspace = 'haohu',
    origin = 'https://studio.example.invalid'
  try {
    process.chdir(tmp)
    assert.equal((await db`select current_schema() as name`)[0].name, schema)
    await migrate(db)
    await seed(db, true)
    const i = await hostRequest.run({}, () => principal(c, undefined, cloud))
    await db`insert into access_versions(space,version,issuer,policy,author,reason) values('haohu',1,${c.companyId},${db.json(firstPolicy(i.directory, i.user, true))},'owner','test')`
    for (const kind of ['feishu', 'email', 'webhook'])
      await db`insert into notice_channels(space,kind,title,demo,author) values('haohu',${kind},${'测试 ' + kind},true,'test')`
    const link = {
      ...c,
      prefix: 'DEMO',
      version: 'haohu-fixture',
      roleSource: 'pilot',
      connectionId: randomUUID(),
      steps: Array.from({ length: 14 }, (_, i) => ({
        code: 'O' + i,
        name: '测试',
        role: 'fixture',
        mode: 'manual',
      })),
    }
    await mkdir('.local', { mode: 0o700 })
    await writeFile('.local/connection.json', JSON.stringify(link))
    await writeFile('.local/task-feishu.json', JSON.stringify({ mode: 'lab', space: workspace }), {
      mode: 0o600,
    })
    const slot = createServer(),
      port = await listen(slot)
    await new Promise<void>((r) => slot.close(() => r()))
    const base = 'http://127.0.0.1:' + port
    child = spawn(process.execPath, [join(root, 'tests/jobs-provider.mjs')], {
      stdio: 'inherit',
      env: {
        ...process.env,
        LOCAL_STUDIO: '1',
        PORT: String(port),
        ZHIMAI_ORIGIN: c.origin,
        STUDIO_CLOUD_ORIGIN: origin,
        STUDIO_APP_DIR: join(tmp, 'test_apps'),
        HOME: tmp,
      },
    })
    await until(
      async () =>
        fetch(base + '/api/health').then(
          (r) => r.ok,
          () => false,
        ),
      'server',
    )
    assert.equal((await fetch(base + '/api/state')).status, 401)
    assert.equal(
      (
        await fetch(base + '/api/center/delegate', {
          method: 'POST',
          headers: { origin: 'https://wrong.example.invalid', ...cloud },
        })
      ).status,
      403,
    )
    // Emulate the trusted gateway. It replaces identity headers and forwards the canonical browser origin.
    proxy = createServer((req, res) => {
      const upstream = request(
        base + req.url,
        {
          method: req.method,
          headers: {
            ...req.headers,
            ...cloud,
            host: '127.0.0.1:' + port,
            ...(req.headers.origin ? { origin } : {}),
          },
        },
        (reply) => {
          res.writeHead(reply.statusCode!, reply.headers)
          reply.pipe(res)
        },
      )
      res.on('close', () => upstream.destroy())
      upstream.on('error', () => res.destroy())
      req.pipe(upstream)
    })
    const address = 'http://127.0.0.1:' + (await listen(proxy))
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    })
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 860 } })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    await page.goto(address)
    const input = page.getByLabel('业务需求', { exact: true })
    await input.fill('新增一个供应商对象和合作期限属性')
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('授权后台执行')
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('委托有效期').selectOption('1')
    await page.screenshot({ path: join(screens, 'jobs22-grant.png') })
    await dialog.getByRole('button', { name: '授权后台执行' }).click()
    await dialog.getByText('委托已生效。').waitFor()
    await click('接收设置')
    await click('获取一次性绑定码')
    const code = await dialog.locator('code').innerText()
    const send = (text: string, parent_id?: string) =>
      receiveFeishu(db, c, labBot(workspace), {
        app_id: 'fixture',
        tenant_key: 'fixture',
        sender: { sender_type: 'user', sender_id: { open_id: 'test' } },
        message: {
          message_id: randomUUID(),
          parent_id,
          chat_id: 'oc_test',
          message_type: 'text',
          chat_type: 'p2p',
          create_time: String(Date.now()),
          content: JSON.stringify({ text }),
        },
      })
    assert.ok(await send(code))
    await click('检查绑定')
    for (const name of ['接收私聊与追问', '测试 email', '测试 feishu', '测试 webhook'])
      await dialog.getByLabel(name).check()
    await click('保存设置')
    await dialog.getByText(/已保存，新的任务/).waitFor()
    await click('关闭通知与授权')
    assert.ok(await input.inputValue())
    const created = page.waitForResponse((r) => r.url().includes('/center/converse?'))
    await click('发送')
    const { job } = await (await created).json()
    assert.ok(job)
    await context.close()
    const sent = async (event: string) =>
      db`select id,channel from studio_deliveries where space='haohu' and job=${job} and event=${event} and status='sent'`
    const parentMessage = await until(async () => {
      const rows = await sent('question')
      return rows.length === 4 ? rows.find((d) => !d.channel)?.id : undefined
    }, 'question')
    assert.ok(await send('天', 'om_' + parentMessage))
    await until(async () => (await sent('completion')).length === 4, 'completion')
    const [plan] =
      await db`select p.stage,p.body from configuration_plans p join studio_jobs j on j.space=p.space and j.plan=p.id where j.id=${job} and j.state='done'`
    assert.ok(plan?.stage === 'draft' && plan.body.report)
    const next = await browser.newPage({ locale: 'zh-CN' })
    await next.goto(address)
    await next.getByLabel('后台任务', { exact: true }).click()
    await next.getByRole('button', { name: '通知与授权', exact: true }).click()
    await next.getByRole('button', { name: '后台委托' }).click()
    await next.getByRole('button', { name: '撤销委托' }).click()
    await next.getByText('委托已撤销。').waitFor()
    assert.equal(
      (await db`select count(*)::int n from studio_grants where not remote_revoked or sealed is not null`)[0].n,
      0,
    )
  } catch (error) {
    console.log(
      await db`select state,phase,error from studio_jobs`,
      await db`select event,status,count(*) from studio_deliveries group by 1,2`,
    )
    throw error
  } finally {
    process.chdir(root)
    process.env.DATABASE_URL = url
    await browser?.close()
    proxy?.closeAllConnections()
    proxy?.close()
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      await exited
    }
    await db.end()
    await parent`drop schema ${parent(schema)} cascade`
    await rm(tmp, { recursive: true, force: true })
  }
}

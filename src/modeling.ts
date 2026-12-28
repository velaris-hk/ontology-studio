import { randomUUID, createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve, extname, join } from 'node:path'
import { execFile } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { audit, type Pool, type DB } from './db.ts'
import { model, lock, saveModel } from './catalog.ts'
import { ensure, Problem, type Actor, type Model } from './shared.ts'
import { extraction, plan, proposals, reconcile, vote, type Proposal } from './proposals.ts'

export const validFile = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(110)
    .regex(/^[^/\\\x00-\x1f]+\.(?:xlsx?|csv|tsv|docx?|pptx|pdf|md|txt)$/i),
  data: z.string().base64().max(11200000),
})
const options = z.strictObject({
  mode: z.enum(['standard', 'deep']),
  demo: z.boolean().optional(),
  files: z.array(validFile).min(1).max(6).optional(),
})
const sample = ['皓湖演练台账.xlsx', '皓湖退款与经营贡献规范.docx']
const python = resolve('.local/engine/bin/python')
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex')
export function installed() {
  const oa = ['oa-convert', 'ontology-anything'].every((x) => existsSync('.local/bin/' + x))
  const nv = existsSync(python) && existsSync('integrations/modeling/nvidia_semantic.py')
  const deep =
    nv &&
    existsSync('.local/qwen/model.safetensors') &&
    existsSync('.local/qwen/tokenizer_config.json') &&
    existsSync('.local/qwen/config.json')
  return { oa, nv, deep }
}
type Input = { name: string; bytes: Buffer }
export async function parseFiles(
  files: Input[],
  deep: boolean,
  worker: 'extract' | 'implementation' | 'bootstrap' | 'terminology' | 'semantic_advice' | 'semantic_plan',
  orchestrate = false,
  questions?: string[],
) {
  const root = resolve('.local/intake')
  await mkdir(root, { mode: 0o700, recursive: true })
  const dir = await mkdtemp(join(root, 'batch-'))
  try {
    const manifest: { name: string; path: string }[] = []
    for (const [i, f] of files.entries()) {
      const path = join(dir, 'file-' + i + extname(f.name).toLowerCase())
      await writeFile(path, f.bytes, { mode: 0o600, flag: 'wx' })
      manifest.push({ path, name: f.name })
    }
    const output = await new Promise<string>((ok, fail) => {
      const sub = execFile(
        python,
        ['-B', '-s', resolve('integrations/modeling/' + worker + '.py')],
        {
          timeout: deep ? 300000 : 90000,
          maxBuffer: 6 * 1024 * 1024,
          killSignal: 'SIGKILL',
          env: {
            PATH: '/usr/bin:/bin',
            HOME: resolve('.local'),
            TMPDIR: dir,
            LANG: 'en_US.UTF-8',
            HF_HUB_OFFLINE: '1',
            HF_HUB_DISABLE_TELEMETRY: '1',
            TOKENIZERS_PARALLELISM: 'false',
            PYTHONUTF8: '1',
          },
        },
        (error, stdout) => {
          if (error)
            fail(
              new Problem(422, error.killed ? '建模超时，请分批上传' : '本机解析进程不可用，请检查模型和依赖'),
            )
          else ok(stdout)
        },
      )
      sub.stdin?.on('error', () => {})
      sub.stdin?.end(JSON.stringify({ files: manifest, deep, orchestrate, questions }))
    })
    const parsed = JSON.parse(output)
    if (typeof parsed.error === 'string') throw new Problem(422, parsed.error.slice(0, 180))
    return parsed as unknown
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}
export async function analyze(files: Input[], deep: boolean) {
  const result = extraction.parse(await parseFiles(files, deep, 'extract'))
  ensure(
    result.items.every((t) => t.evidence.every((e) => e.file < files.length)),
    '来源定位不完整',
  )
  return result
}

export async function recoverJobs(db: Pool) {
  await db`update modeling_jobs set state='failed',failure='工作台已重启，请重新上传原文件',changed_at=now() where state='running'`
}
export async function modelingState(db: Pool, s: string, a: Actor, id?: string) {
  ensure(a.role === 'owner' || a.role === 'reviewer', '无权读取建模批次', 403)
  const jobs =
    await db`select id,state,mode,base_rev,author,files,created_at,published_rev from modeling_jobs where space=${s} order by created_at desc limit 40`
  const selected = id ? z.uuid().parse(id) : jobs[0]?.id
  const job = selected ? (await db`select * from modeling_jobs where space=${s} and id=${selected}`)[0] : null
  if (id) ensure(job, '未找到该建模批次', 404)
  if (job && !jobs.some((j) => j.id === job.id)) {
    const { id, state, mode, base_rev, author, files, created_at, published_rev } = job
    jobs.push({ id, state, mode, base_rev, author, files, created_at, published_rev })
  }
  if (job?.state === 'pending' && job.base_rev) {
    const [release] = await db`select definition from releases where space=${s} and rev=${job.base_rev}`
    if (release) reconcile(release.definition, job.items)
  }
  return { jobs, job, engines: installed() }
}
async function finish(db: Pool, s: string, a: Actor, id: string, files: Input[], base: Model, deep: boolean) {
  try {
    const result = await analyze(files, deep)
    const items = proposals(base, result.items)
    const state = items.every((t) => t.match === 'same') ? 'unchanged' : 'pending'
    await db.begin(async (tx) => {
      const changed =
        await tx`update modeling_jobs set state=${state},items=${tx.json(items)},stats=${tx.json(result.stats)},warnings=${tx.json(result.warnings)},changed_at=now() where space=${s} and id=${id} and state='running' returning id`
      if (changed.length) await audit(tx, s, a.id, '完成自动建模', id, { total: items.length, state })
    })
  } catch (e) {
    const message = e instanceof Problem ? e.message : '建模输出未通过校验，请检查表头、段落或本机引擎'
    await db.begin(async (tx) => {
      await tx`update modeling_jobs set state='failed',failure=${message},changed_at=now() where space=${s} and id=${id} and state='running'`
      await audit(tx, s, a.id, '建模失败', id, { message })
    })
  }
}
async function pristine(db: DB, s: string) {
  const space = await lock(db, s)
  const base: Model = space.model_rev ? (await model(db, s)).definition : { types: [], links: [] }
  ensure(isDeepStrictEqual(space.draft, base), '存在未发布的手工草稿，请先处理后再建模')
  return { space, base }
}
export async function createJob(db: Pool, s: string, a: Actor, input: unknown) {
  ensure(a.role === 'owner', '仅管理员可上传建模资料', 403)
  const x = options.parse(input)
  ensure(!!x.demo !== !!x.files, '请指定一组资料', 400)
  const files: Input[] = x.demo
    ? await Promise.all(
        sample.map(async (name) => ({ name, bytes: await readFile(resolve('examples/modeling', name)) })),
      )
    : x.files!.map((f) => ({ name: f.name, bytes: Buffer.from(f.data, 'base64') }))
  ensure(
    files.every((f) => f.bytes.length > 0) && files.reduce((n, f) => n + f.bytes.length, 0) <= 8 * 1024 * 1024,
    '材料不能为空，合计最多 8 MB',
    413,
  )
  const meta = files.map((f) => ({ name: f.name, size: f.bytes.length, sha256: sha(f.bytes) }))
  ensure(new Set(meta.map((m) => m.sha256)).size === files.length, '同批包含重复文件', 400)
  const fingerprint = sha(
    [
      x.mode,
      ...meta.map((m) => (/\.(csv|tsv)$/i.test(m.name) ? sha(m.name + '\0' + m.sha256) : m.sha256)).sort(),
    ].join('/'),
  )
  const ready = installed()
  ensure(ready.nv && ready.oa && (x.mode !== 'deep' || ready.deep), '请先安装本机引擎或选择标准模式', 503)
  const id = randomUUID()
  const opened = await db.begin(async (tx) => {
    const { base, space } = await pristine(tx, s)
    const [old] =
      await tx`select id from modeling_jobs where space=${s} and fingerprint=${fingerprint} and (base_seq=${space.edit_seq} or published_rev=${space.model_rev}) and state not in ('failed','rejected') order by created_at desc limit 1`
    if (old) return { id: String(old.id), replay: true, base }
    const [busy] = await tx`select 1 from modeling_jobs where space=${s} and state='running'`
    ensure(!busy, '当前空间已有建模任务在运行')
    await tx`insert into modeling_jobs(space,id,author,base_rev,base_seq,fingerprint,mode,files,state) values(${s},${id},${a.id},${space.model_rev},${space.edit_seq},${fingerprint},${x.mode},${tx.json(meta)},'running')`
    await audit(tx, s, a.id, '提交建模批次', id, { files: files.length, mode: x.mode, rev: space.model_rev })
    return { id, replay: false, base }
  })
  if (!opened.replay)
    void finish(db, s, a, id, files, opened.base, x.mode === 'deep').catch(() =>
      console.error('modeling job could not persist', id),
    )
  return { id: opened.id, replay: opened.replay }
}
const decision = z.strictObject({
  id: z.uuid(),
  note: z.string().trim().min(3).max(120),
  votes: z.array(vote).max(360),
})
export async function changeJob(db: Pool, s: string, a: Actor, input: unknown, action: 'review' | 'publish') {
  const publish = action === 'publish'
  ensure(
    a.role === (publish ? 'owner' : 'reviewer'),
    publish ? '仅管理员可以发布' : '请由另一位资料审核员复核',
    403,
  )
  const x = publish ? decision.omit({ votes: true }).parse(input) : decision.parse(input)
  return db.begin(async (tx) => {
    const { base, space } = await pristine(tx, s)
    const [job] = await tx`select * from modeling_jobs where space=${s} and id=${x.id} for update`
    ensure(job, '未找到该建模批次', 404)
    ensure(
      space.model_rev === job.base_rev && space.edit_seq === job.base_seq,
      '模型已更新，请按当前版本重新提取',
    )
    if (!publish && 'votes' in x) {
      ensure(job.author !== a.id, '不能自审', 403)
      ensure(job.state === 'pending', '当前批次不可审核')
      const votes = decision.parse(x).votes
      const items = reconcile(base, job.items as Proposal[])
      const next = plan(base, x.id, items, votes)
      const state = next ? 'approved' : 'rejected'
      await tx`update modeling_jobs set state=${state},items=${tx.json(items)},decisions=${tx.json(votes)},reviewer=${a.id},review_note=${x.note},changed_at=now() where space=${s} and id=${x.id}`
      await audit(tx, s, a.id, '复核建模批次', x.id, {
        state,
        note: x.note,
        accepted: votes.filter((v) => v.accept).length,
      })
      return { state }
    }
    ensure(job.state === 'approved' && job.reviewer && job.reviewer !== a.id, '须由独立审核员先完成复核')
    const [active] = await tx`select id from runs where space=${s} and state in ('running','waiting') limit 1`
    ensure(!active, '存在运行中或待裁定案件，请办结后再发布')
    const next = plan(base, x.id, job.items, job.decisions)
    ensure(next, '没有可发布的变更')
    const { rev } = await saveModel(tx, s, a, { definition: next, seq: job.base_seq, note: x.note }, true, true)
    await tx`update modeling_jobs set state='published',published_rev=${rev},publish_note=${x.note},changed_at=now() where space=${s} and id=${x.id}`
    await audit(tx, s, a.id, '发布建模批次', x.id, { rev, note: x.note })
    return { state: 'published', rev }
  })
}

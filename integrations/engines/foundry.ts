import { z } from 'zod'
import { ensure } from '../../src/shared.ts'
import { exercises } from './feed.ts'
import { digest, fields, guide, type Snapshot } from './snapshot.ts'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const item = z.object({ id, name: z.string() })
const document = item.extend({
  status: z.string(),
  setId: id,
  sha256: z.string(),
  read: z.object({ state: z.string(), rows: z.string().optional() }).nullish(),
})
const upload = z.object({
  url: z.string(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
})
export const native = 'http://127.0.0.1:39893'
export type Endpoint = { origin: string; storage?: string; workspace: string; ontology: string }
export function foundry(token: string, endpoint?: Endpoint) {
  const origin = endpoint?.origin ?? 'http://127.0.0.1:39894'
  async function request(path: string, data?: object, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE') {
    const verb = method ?? (data ? 'POST' : 'GET')
    const res = await fetch(origin + path, {
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      method: verb,
      body: verb === 'GET' || verb === 'DELETE' ? undefined : JSON.stringify(data ?? {}),
      redirect: 'error',
      signal: AbortSignal.timeout(22000),
    })
    ensure(
      res.ok,
      'Helix ' + path.split('/').at(-1)?.split('?')[0] + ' 返回 ' + res.status + '，请检查工作区与模型设置',
      502,
    )
    return res.json() as Promise<unknown>
  }
  return async function connect() {
    const workspace = endpoint
      ? { id: id.parse(endpoint.workspace) }
      : z
          .object({ workspaces: z.array(z.object({ id, slug: z.string() })) })
          .parse(await request('/v1/workspaces'))
          .workspaces.find((w) => w.slug === 'my-workspace')
    ensure(workspace, 'Helix 工作区无权访问或不存在')
    const workspaceId = workspace.id
    const call = (path: string, data?: object, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE') =>
      request('/v1/workspaces/' + workspace.id + '/foundry' + path, data, method)
    const { ontologies } = endpoint
      ? {
          ontologies: [
            z.object({ ontology: item }).parse(await call('/ontologies/' + id.parse(endpoint.ontology)))
              .ontology,
          ],
        }
      : z.object({ ontologies: z.array(item) }).parse(await call('/ontologies'))
    const targets = ontologies.filter((o) =>
      endpoint ? o.id === endpoint.ontology : o.name === 'Velaris Haohu',
    )
    ensure(targets.length === 1, '请核对 Helix 工作区中的目标本体')
    function bind(ontologyId: string) {
      id.parse(ontologyId)
      const graph = (path: string, data?: object) => call('/ontologies/' + ontologyId + path, data)
      // Fixed read-only tool. Neither tool names nor protocol arguments come from a browser.
      async function mcp(loadId: string, reads: object[], workflowRunId?: string) {
        const response = await fetch(origin + '/mcp', {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(22000),
          headers: {
            accept: 'application/json, text/event-stream',
            authorization: 'Bearer ' + token,
            'content-type': 'application/json',
            'MCP-Protocol-Version': '2025-06-18',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'helix_foundry_read_graph',
              arguments: {
                workspace_id: workspaceId,
                ontology_id: ontologyId,
                load_id: id.parse(loadId),
                reads,
                use_case_run_id: workflowRunId,
              },
            },
          }),
        })
        ensure(response.ok, 'Helix MCP 查询失败', 502)
        const text = await response.text()
        const json = response.headers.get('content-type')?.includes('text/event-stream')
          ? text
              .split(/\r?\n/)
              .find((line) => line.startsWith('data:'))
              ?.slice(5)
          : text
        ensure(json, 'Helix MCP 未返回结果', 502)
        return z
          .object({
            id: z.literal(1),
            result: z.object({
              isError: z.literal(false).optional(),
              structuredContent: z.object({
                ontology_id: z.literal(ontologyId),
                load_id: z.literal(loadId),
                result: z.object({ results: z.array(z.unknown()) }),
              }),
            }),
          })
          .parse(JSON.parse(json)).result.structuredContent.result
      }
      return { ontologyId, graph, mcp }
    }
    async function sandbox(key: string, existing?: string) {
      ensure(!endpoint, '显式绑定不能访问演练沙箱')
      const slug =
        'studio-' +
        z
          .string()
          .regex(/^[a-f0-9]{20}$/)
          .parse(key)
      const name = 'Studio ' + key
      const projects = z
        .object({ projects: z.array(z.object({ id, slug: z.string() })) })
        .parse(await request('/v1/projects?workspaceId=' + workspaceId))
      const project = projects.projects.find((p) => p.slug === 'velaris-haohu')
      ensure(project, '未找到皓湖演练项目')
      const tenantList = async () =>
        z
          .object({ tenants: z.array(z.object({ id, slug: z.string() })) })
          .parse(await request('/v1/tenants?projectId=' + project.id))
          .tenants.find((t) => t.slug === slug)
      let tenant = await tenantList()
      if (!tenant && !existing) {
        await request('/v1/tenants', { projectId: project.id, slug, name })
        tenant = await tenantList()
      }
      ensure(tenant, '方案隔离空间已变化')
      const targetSchema = item.extend({ tenantId: id })
      let target = z
        .object({ ontologies: z.array(targetSchema) })
        .parse(await call('/ontologies'))
        .ontologies.find((t) => t.tenantId === tenant.id)
      if (!target && !existing)
        target = z
          .object({ ontology: targetSchema })
          .parse(await call('/ontologies', { name, tenantId: tenant.id, clientToken: slug })).ontology
      ensure(
        target &&
          target.name === name &&
          target.tenantId === tenant.id &&
          target.id !== targets[0].id &&
          (!existing || target.id === existing),
        '方案图谱归属已变化',
      )
      return bind(target.id)
    }
    async function ai() {
      const { ai } = z
        .object({
          ai: z.object({
            active: z.object({ models: z.object({ draft: z.object({ name: z.string() }) }) }).nullish(),
            default: z.unknown(),
            pending: z.unknown(),
          }),
        })
        .parse(await call('/ai'))
      return { model: ai.active?.models.draft.name || (ai.default ? '默认模型' : ''), checking: !!ai.pending }
    }
    async function uploadSet(name: string, items: string[][]) {
      const { sets } = z.object({ sets: z.array(item) }).parse(await call('/document-sets'))
      const set =
        sets.find((t) => t.name === name) ??
        z
          .object({ set: item })
          .parse(
            await call('/document-sets', {
              name,
              description: endpoint ? 'Studio' : 'Synthetic Studio exercise. Integer fen.',
            }),
          ).set
      const send = async (name: string, mediaType: string, body: string) => {
        const sha256 = digest(body)
        const created = z.object({ document, upload: upload.nullish() }).parse(
          await call('/documents', {
            setId: set.id,
            name,
            mediaType,
            sizeBytes: String(Buffer.byteLength(body)),
            sha256,
            clientToken: 'studio-' + (endpoint ? digest(set.id + ':' + sha256) : sha256).slice(0, 32),
          }),
        )
        const doc = created.document
        ensure(doc.setId === set.id && doc.sha256 === sha256, 'Helix 已有同名资料或文件归属不一致')
        if (!created.upload) return doc
        const ticket = created.upload
        const url = new URL(ticket.url)
        ensure(
          url.origin === (endpoint ? endpoint.storage : 'http://localhost:8333') &&
            !url.username &&
            !url.password &&
            Object.keys(ticket.headers).every(
              (h) => h.toLowerCase() === 'content-type' || h.toLowerCase().startsWith('x-amz-'),
            ),
          '上传地址或请求头不在允许范围内',
        )
        const res = await fetch(url, {
          method: 'PUT',
          body,
          headers: ticket.headers,
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        })
        ensure(res.ok, 'Helix 上传失败，请检查对象存储')
        const done = z.object({ document }).parse(await call('/documents/' + doc.id + ':complete', {})).document
        ensure(done.id === doc.id && done.setId === set.id && done.sha256 === sha256, 'Helix 文件校验失败')
        return done
      }
      const docs = []
      for (const [filename, mime, body] of items) docs.push(await send(filename, mime, body))
      return { set: set.id, docs: docs.map((d) => d.id) }
    }
    async function files(s: Snapshot) {
      const csv =
        [Object.keys(fields), ...exercises(s).map((row) => Object.values(row))]
          .map((row) => row.join(','))
          .join('\n') + '\n'
      return uploadSet('Velaris ' + s.tag, [
        ['reviews.csv', 'text/csv', csv],
        ['guide.md', 'text/markdown', guide + s.tag + '\n'],
      ])
    }
    async function ready(ref: Files, s: Snapshot) {
      const docs = await Promise.all(
        ref.docs.map(
          async (key) => z.object({ document }).parse(await call('/documents/' + id.parse(key))).document,
        ),
      )
      ensure(docs.length === 2 && docs.every((d) => d.setId === ref.set), '请重新同步专用文档集')
      ensure(!docs.some((d) => d.read?.state.endsWith('FAILED')), 'Helix 文件读取失败，请在原生资料页查看')
      return (
        docs.every((d) => d.read?.state === 'FOUNDRY_FILE_READ_STATE_READY') &&
        Number(docs[0].read?.rows) === s.rows.length
      )
    }
    return { workspaceId, ...bind(targets[0].id), sandbox, uploadSet, call, ai, files, ready }
  }
}
export type Foundry = Awaited<ReturnType<ReturnType<typeof foundry>>>
export type Files = { set: string; docs: string[] }

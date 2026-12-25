import { ensure } from './shared.ts'
import { lstat, readFile } from 'node:fs/promises'
import { z } from 'zod'
import { foundry } from '../integrations/engines/foundry.ts'
import { digest } from '../integrations/engines/snapshot.ts'
export async function privateFile(name: string) {
  const path = new URL('../.local/' + name, import.meta.url)
  const info = await lstat(path)
  ensure(info.isFile() && !(info.mode & 0o077) && info.size < 4096, '请核对引擎配置文件权限')
  return (await readFile(path, 'utf8')).trim()
}

const key = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const origin = z.url().refine((s) => {
  const u = new URL(s)
  return (
    s === u.origin &&
    (u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)))
  )
})
const grant = z.strictObject({
  key,
  name: z.string().trim().min(1).max(96),
  issuer: z.string().min(1),
  space: z.string().min(1),
  origin,
  storage: origin.optional(),
  workspace: key,
  ontology: key,
  credential: key,
})
export type Target = z.infer<typeof grant>
export const fingerprint = (t: Target) => digest(JSON.stringify(t))
export const workspaceKey = (t: Target) => digest(JSON.stringify([t.origin, t.workspace]))
export function allowedTargets(input: unknown, space: string, issuer: string) {
  const list = z.array(grant).parse(input)
  const owners = new Map<string, string>()
  const keys = new Set<string>()
  for (const item of list) {
    const wk = workspaceKey(item),
      owner = JSON.stringify([item.issuer, item.space])
    ensure(
      !keys.has(item.key) && (!owners.has(wk) || owners.get(wk) === owner),
      'Helix 目标存在重复或跨组织授权，请联系管理员',
    )
    keys.add(item.key)
    owners.set(wk, owner)
  }
  return list.filter((t) => t.space === space && t.issuer === issuer)
}
export async function inventory(space: string, issuer: string) {
  const path = process.env.STUDIO_FOUNDRY_TARGETS || new URL('../.local/foundry-targets.json', import.meta.url)
  const info = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (!process.env.STUDIO_FOUNDRY_TARGETS && e.code === 'ENOENT') return null
    throw e
  })
  if (!info) return []
  ensure(info.isFile() && !(info.mode & 0o077) && info.size < 1024 * 1024, '请检查 Helix 授权清单权限')
  return allowedTargets(JSON.parse(await readFile(path, 'utf8')), space, issuer)
}
export async function openTarget(t: Target) {
  return foundry(await privateFile(t.credential + '.key'), t)()
}

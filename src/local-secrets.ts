import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
async function master() {
  const path = '.local/verification.key'
  try {
    await writeFile(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  return readFile(path)
}
export async function seal(id: string, a: object) {
  if (!Object.keys(a).length) return null
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', await master(), iv)
  cipher.setAAD(Buffer.from(id))
  const payload = Buffer.concat([cipher.update(JSON.stringify(a), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString('base64')
}
export async function unlock(id: string, data: string | null): Promise<unknown> {
  if (!data) return {}
  const raw = Buffer.from(data, 'base64'),
    cipher = createDecipheriv('aes-256-gcm', await master(), raw.subarray(0, 12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(raw.subarray(12, 28))
  return JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString('utf8'))
}

import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createPublisher, seal, validateRelease, envelope, digestOf } from '../modules/market.ts'
import { examples } from '../solutions/market.ts'

const [action, file, key, target] = process.argv.slice(2)
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const write = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
switch (action) {
  case 'init': {
    if (!file) throw Error('Choose a new private directory outside source control')
    await mkdir(file, { recursive: false, mode: 0o700 })
    const keys = createPublisher()
    await writeFile(join(file, 'signing.pem'), keys.privateKey, { flag: 'wx', mode: 0o600 })
    await write(join(file, 'publisher.json'), {
      id: 'example',
      name: 'Example Studio',
      publicKey: keys.publicKey,
      spaces: ['studio'],
      routes: [],
    })
    for (const r of examples())
      await write(join(file, r.item.kind + '-' + (r.item.manifest ?? r.item.pack).version + '.json'), {
        ...r,
        publisher: 'example',
      })
    console.log('Created signing.pem (private), publisher.json and four examples')
    break
  }
  case 'validate': {
    console.log(digestOf(validateRelease(await read(file))))
    break
  }
  case 'sign': {
    const data = seal(await read(file), await readFile(key, 'utf8'))
    await write(target, data)
    console.log(digestOf(data.release))
    break
  }
  case 'sandbox':
  case 'publish': {
    const doc = envelope.parse(await read(file))
    const url = new URL(action === 'sandbox' ? '/v1/market/sandbox' : '/v1/market/releases', key)
    if (
      url.username ||
      url.password ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    )
      throw Error('Use HTTPS or loopback')
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(doc),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    const result = await res.json()
    if (!res.ok || result.digest !== digestOf(doc.release))
      throw Error(result.error || 'Publication was not acknowledged')
    if (action === 'sandbox') console.log(JSON.stringify(result))
    else console.log(result.version, result.digest)
    break
  }
  default:
    throw Error(
      'Use init <dir>, validate <release>, sign <release> <private-key> <new-file>, sandbox <signed-file> <studio-origin>, or publish <signed-file> <studio-origin>',
    )
}

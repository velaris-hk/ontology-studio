// Apply only to the Studio-owned copy of the pinned Apache-2.0 Helix client.
// The locale stores UTF-16 source ranges, text and expression ranges. Never eval translations.
import { readFile, writeFile, cp, lstat, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = join(root, '.local/upstream/helix-foundry-2ce501bded6a76110ca212a47a4f5a382897c8bd')
const dest = join(root, '.local/founder-site')
const map = JSON.parse(await readFile(join(root, 'integrations/founder/zh-CN.json'), 'utf8'))
const hash = (v) => createHash('sha256').update(v).digest('hex')
const label = '// Modified for Simplified Chinese by Ontology Studio. See integrations/founder/NOTICE.\n'
function translate(raw, labels) {
  const used = new Set()
  function span(start, end) {
    let cursor = start,
      out = ''
    for (const row of labels) {
      const [from, to, kind, zh, parts = []] = row
      if (from < cursor || to > end) continue
      assert(from < to && typeof zh === 'string')
      used.add(from)
      out += raw.slice(cursor, from)
      if (kind === 'jsx') {
        assert(!/[<>{}]/.test(zh))
        out += zh
      } else if (kind === 'tpl') {
        const args = parts.map(([a, b]) => {
          assert(a > from && a < b && b < to)
          return span(a, b)
        })
        assert(!/[`\\$]/.test(zh))
        assert.deepEqual(
          [...zh.matchAll(/\{(\d+)\}/g)].map((v) => Number(v[1])).sort(),
          args.map((_, i) => i).sort(),
        )
        out += '`' + zh.replace(/\{(\d+)\}/g, (_, i) => '${' + args[Number(i)] + '}') + '`'
      } else {
        assert.equal(kind, 'str')
        out += JSON.stringify(zh)
      }
      cursor = to
    }
    return out + raw.slice(cursor, end)
  }
  const text = span(0, raw.length)
  assert.equal(used.size, labels.length)
  return text
}
function customize(name, text) {
  if (name === 'areas/ontology/founder-page.tsx')
    return text.replace('你想了解什么 {name}?', '你想了解 {name} 的哪些信息？')
  if (name === 'areas/ontology/founder-suggestions.tsx')
    return text.replace('  founderSuggestionsView,', '  founderSuggestionsView, founderSuggestions,').replace(
      '            cards(t.cards)',
      `            t.cards.some(c => !/[一-龥]/.test(c.prompt)) ? <>
              {cards(founderSuggestions(name, versioned).filter(c => c.kind === t.kind).slice(0, SUGGESTION_CARDS))}
              <details><summary>查看资料中的原文建议</summary>{cards(t.cards)}</details>
            </> : cards(t.cards)`,
    )
  if (name === 'areas/ontology/founder-model.ts')
    return text
      .replaceAll('"en-GB"', '"zh-CN"')
      .replace('return "now"', 'return "刚刚"')
      .replace('}m`', '} 分钟前`')
      .replace('}h`', '} 小时前`')
      .replace('}d`', '} 天前`')
      .replace('}w`', '} 周前`')
  if (name === 'areas/agent/model.ts') return text.replace('MAX_MESSAGE = 4000', 'MAX_MESSAGE = 3960')
  if (name !== 'areas/agent/queries.ts') return text
  // Keep the wire protocol and all native confirmations intact. Strip only our own leading language hint.
  return text
    .replace(
      'export async function sendAgentMessage(',
      'const language = "请用简体中文回答、追问并说明操作影响。\\n";\nexport async function sendAgentMessage(',
    )
    .replace(
      'const zone = Intl.',
      'if (body.text) body = { ...body, text: language + body.text };\n  const zone = Intl.',
    )
    .replace(
      'jobSeen("agent_turn", r.turns || []);',
      'for (const t of r.turns || []) { if (t.text?.startsWith(language)) t.text = t.text.slice(language.length); }\n      jobSeen("agent_turn", r.turns || []);',
    )
    .replace(
      'const body: EditAgentTurnRequest = { text };',
      'const body: EditAgentTurnRequest = { text: language + text };',
    )
    .replaceAll('  return r;\n}', (m, at, str) =>
      /AgentTurnResponse>/.test(str.slice(str.lastIndexOf('export ', at), at))
        ? '  if (r.turn.text?.startsWith(language)) r.turn.text = r.turn.text.slice(language.length);\n  return r;\n}'
        : m,
    )
}
const output = []
for (const [path, { sha256, labels }] of Object.entries(map)) {
  assert(/^[a-zA-Z0-9/-]+\.tsx?$/.test(path))
  const rel = 'src/web/' + path
  const raw = await readFile(join(source, rel), 'utf8')
  assert.equal(hash(raw), sha256, 'Helix version mismatch in ' + path)
  output.push([rel, label + customize(path, translate(raw, labels))])
}
// Keep Next's trace within this installation. Resolve the SDK's import-only React export
// when building the optional client with webpack.
const next = await readFile(join(source, 'next.config.ts'), 'utf8')
assert(next.includes('const nextConfig: NextConfig = {'))
output.push([
  'next.config.ts',
  label +
    next.replace(
      'const nextConfig: NextConfig = {',
      `const nextConfig: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  webpack(config) {
    config.resolve.alias["@databuddy/sdk/react$"] = process.cwd()+"/node_modules/@databuddy/sdk/dist/react/index.mjs"
    return config
  },`,
    ),
])
if (process.argv.includes('--check')) {
  for (const [rel, expected] of output)
    assert.equal(hash(await readFile(join(dest, rel))), hash(expected), 'Changed translation ' + rel)
} else {
  const dir = await lstat(dest).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (!dir) {
    await mkdir(dest, { recursive: true })
    await cp(source, dest, {
      recursive: true,
      filter: (p) => !p.endsWith('/node_modules') && !p.endsWith('/.git'),
    })
  } else assert(dir.isDirectory())
  for (const [rel, text] of output) {
    const path = join(dest, rel)
    assert((await lstat(path)).isFile())
    const before = await readFile(path, 'utf8')
    assert(
      before.startsWith(label) || before === (await readFile(join(source, rel), 'utf8')),
      'Local changes in ' + path,
    )
    await writeFile(path, text)
  }
}
console.log(
  output.length,
  'Helix UI files ·',
  Object.values(map).reduce((n, x) => n + x.labels.length, 0),
  'localized labels',
)

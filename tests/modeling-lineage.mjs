// Only GET requests. Check the current Haohu fixture against its actual signed decision history.
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const port = Number(process.env.STUDIO_PORT)
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, 'Set STUDIO_PORT to the isolated lab port')
const base = 'http://127.0.0.1:' + port
let cookie
async function get(path, query = {}) {
  const url = new URL('/api/' + path, base)
  url.search = new URLSearchParams({ space: 'haohu', ...query }).toString()
  const res = await fetch(url, {
    headers: cookie ? { cookie } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  assert.ok(res.ok, path + ' HTTP ' + res.status)
  cookie ??= res.headers.get('set-cookie')?.split(';')[0]
  return res.json()
}
const state = await get('state')
assert.equal(state.integration?.name, '皓湖电商 · 本体隔离联调')
assert.ok(state.integration.online && state.access.mode === 'local_implicit')
const { active } = await get('rules/state')
assert.ok(active, 'No published program')
const { version } = await get('rules/state', { rev: String(active) })
assert.ok(
  version.state === 'published' &&
    version.reviewer &&
    version.reviewer !== version.author &&
    version.reviewer !== version.publisher,
)
assert.equal(version.report.passed, version.report.total)
const model = state.releases.find((t) => t.rev === version.model_rev)
assert.equal(model?.rev, state.space.model_rev)
const checks = [
  ['O04', '退货运单匹配', 'ReturnParcel.matched == true'],
  ['O09', '到账金额一致', 'Receipt.paidBack == Receipt.approved'],
  ['R12', '未分摊上限', 'Allocation.unallocated <= 1000'],
]
let batch
const entries = ['native', 'agent']
for (const [node, label, expression] of checks) {
  const rules = version.program.filter((t) => t.binding?.node === node && t.binding.pass === 'resume')
  assert.equal(rules.length, 1, node)
  const [rule] = rules
  assert.ok(rule.source, node + ' has no published clause link')
  assert.equal(rule.expression, expression)
  assert.deepEqual(rule.binding.entries.slice().sort(), ['agent', 'native'])
  const clause = model.definition.rules?.find((t) => t.key === rule.source)
  assert.ok(clause?.batch && clause.label === label, node + ' is linked to a different clause')
  batch ??= (await get('modeling/state', { id: clause.batch })).job
  assert.equal(batch.id, clause.batch)
  assert.equal(batch.state, 'published')
  assert.equal(batch.published_rev, model.rev)
  assert.ok(batch.reviewer && batch.reviewer !== batch.author)
  assert.ok(batch.decisions.some((d) => d.id === clause.candidate && d.accept))
  const candidate = batch.items.find((t) => t.id === clause.candidate)
  assert.equal(candidate.rule, clause.statement)
  const file = '补证条件.csv'
  const row = checks.findIndex((t) => t[0] === node) + 2
  const data = await readFile(new URL('../examples/modeling/' + file, import.meta.url), 'utf8')
  assert.equal(data.split('\n')[row - 1], ['全局', label, clause.statement].join(','))
  assert.ok(
    candidate.evidence.some((e) => batch.files[e.file].name === file && e.at === '第 ' + row + ' 行 · 第 3 列'),
  )
}
for (const name of ['皓湖退款与经营贡献规范.docx', '皓湖演练台账.xlsx', '补证条件.csv']) {
  const data = await readFile(new URL('../examples/modeling/' + name, import.meta.url))
  assert.equal(
    batch.files.find((f) => f.name === name)?.sha256,
    createHash('sha256').update(data).digest('hex'),
    name,
  )
}
assert.equal(batch.mode, 'deep')
assert.equal(batch.stats.oaDocuments, 1)
assert.equal(batch.stats.tables, 7)
assert.equal(batch.stats.llm, 6)
assert.equal(batch.stats.nvMapped, 0)
assert.ok(batch.stats.verified > 0 && batch.stats.prose > 0)
const signed = state.runs.filter(
  (r) => r.state === 'accepted' && !r.invalid && r.rule_rev === active && r.source_mode === 'synthetic',
)
for (const entry of entries) {
  const chain = signed.find((r) => r.scenario === 'D1013-L1' && r.entry === entry)
  assert.ok(chain, entry + ' needs an accepted three-node case under the linked program')
  assert.equal(chain.summary.contribution, 24500)
  assert.deepEqual(
    chain.supplements.map((t) => t.node),
    checks.map((t) => t[0]),
  )
  for (const [node] of checks) {
    const rule = version.program.find((t) => t.binding?.node === node && t.binding.pass === 'resume')
    const scenario = { O04: 'D1011-L1', O09: 'D1010-L1', R12: 'D1012-L1' }[node]
    const single = signed.find((r) => r.scenario === scenario && r.entry === entry)
    assert.ok(single, entry + ' needs an accepted ' + node + ' case')
    for (const run of [single, chain]) {
      const calls = run.calls.filter((t) => t.rule_key === rule.step)
      assert.deepEqual(
        calls.map((t) => t.effect),
        ['need', 'resume'],
      )
      for (const call of calls) {
        assert.equal(call.rule_rev, active)
        assert.equal(call.model_rev, model.rev)
        assert.ok(call.binding_id)
        assert.deepEqual(call.field_map, rule.binding.map)
      }
      assert.equal(run.summary.contribution, 24500)
      assert.ok(
        run.supplements.some((t) => t.node === node && t.state === 'approved' && t.author !== t.reviewer),
      )
    }
    console.log(entry, node, 'need → resume → reviewed clause → source row')
  }
}
assert.equal((await get('rules/state')).active, active)
console.log('PASS both entries, same reviewed batch, model', model.rev, 'rule release', active)

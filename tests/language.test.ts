import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { english, count, initializeLanguage, language, searchText, subscribe, t } from '../web/i18n/locale.ts'
import { jsx, jsxs } from '../web/i18n/jsx-runtime.ts'
import messages from '../web/i18n/en.json' with { type: 'json' }

const han = /\p{Script=Han}/u

test('the English catalog has nonempty translations without CJK text', () => {
  for (const [source, value] of Object.entries(messages)) {
    assert.ok(value.trim(), source)
    assert.doesNotMatch(value, han, source)
    assert.equal(english(source), value, source)
  }
})

test('static JSX captions, placeholders and accessible names have English copy', () => {
  const root = new URL('../web/', import.meta.url)
  const missing: string[] = []
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))) {
    const code = readFileSync(new URL(file, root), 'utf8')
    const js = transformSync(code, { loader: 'tsx', jsx: 'automatic', charset: 'utf8' }).code
    // Check plain literal props in the same JSX representation as the browser build.
    const literals = /(?:children|title|placeholder|alt|label|"aria-label"):\s*("(?:[^"\\]|\\.)*")/gu
    for (const [, literal] of js.matchAll(literals)) {
      const source = JSON.parse(literal).trim()
      if (han.test(english(source))) missing.push(file + ' ' + source)
    }
  }
  assert.deepEqual(missing, [])
})

test('compound captions preserve IDs, whitespace, amounts and unknown names', () => {
  assert.equal(english('  已发布 v42  '), '  Published v42  ')
  assert.equal(english('  保存草稿\n'), '  Save draft\n')
  assert.equal(english('¥2.50 · O04'), '¥2.50 · O04')
  assert.equal(english('1 种关联'), '1 link type')
  assert.equal(english('2 种关联'), '2 link types')
  assert.equal(english('对象雾山研究所'), '对象雾山研究所')
  assert.equal(english('__proto__'), '__proto__')
  assert.equal(count(1, 'entry', 'entries'), '1 entry')
  assert.equal(count(2, 'entry', 'entries'), '2 entries')
})

test('host attributes change while values, component props and original text stay untouched', (ctx) => {
  for (const [key, value] of Object.entries({
    location: { search: '?lang=en' },
    document: { documentElement: { lang: '' }, title: '' },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    ctx.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key))
  }
  const calls: string[] = []
  const stop = subscribe(() => calls.push(language()))
  assert.equal(t('保存草稿'), '保存草稿')
  initializeLanguage()
  stop()
  assert.deepEqual(calls, ['en'])
  assert.equal(searchText('企业运行').includes('enterprise runtime'), true)
  const props = { 'aria-label': '保存草稿', value: '保存草稿', children: '保存草稿' }
  assert.deepEqual(jsx('button', props).props, { ...props, 'aria-label': 'Save draft', children: 'Save draft' })
  assert.deepEqual(jsx('option', { children: '保存草稿' }).props, { children: 'Save draft', value: '保存草稿' })
  assert.deepEqual(jsx('textarea', { children: '保存草稿' }).props, { children: '保存草稿' })
  assert.deepEqual(jsx(() => null, props).props, props)
  assert.deepEqual(jsx('span', { ...props, translate: 'no' }).props, { ...props, translate: 'no' })
  assert.deepEqual(jsxs('div', { children: ['保存草稿', 7] }).props, { children: ['Save draft', 7] })
})

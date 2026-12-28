import assert from 'node:assert/strict'
import { p, cc } from './studio-browser.mjs'

// Leave room for the real sticky header and keep all four sides of the sheet in view.
export async function capture(panel, name) {
  const previous = p.viewportSize()
  const inset = previous.width <= 760 ? 16 : 32
  const { height } = await panel.boundingBox()
  await p.setViewportSize({ ...previous, height: Math.max(previous.height, Math.ceil(height) + 260) })
  try {
    await p.mouse.move(1, 1)
    await panel.evaluate(async (el) => {
      await document.fonts.ready
      el.scrollIntoView({ block: 'center', behavior: 'instant' })
    })
    const box = await panel.boundingBox()
    const size = await panel.evaluate((el) => {
      const s = getComputedStyle(el)
      return [
        parseInt(s.paddingLeft),
        parseInt(s.paddingRight),
        el.scrollWidth <= el.clientWidth + 1,
        el.contains(
          document.elementFromPoint(el.getBoundingClientRect().left + 24, el.getBoundingClientRect().top + 24),
        ),
      ]
    })
    assert.deepEqual(size, [inset, inset, true, true], name)
    const edge = Math.min(14, Math.floor(box.x), Math.floor(previous.width - box.x - box.width))
    await p.screenshot({
      path: '.local/screens/' + name + '.png',
      animations: 'disabled',
      clip: { x: box.x - edge, y: box.y - edge, width: box.width + 2 * edge, height: box.height + 2 * edge },
    })
  } finally {
    await p.setViewportSize(previous)
  }
}

export async function ask(q) {
  const input = cc.locator('.cc-compose textarea:visible').last()
  await input.fill(q)
  const sent = p.waitForResponse(
    (res) => res.url().includes('/api/workspace?') && res.request().postDataJSON()?.question === q,
  )
  await input.locator('xpath=ancestor::form').locator('button[type=submit], button.primary').last().click()
  const response = await sent
  assert.equal(response.status(), 200, (await response.text()).slice(0, 100))
  await cc
    .locator('.ws-user')
    .getByText(q, { exact: true })
    .or(cc.locator('.ws-user').filter({ hasText: q }))
    .first()
    .waitFor()
  return response.json()
}

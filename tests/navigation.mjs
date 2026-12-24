import assert from 'node:assert/strict'

// Extra workspaces start owner-only. Assign test identities explicitly through the normal access policy.
export async function prepareReviewers(page, base, space) {
  assert.match(space, /^lab-[a-f0-9]{8}$/)
  const request = async (path, data = {}) => {
    const response = await page.request.post(base + '/api/access/' + path + '?space=' + space, {
      headers: { origin: base },
      data,
    })
    const result = await response.json()
    assert.equal(response.status(), 200, result.error)
    return result
  }
  const { mode, self, policy, version } = await request('overview')
  assert.equal(mode, 'demo')
  const mapping = policy.mappings.find((row) => row.member === self)
  assert.deepEqual(mapping.profiles, ['owner'])
  mapping.profiles.push('reviewer', 'viewer')
  await request('publish', { previous: version, policy, reason: '独立测试工作区分配审核员及访客' })
}

// Exercise the same two levels on desktop, folded sidebars and touch layouts.
export async function navigate(page, name) {
  const nav = page.locator('nav[aria-label="工作台"]')
  await nav.waitFor({ state: 'attached' })
  if (!(await nav.isVisible())) await page.getByLabel('导航菜单', { exact: true }).click()
  const item = nav.locator('button[title="' + name + '"]')
  await item.waitFor({ state: 'attached' })
  if (!(await item.isVisible()))
    await nav
      .locator('.nav-group')
      .filter({ has: page.locator('button[title="' + name + '"]') })
      .locator('.nav-parent')
      .click()
  await item.click()
}

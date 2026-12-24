import assert from 'node:assert/strict'

// Older, isolated acceptance sequences inspect a proposal immediately after submitting a prompt.
// Wait for their named checkpoint, including the original clarification flow. Only a dedicated
// pilot may explicitly accept simulated impact. Graph questions always require an operator.
export async function proposalResult(page, request, ack, { fixture = false, early = false } = {}) {
  if (!ack.job) return ack
  const start = Date.now()
  while (Date.now() - start < 1300000) {
    const job = await request('center/job', { id: ack.job })
    if (job.state === 'failed' || job.state === 'superseded') throw Error(job.error ?? job.state)
    if (job.result) {
      await page.locator('.job-track').waitFor({ state: 'detached' })
      return { reading: job.result }
    }
    if (job.question?.kind === 'confirm' && fixture) {
      assert.equal(
        (await (await page.request.get(new URL('/api/state?space=haohu', page.url()).href)).json()).integration
          ?.name,
        '皓湖电商 · 本体隔离联调',
      )
      await page.getByRole('button', { name: '确认并继续', exact: true }).click()
      await page.locator('.job-track[data-job-state=waiting]').waitFor({ state: 'detached' })
      continue
    }
    if (job.question && job.question.kind !== 'clarify') throw Error(job.question.message)
    if (job.plan && (job.state === 'waiting' || job.state === 'done' || (early && job.phase !== 'interpret'))) {
      const p = (await request('center/overview', { selected: job.plan })).plans.find((p) => p.id === job.plan)
      assert.ok(p && p.revision === job.revision)
      await page.waitForFunction((id) => document.querySelector('[aria-label="配置方案"]')?.value === id, p.id)
      if (job.state === 'done') await page.locator('.job-track[data-job-state=done]').waitFor()
      return { id: p.id, stage: p.stage }
    }
    await page.waitForTimeout(700)
  }
  throw Error('Background job did not complete within the pilot window')
}

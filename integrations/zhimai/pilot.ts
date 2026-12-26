// The legacy host adapter is explicitly provisioned for one isolated tenant.
// A package installation is never a host grant.
export const pilotSpace = 'haohu'

import type { Pool } from '../../src/db.ts'
export { mapping } from '../../solutions/haohu/index.ts'
export async function preparePilot(db: Pool, connected: boolean) {
  const { seed } = await import('../../solutions/haohu/pilot.ts')
  const { seedReceipts } = await import('../../src/feed-lab.ts')
  await seed(db, connected)
  await seedReceipts(db)
}

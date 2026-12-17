// Only the Miniflare storage tests use this entry point. The production
// bundle has no imports of this module or test paths in its routing table.
import type { DurableObjectState, Request } from '@cloudflare/workers-types'
import { PublicVault as Base, type Env } from './publicWorker'
import { IDLE_MS, PublicStore } from './publicStore'
export { default } from './publicWorker'

export class PublicVault extends Base {
  constructor(private readonly fixture: DurableObjectState, env: Env) {
    super(fixture, env)
  }

  override async fetch(request: Request) {
    const { pathname, searchParams } = new URL(request.url)
    if (request.method === 'POST' && pathname === '/legacy') {
      const body = await request.json()
      const store = new PublicStore(this.fixture.storage)
      const response = store.store(searchParams.get('group')!, undefined, body)
      await store.schedule()
      return response
    }
    if (request.method !== 'GET') return super.fetch(request)
    const { sql } = this.fixture.storage
    const now = Date.now()
    const group = searchParams.get('group')
    if (pathname === '/seed' || pathname === '/recent') {
      const recent = pathname === '/recent'
      for (let i = 0; i < (recent ? 12 : 99); i++) {
        sql.exec('INSERT INTO groups_v2 VALUES (?, ?, ?, ?)', 'fixture' + i, '{}', recent ? now : now - 120000, now + IDLE_MS)
      }
    }
    if (pathname === '/expire' || pathname === '/near') {
      sql.exec('UPDATE poll_activity SET expires = ? WHERE gid = ?', now + (pathname === '/near' ? 60000 : -1), group)
      sql.exec('UPDATE groups_v2 SET expires = ? WHERE gid = ?', now + (pathname === '/near' ? 60000 : -1), group)
    }
    if (pathname === '/alarm') await this.alarm()
    const detail = sql.exec(`SELECT
      (SELECT COUNT(*) FROM groups_v2) AS active,
      (SELECT COUNT(*) FROM snapshot WHERE gid = ?) AS parts,
      (SELECT COUNT(*) FROM reads WHERE gid = ?) +
        (SELECT COALESCE(SUM(json_array_length(nonces)),0) FROM poll_activity WHERE gid = ?) AS reads,
      (SELECT COUNT(*) FROM links WHERE gid = ?) AS links,
      (SELECT MAX(g.expires, COALESCE(p.expires,0)) FROM groups_v2 g
        LEFT JOIN poll_activity p ON p.gid = g.gid WHERE g.gid = ?) AS expires`, group, group, group, group, group).one()
    return Response.json({ ...detail, now, scheduled: await this.fixture.storage.getAlarm() })
  }
}

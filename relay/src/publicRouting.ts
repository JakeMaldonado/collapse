import type { DurableObjectStorage, Request } from '@cloudflare/workers-types'
import { sha256 } from '@noble/hashes/sha2.js'
import { check, digest, hash } from './protocol'
import { Busy, type PublicStore } from './publicStore'

// Stable routing is part of the storage format. The original object retains
// existing groups and retired markers. New groups use 256 fixed partitions.
export const LEGACY = 'collapse-pilot-v1'
export function shardName(group: string) {
  const octet = sha256(new TextEncoder().encode(digest.parse(group)))[0]
  return 'collapse-groups-v2-' + octet
}

const WINDOW = 60_000
const BURST = 12
const internal = 'https://admission.invalid/'

export function admissionUrl(group: string, head: string) {
  return internal + group + '/' + head
}

// Only a bound object can issue this internal method. No request headers
// select an object, and the public handler accepts only POST for groups.
export function admitRegistration(storage: DurableObjectStorage, store: PublicStore, request: Request) {
  const [, group, head] = new URL(request.url).pathname.split('/')
  const id = digest.parse(group)
  const proposed = digest.parse(head)
  check(request.url === admissionUrl(id, proposed), 'Invalid admission')
  const prior = store.checkpoint(id, true)
  if (prior) {
    check(prior.head === proposed, 'Existing group')
    return Response.json({ accepted: proposed }, { headers: { 'Cache-Control': 'no-store' } })
  }
  storage.transactionSync(() => {
    const sql = storage.sql
    const now = Date.now()
    sql.exec('CREATE TABLE IF NOT EXISTS admissions (marker TEXT PRIMARY KEY, at_ms INTEGER NOT NULL)')
    sql.exec('DELETE FROM admissions WHERE at_ms <= ?', now - WINDOW)
    const marker = hash(['admission', id, proposed])
    if (sql.exec('SELECT 1 FROM admissions WHERE marker = ?', marker).toArray().length) return
    const recent = sql.exec<{ n: number }>(
      'SELECT (SELECT COUNT(*) FROM admissions) + (SELECT COUNT(*) FROM groups_v2 WHERE created > ?) AS n',
      now - WINDOW,
    ).one()
    if (recent.n >= BURST) throw new Busy()
    sql.exec('INSERT INTO admissions VALUES (?, ?)', marker, now)
  })
  return new Response(null, { status: 204 })
}

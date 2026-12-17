import type { DurableObjectStorage } from '@cloudflare/workers-types'
import { check, hash, READ_MS, verify } from './protocol'
import { anchor, checkWrite, findKey, signedRead, statement, verified, type Anchor } from './vaultProtocol'
import { LINK_WINDOW } from './vaultLinks'

export const IDLE_MS = 90 * 24 * 60 * 60_000
const PART = 256 * 1024
const MAX_GROUPS = 100
const CREATIONS_PER_MINUTE = 12
export class Full extends Error {}
export class Busy extends Error {}
const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' }
const json = (body: unknown) => Response.json(body, { headers })

export class PublicStore {
  private readonly sql
  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS groups_v2 (gid TEXT PRIMARY KEY, state TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS retired (marker TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS snapshot (gid TEXT, part INTEGER, data TEXT NOT NULL, PRIMARY KEY (gid, part));
      CREATE TABLE IF NOT EXISTS links (gid TEXT, seq INTEGER, header TEXT NOT NULL, PRIMARY KEY (gid, seq));
      CREATE TABLE IF NOT EXISTS reads (gid TEXT, nonce TEXT, expiry INTEGER NOT NULL, PRIMARY KEY (gid, nonce));
      CREATE INDEX IF NOT EXISTS expiry_idx ON reads(expiry);
    `)
  }

  private marker(group: string) {
    return hash(['retired-v1', group])
  }

  private expire(now: number) {
    const expired = this.sql.exec<{ gid: string }>('SELECT gid FROM groups_v2 WHERE expires <= ?', now).toArray()
    for (const { gid } of expired) {
      // Keep only a one-way replay marker. Even a fresh work stamp must
      // never resurrect an obsolete owner by replaying an old genesis.
      this.sql.exec('INSERT INTO retired VALUES (?)', this.marker(gid))
      this.sql.exec('DELETE FROM snapshot WHERE gid = ?', gid)
      this.sql.exec('DELETE FROM links WHERE gid = ?', gid)
      this.sql.exec('DELETE FROM reads WHERE gid = ?', gid)
      this.sql.exec('DELETE FROM groups_v2 WHERE gid = ?', gid)
    }
  }

  async alarm() {
    this.storage.transactionSync(() => this.expire(Date.now()))
    await this.schedule()
  }

  async schedule() {
    const { due } = this.sql.exec<{ due: number | null }>('SELECT MIN(expires) AS due FROM groups_v2').one()
    if (due !== null) await this.storage.setAlarm(due)
  }

  checkpoint(group: string, cleanup = false): Anchor | undefined {
    const row = this.sql.exec<{ state: string, expires: number }>(
      'SELECT state, expires FROM groups_v2 WHERE gid = ?', group,
    ).toArray()[0]
    if (row && row.expires > Date.now()) return JSON.parse(row.state)
    if (row && cleanup) this.storage.transactionSync(() => this.expire(Date.now()))
    check(!row, 'Expired')
    check(!this.sql.exec('SELECT 1 FROM retired WHERE marker = ?', this.marker(group)).toArray().length, 'Retired')
    return undefined
  }

  private reserve(group: string, state: Anchor, now: number) {
    this.expire(now)
    const { active, recent } = this.sql.exec<{ active: number, recent: number }>(
      'SELECT COUNT(*) AS active, COUNT(*) FILTER (WHERE created > ?) AS recent FROM groups_v2', now - 60_000,
    ).one()
    if (active >= MAX_GROUPS) throw new Full()
    if (recent >= CREATIONS_PER_MINUTE) throw new Busy()
    this.sql.exec('INSERT INTO groups_v2 VALUES (?, ?, ?, ?)', group, JSON.stringify(state), now, now + IDLE_MS)
  }

  private current(group: string, sequence: number, after?: number) {
    const parts = this.sql.exec<{ data: string }>('SELECT data FROM snapshot WHERE gid = ? ORDER BY part', group).toArray()
    const data = parts.map(part => part.data).join('')
    if (!after || sequence - after < 2 || sequence - after > LINK_WINDOW) return new Response(data, { headers })
    const rows = this.sql.exec<{ header: string }>(
      'SELECT header FROM links WHERE gid = ? AND seq > ? AND seq < ? ORDER BY seq', group, after, sequence,
    ).toArray()
    return json({ ...JSON.parse(data), links: rows.map(row => JSON.parse(row.header)) })
  }

  pull(group: string, last: Anchor, raw: unknown) {
    const { body, signature } = signedRead.parse(raw)
    const now = Date.now()
    check(body.group === group && body.expiresAt > now && body.expiresAt <= now + READ_MS, 'Invalid read')
    verify(body, signature, findKey(last.roster, body.sender))
    this.sql.exec('DELETE FROM reads WHERE expiry <= ?', now)
    this.sql.exec('INSERT INTO reads VALUES (?, ?, ?)', group, body.nonce, body.expiresAt)
    this.sql.exec('UPDATE groups_v2 SET expires = ? WHERE gid = ?', now + IDLE_MS, group)
    if (body.known === last.head) return json({ unchanged: last.head })
    return this.current(group, last.sequence, body.after)
  }

  store(group: string, last: Anchor | undefined, raw: unknown) {
    const packet = verified(group, raw)
    const next = anchor(packet)
    // Retry acknowledgements never extend retention.
    if (next.head === last?.head) return json({ accepted: next.head })
    const now = Date.now()
    checkWrite(last, packet, now)
    if (!last) this.reserve(group, next, now)
    else this.sql.exec('UPDATE groups_v2 SET state = ?, expires = ? WHERE gid = ?', JSON.stringify(next), now + IDLE_MS, group)
    const data = JSON.stringify(packet)
    const trim = packet.roster.grant.revision === next.sequence ? next.sequence : next.sequence - LINK_WINDOW
    this.sql.exec('DELETE FROM links WHERE gid = ? AND seq <= ?', group, trim)
    const link = { ...statement(packet.meta, packet.payload), signature: packet.signature }
    this.sql.exec('INSERT INTO links VALUES (?, ?, ?)', group, next.sequence, JSON.stringify(link))
    this.sql.exec('DELETE FROM snapshot WHERE gid = ?', group)
    for (let i = 0; i < data.length; i += PART) {
      this.sql.exec('INSERT INTO snapshot VALUES (?, ?, ?)', group, i, data.slice(i, i + PART))
    }
    return json({ accepted: next.head })
  }
}

import type { DurableObjectStorage } from '@cloudflare/workers-types'
import { z } from 'zod'
import { check, digest, hash, READ_MS, verify } from './protocol'
import { anchor, checkWrite, findKey, signedRead, statement, verified, type Anchor } from './vaultProtocol'
import { LINK_WINDOW } from './vaultLinks'

export const IDLE_MS = 90 * 24 * 60 * 60_000
const MAX_LIVE_READS = 256
const CLEANUP_BATCH = 32
const recentReads = z.array(z.strictObject({ nonce: digest, expiresAt: z.int().positive() })).max(MAX_LIVE_READS)
// Keeping renewal and replay metadata together avoids rewriting the large signed
// roster or changing a secondary expiry index on every idle poll.
const clocks = 'groups_v2 g LEFT JOIN poll_activity p ON p.gid = g.gid'
const expires = 'MAX(g.expires, COALESCE(p.expires, 0))'
const PART = 256 * 1024
export class Busy extends Error {}
const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' }
const json = (body: unknown) => Response.json(body, { headers })

export class PublicStore {
  private readonly sql
  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS groups_v2 (gid TEXT PRIMARY KEY, state TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS poll_activity (gid TEXT PRIMARY KEY, expires INTEGER NOT NULL, nonces TEXT NOT NULL);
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
    const expired = this.sql.exec<{ gid: string }>(
      `SELECT g.gid FROM ${clocks} WHERE ${expires} <= ? LIMIT ?`, now, CLEANUP_BATCH,
    ).toArray()
    for (const { gid } of expired) {
      // Keep only a one-way replay marker. Even a fresh work stamp must
      // never resurrect an obsolete owner by replaying an old genesis.
      this.sql.exec('INSERT INTO retired VALUES (?)', this.marker(gid))
      this.sql.exec('DELETE FROM snapshot WHERE gid = ?', gid)
      this.sql.exec('DELETE FROM links WHERE gid = ?', gid)
      this.sql.exec('DELETE FROM reads WHERE gid = ?', gid)
      this.sql.exec('DELETE FROM poll_activity WHERE gid = ?', gid)
      this.sql.exec('DELETE FROM groups_v2 WHERE gid = ?', gid)
    }
  }

  async alarm() {
    this.storage.transactionSync(() => this.expire(Date.now()))
    await this.schedule()
  }

  async schedule() {
    const { due } = this.sql.exec<{ due: number | null }>(`SELECT MIN(${expires}) AS due FROM ${clocks}`).one()
    if (due !== null) await this.storage.setAlarm(due)
  }

  checkpoint(group: string, cleanup = false): Anchor | undefined {
    const row = this.sql.exec<{ state: string, expires: number }>(
      `SELECT g.state, ${expires} AS expires FROM ${clocks} WHERE g.gid = ?`, group,
    ).toArray()[0]
    if (row && row.expires > Date.now()) return JSON.parse(row.state)
    if (row && cleanup) this.storage.transactionSync(() => this.expire(Date.now()))
    check(!row, 'Expired')
    check(!this.sql.exec('SELECT 1 FROM retired WHERE marker = ?', this.marker(group)).toArray().length, 'Retired')
    return undefined
  }

  private reserve(group: string, state: Anchor, now: number) {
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

  private recordRead(group: string, nonce: string, expiresAt: number, now: number) {
    const row = this.sql.exec<{ nonces: string }>(
      'SELECT nonces FROM poll_activity WHERE gid = ?', group,
    ).toArray()[0]
    // On the first accepted poll after an upgrade, carry forward any live
    // nonce from the original reads table. The caller holds transactionSync.
    const previous = row
      ? recentReads.parse(JSON.parse(row.nonces))
      : this.sql.exec<{ nonce: string, expiresAt: number }>(
          'SELECT nonce, expiry AS expiresAt FROM reads WHERE gid = ? AND expiry > ? LIMIT ?',
          group, now, MAX_LIVE_READS + 1,
        ).toArray()
    const live = previous.filter(entry => entry.expiresAt > now)
    check(!live.some(entry => entry.nonce === nonce), 'Duplicate request')
    if (live.length >= MAX_LIVE_READS) throw new Busy()
    const nonces = JSON.stringify([...live, { nonce, expiresAt }])
    this.sql.exec(
      `INSERT INTO poll_activity (gid, expires, nonces) VALUES (?, ?, ?)
       ON CONFLICT(gid) DO UPDATE SET expires = excluded.expires, nonces = excluded.nonces`,
      group, now + IDLE_MS, nonces,
    )
    if (!row) this.sql.exec('DELETE FROM reads WHERE gid = ?', group)
  }

  pull(group: string, last: Anchor, raw: unknown) {
    const { body, signature } = signedRead.parse(raw)
    const now = Date.now()
    check(body.group === group && body.expiresAt > now && body.expiresAt <= now + READ_MS, 'Invalid read')
    verify(body, signature, findKey(last.roster, body.sender))
    this.recordRead(group, body.nonce, body.expiresAt, now)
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

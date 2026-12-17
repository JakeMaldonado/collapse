import type { DurableObjectState, DurableObjectNamespace, Request } from '@cloudflare/workers-types'
import {
  advance, authorized, check, digest, hash, MAX_EVENTS, MAX_PACKET_BYTES, packetSchema,
  READ_MS, readRequest, verify, type Packet, type State,
} from './protocol'

const denied = () => new Response('Relay rejected the request', { status: 403 })
const response = (value: unknown) => Response.json(value, { headers: { 'Cache-Control': 'no-store' } })
const roomOf = (request: Request) => digest.parse(new URL(request.url).pathname.slice(1))

export default {
  async fetch(request: Request, env: { ROOMS: DurableObjectNamespace }) {
    if (request.method !== 'POST') return new Response('Use POST', { status: 405 })
    const size = Number(request.headers.get('content-length'))
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_PACKET_BYTES) {
      return new Response('Invalid request size', { status: 413 })
    }
    try {
      const id = env.ROOMS.idFromName(roomOf(request))
      return await env.ROOMS.get(id).fetch(request)
    } catch (error) {
      console.error('Relay dispatch rejected', error instanceof Error ? error.name : 'unknown error')
      return denied()
    }
  },
}

export class Room {
  private readonly context: DurableObjectState

  constructor(context: DurableObjectState) {
    this.context = context
    const sql = context.storage.sql
    sql.exec('CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, packet TEXT NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS reads (nonce TEXT PRIMARY KEY, expiry INTEGER NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS current (id INTEGER PRIMARY KEY, state TEXT NOT NULL)')
  }

  private pull(state: State, raw: unknown) {
    const { body, signature } = readRequest.parse(raw)
    const now = Date.now()
    check(body.expiresAt > now && body.expiresAt <= now + READ_MS, 'Stale request')
    verify(body, signature, authorized(state, body.sender))
    const sql = this.context.storage.sql
    sql.exec('DELETE FROM reads WHERE expiry <= ?', now)
    check(!sql.exec('SELECT nonce FROM reads WHERE nonce = ?', body.nonce).toArray().length, 'Duplicate request')
    sql.exec('INSERT INTO reads VALUES (?, ?)', body.nonce, body.expiresAt)
    return sql.exec<{ packet: string }>('SELECT packet FROM events ORDER BY seq').toArray()
      .map(row => JSON.parse(row.packet) as Packet)
  }

  private append(state: State | undefined, packet: Packet) {
    const sql = this.context.storage.sql
    const id = hash(packet)
    if (sql.exec('SELECT seq FROM events WHERE id = ?', id).toArray().length) return { accepted: id }
    check(sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM events').one().n < MAX_EVENTS, 'History full')
    const next = advance(state, packet, Date.now())
    sql.exec('INSERT INTO events(id, packet) VALUES (?, ?)', id, JSON.stringify(packet))
    sql.exec('INSERT OR REPLACE INTO current VALUES (1, ?)', JSON.stringify(next))
    return { accepted: id }
  }

  async fetch(request: Request) {
    try {
      const group = roomOf(request)
      const payload = await request.arrayBuffer()
      check(payload.byteLength <= MAX_PACKET_BYTES, 'Request too large')
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload))
      check(group === raw?.body?.group, 'Wrong group')
      return this.context.storage.transactionSync(() => {
        const row = this.context.storage.sql.exec<{ state: string }>('SELECT state FROM current').toArray()[0]
        const state = row ? JSON.parse(row.state) as State : undefined
        if (raw.body.action === 'read') {
          check(state, 'Missing group')
          return response(this.pull(state, raw))
        }
        return response(this.append(state, packetSchema.parse(raw)))
      })
    } catch (error) {
      // Zod errors can echo sensitive input. Never log the raw request.
      console.error('Relay operation rejected', error instanceof Error ? error.name : 'unknown error')
      return denied()
    }
  }
}

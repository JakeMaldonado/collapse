import type { DurableObjectState, DurableObjectNamespace, Request, RateLimit } from '@cloudflare/workers-types'
import { LINK_WINDOW } from './vaultLinks'
import { HEADER, preauthorize } from './vaultHeaders'
import { check, digest, READ_MS, verify } from './protocol'
import { anchor, checkWrite, headOf, statement, StaleAdminWrite, findKey, MAX_WIRE, signedRead, verified, type Anchor } from './vaultProtocol'

type Env = { VAULT: DurableObjectNamespace, VAULT_SETUP?: string, VAULT_LIMIT: RateLimit }
const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' }
const deny = () => new Response('Rejected', { status: 403, headers: { 'Cache-Control': 'no-store' } })
function route(request: Request) {
  const url = new URL(request.url)
  check(!url.search && url.pathname.length === 44, 'Invalid path')
  const group = digest.parse(url.pathname.slice(1))
  const sender = digest.parse(request.headers.get(HEADER.sender))
  const kind = request.headers.get(HEADER.kind)
  check(kind === 'write' || kind === 'read', 'Unknown operation')
  return { group, sender, kind }
}

export default {
  async fetch(request: Request, env: Env) {
    if (request.method !== 'POST') return deny()
    const size = Number(request.headers.get('content-length'))
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_WIRE) return new Response('Invalid size', { status: 413 })
    try {
      const { kind } = route(request)
      if (kind === 'read' && size > 8192) return new Response('Invalid size', { status: 413 })
      const source = request.headers.get('CF-Connecting-IP') ?? 'local'
      const allowed = await env.VAULT_LIMIT.limit({ key: kind + ':' + source })
      if (!allowed.success) return new Response('Slow down', { status: 429 })
      // A self-hosted endpoint owns exactly one object. Untrusted paths cannot
      // create arbitrary new rooms, even when a request lacks a signature.
      const id = env.VAULT.idFromName('collapse-vault-2')
      return await env.VAULT.get(id).fetch(request)
    } catch {
      return deny()
    }
  },
}

function requireSetup(request: Request, env: Env) {
  const expected = digest.parse(env.VAULT_SETUP)
  const token = request.headers.get('Authorization')
  const encoder = new TextEncoder()
  const equal = crypto.subtle as SubtleCrypto & { timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean }
  const expectedHeader = encoder.encode('Bearer ' + expected)
  const received = encoder.encode(token ?? '')
  check(received.length === expectedHeader.length && equal.timingSafeEqual(received, expectedHeader), 'Setup required')
}

const PART = 256 * 1024
export class Vault {
  private readonly context: DurableObjectState
  private readonly env: Env

  constructor(context: DurableObjectState, env: Env) {
    this.context = context
    this.env = env
    const sql = context.storage.sql
    sql.exec('CREATE TABLE IF NOT EXISTS snapshot (part INTEGER PRIMARY KEY, data TEXT NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS checkpoint (id INTEGER PRIMARY KEY, state TEXT NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS links (seq INTEGER PRIMARY KEY, header TEXT NOT NULL)')
    sql.exec('CREATE TABLE IF NOT EXISTS reads (nonce TEXT PRIMARY KEY, expiry INTEGER NOT NULL)')
  }

  private pull(group: string, last: Anchor, raw: unknown) {
    const { body, signature } = signedRead.parse(raw)
    const now = Date.now()
    check(body.group === group && body.expiresAt > now && body.expiresAt <= now + READ_MS, 'Invalid read')
    verify(body, signature, findKey(last.roster, body.sender))
    const sql = this.context.storage.sql
    sql.exec('DELETE FROM reads WHERE expiry <= ?', now)
    sql.exec('INSERT INTO reads VALUES (?, ?)', body.nonce, body.expiresAt)
    if (body.known === last.head) return Response.json({ unchanged: last.head }, { headers })
    const parts = sql.exec<{ data: string }>('SELECT data FROM snapshot ORDER BY part').toArray()
    const data = parts.map(part => part.data).join('')
    if (!body.after || last.sequence - body.after < 2 || last.sequence - body.after > LINK_WINDOW) {
      return new Response(data, { headers })
    }
    const rows = sql.exec<{ header: string }>(
      'SELECT header FROM links WHERE seq > ? AND seq < ? ORDER BY seq', body.after, last.sequence,
    ).toArray()
    const links = rows.map(row => JSON.parse(row.header))
    return Response.json({ ...JSON.parse(data), links }, { headers })
  }

  private store(group: string, last: Anchor | undefined, raw: unknown) {
    const packet = verified(group, raw)
    const next = anchor(packet)
    if (next.head === last?.head) return Response.json({ accepted: next.head }, { headers })
    checkWrite(last, packet, Date.now())
    const sql = this.context.storage.sql
    const data = JSON.stringify(packet)
    // Each link is less than 5 KiB. The largest encrypted snapshot and
    // the bounded proof together remain below the six MiB wire limit.
    if (packet.roster.grant.revision === next.sequence) sql.exec('DELETE FROM links')
    else sql.exec('DELETE FROM links WHERE seq <= ?', next.sequence - LINK_WINDOW)
    const link = { ...statement(packet.meta, packet.payload), signature: packet.signature }
    sql.exec('INSERT INTO links VALUES (?, ?)', next.sequence, JSON.stringify(link))
    sql.exec('DELETE FROM snapshot')
    for (let i = 0; i < data.length; i += PART) {
      sql.exec('INSERT INTO snapshot VALUES (?, ?)', i, data.slice(i, i + PART))
    }
    sql.exec('INSERT OR REPLACE INTO checkpoint VALUES (1, ?)', JSON.stringify(next))
    return Response.json({ accepted: next.head }, { headers })
  }

  private checkpoint(): Anchor | undefined {
    const row = this.context.storage.sql.exec<{ state: string }>('SELECT state FROM checkpoint').toArray()[0]
    return row && JSON.parse(row.state)
  }

  async fetch(request: Request) {
    try {
      const { group, kind, sender } = route(request)
      const initial = this.checkpoint()
      if (!initial) {
        check(kind === 'write', 'Missing group')
        requireSetup(request, this.env)
      } else check(initial.roster.authority.group === group, 'Wrong group')
      const approved = initial && preauthorize(initial, request.headers, kind, sender)
      const data = await request.arrayBuffer()
      check(data.byteLength <= MAX_WIRE, 'Oversized request')
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
      return this.context.storage.transactionSync(() => {
        // Recheck after reading the body. Another request may have revoked
        // this key or used the setup token during the await.
        const last = this.checkpoint()
        if (approved && last?.head !== initial?.head) throw new StaleAdminWrite()
        check(last?.head === initial?.head, 'Group changed')
        if (kind === 'read') {
          check(last && raw?.body?.sender === sender, 'Wrong sender')
          return this.pull(group, last, raw)
        }
        check(raw?.meta?.sender === sender, 'Wrong sender')
        if (approved) check(approved === headOf({meta: raw.meta, signature: raw.signature}), 'Wrong statement')
        return this.store(group, last, raw)
      })
    } catch (error) {
      if (error instanceof StaleAdminWrite) return new Response('Stale write', { status: 409 })
      // Parser diagnostics may contain raw requests. Keep them out of logs.
      return deny()
    }
  }
}

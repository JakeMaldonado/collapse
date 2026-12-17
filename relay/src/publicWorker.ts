import { BodyBudget } from './publicBody'
import type { DurableObjectState, DurableObjectNamespace, Request, RateLimit } from '@cloudflare/workers-types'
import { sha256 } from '@noble/hashes/sha2.js'
import { check, digest } from './protocol'
import { HEADER, preauthorize } from './vaultHeaders'
import { checkWrite, headOf, MAX_WIRE, StaleAdminWrite, verified } from './vaultProtocol'
import { admitRegistration, admissionUrl, LEGACY, shardName } from './publicRouting'
import { Busy, PublicStore } from './publicStore'

export type Env = { PILOT: DurableObjectNamespace, TRAFFIC: RateLimit, REGISTRATION: RateLimit, REGION: RateLimit }
const WORK = 'X-Collapse-Work'
const headers = { 'Cache-Control': 'no-store' }
const reject = (status = 403) => new Response('Rejected', { status, headers })

function route(request: Request) {
  const url = new URL(request.url)
  check(request.method === 'POST' && !url.search && url.pathname.length === 44, 'Invalid path')
  check(!request.headers.has('Authorization') && !request.headers.has('Content-Encoding'), 'Unexpected header')
  const group = digest.parse(url.pathname.slice(1))
  const sender = digest.parse(request.headers.get(HEADER.sender))
  const kind = request.headers.get(HEADER.kind)
  check(kind === 'write' || kind === 'read', 'Unknown operation')
  return { group, sender, kind }
}

function work(group: string, request: Request) {
  const stamp = request.headers.get(WORK)
  check(stamp && /^\d{8,10}\.\d{1,10}$/.test(stamp), 'Missing work stamp')
  check(Math.abs(Number(stamp.split('.')[0]) - Math.floor(Date.now() / 60_000)) <= 2, 'Stale stamp')
  const bytes = sha256(new TextEncoder().encode('collapse-registration-v1:' + group + ':' + stamp))
  check(bytes[0] === 0 && bytes[1] === 0 && bytes[2]! < 64, 'Invalid stamp')
}

export default {
  async fetch(request: Request, env: Env) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/health') {
      return Response.json({ service: 'collapse-sync', version: 1 }, { headers })
    }
    try {
      const { group, kind } = route(request)
      const size = Number(request.headers.get('Content-Length'))
      const limit = kind === 'read' ? 8192 : MAX_WIRE
      if (!Number.isSafeInteger(size) || size <= 0 || size > limit) return reject(413)
      const source = request.headers.get('CF-Connecting-IP') ?? 'local'
      if (!(await env.TRAFFIC.limit({ key: source })).success) return reject(429)
      if (request.headers.has(WORK)) {
        check(kind === 'write', 'Unexpected stamp')
        if (!(await env.REGISTRATION.limit({ key: source })).success) return reject(429)
        work(group, request)
        if (!(await env.REGION.limit({ key: 'create' })).success) return reject(429)
      }
      return await env.PILOT.get(env.PILOT.idFromName(shardName(group))).fetch(request)
    } catch {
      return reject()
    }
  },
}

// Colocated objects share the isolate heap. Share only a byte counter, never
// requests, promises or group data. Retain the charge across registration I/O.
const uploads = new BodyBudget()

export class PublicVault {
  private readonly store: PublicStore

  private readonly legacy: boolean
  constructor(private readonly context: DurableObjectState, private readonly env: Env) {
    this.legacy = context.id.equals(env.PILOT.idFromName(LEGACY))
    this.store = new PublicStore(context.storage)
  }

  alarm() {
    return this.store.alarm()
  }

  private original() {
    return this.env.PILOT.get(this.env.PILOT.idFromName(LEGACY))
  }

  private async register(request: Request, group: string, sender: string, raw: unknown) {
    const packet = verified(group, raw)
    check(packet.meta.sender === sender, 'Wrong sender')
    checkWrite(undefined, packet, Date.now())
    const head = headOf(packet)
    const decision = await this.original().fetch(admissionUrl(group, head), { method: 'PUT' })
    if (decision.status !== 204) return decision
    const result = this.context.storage.transactionSync(() => {
      work(group, request)
      const last = this.store.checkpoint(group)
      check(!last || last.head === head, 'Registration raced an update')
      return this.store.store(group, last, packet)
    })
    await this.store.schedule()
    return result
  }

  async fetch(request: Request) {
    try {
      if (this.legacy && request.method === 'PUT') {
        return admitRegistration(this.context.storage, this.store, request)
      }
      const { group, kind, sender } = route(request)
      const initial = this.store.checkpoint(group, true)
      if (!initial) {
        check(!this.legacy, 'Missing group')
        // Existing clients need no upgrade. Only misses reach the original
        // store, which can update enrolled groups but never create new ones.
        if (!request.headers.has(WORK)) return await this.original().fetch(request)
        check(kind === 'write', 'Unexpected stamp')
        work(group, request)
        return await uploads.withBody(request, raw => this.register(request, group, sender, raw))
      }
      const approved = preauthorize(initial, request.headers, kind, sender)
      return await uploads.withBody(request, raw => this.context.storage.transactionSync(() => {
        // Reauthorize against the same checkpoint after the body arrived.
        const last = this.store.checkpoint(group)
        if (approved && last?.head !== initial?.head) throw new StaleAdminWrite()
        check(last?.head === initial?.head, 'Group changed')
        if (kind === 'read') {
          check(last && raw?.body?.sender === sender, 'Wrong sender')
          return this.store.pull(group, last, raw)
        }
        check(raw?.meta?.sender === sender, 'Wrong sender')
        if (approved) check(approved === headOf({ meta: raw.meta, signature: raw.signature }), 'Wrong statement')
        return this.store.store(group, last, raw)
      }))
    } catch (error) {
      if (error instanceof StaleAdminWrite) return reject(409)
      if (error instanceof Busy) return reject(429)
      // Parser diagnostics may include raw requests.
      return reject()
    }
  }
}

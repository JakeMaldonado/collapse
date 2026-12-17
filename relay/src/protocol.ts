import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { ml_kem768_x25519 as kem } from '@noble/post-quantum/hybrid.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64urlnopad as base } from '@scure/base'
import { z } from 'zod'

// Bounded prototype history. Reject new writes at capacity. Never truncate earlier versions.
export const MAX_EVENTS = 32
export const MAX_PACKET_BYTES = 100_000
export const MAX_PLAN_BYTES = 48_000
export const INVITE_MS = 5 * 60_000
export const READ_MS = 30_000
const MAX_DEVICES = 5
const domain = 'collapse/plan-relay/v1'
export const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify([domain, value]))
export const hash = (value: unknown) => base.encode(sha256(bytes(value)))
export const random = (size: number) => crypto.getRandomValues(new Uint8Array(size))

export function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason)
}

export const encoded = (size: number) => z.string().length(Math.ceil(size * 4 / 3))
  .regex(/^[A-Za-z0-9_-]+$/).refine(text => {
    try { return base.encode(base.decode(text)) === text }
    catch { return false }
  }, 'Invalid base64url encoding')

export const digest = encoded(32)
export const identity = z.strictObject({
  signing: encoded(ml_dsa65.lengths.publicKey!),
  exchange: encoded(kem.lengths.publicKey!),
})
export type Identity = z.infer<typeof identity>
export const signature = encoded(ml_dsa65.lengths.signature!)
export const readBody = z.strictObject({
  action: z.literal('read'), group: digest, sender: digest,
  nonce: digest, expiresAt: z.int().positive(),
})
export const readRequest = z.strictObject({ body: readBody, signature })
export type ReadRequest = z.infer<typeof readRequest>

export const box = z.strictObject({
  recipient: digest, encapsulation: encoded(kem.lengths.cipherText!), wrapped: encoded(48),
})
const operation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), recovery: identity, owner: identity }),
  z.strictObject({ action: z.literal('admit'), member: identity, ticket: digest, expiresAt: z.int().positive() }),
  z.strictObject({ action: z.literal('revoke'), member: digest }),
  z.strictObject({ action: z.literal('recover'), owner: identity }),
  z.strictObject({
    action: z.literal('publish'), nonce: encoded(24),
    boxes: z.array(box).min(2).max(MAX_DEVICES + 1),
    ciphertext: z.string().min(24).max(Math.ceil((MAX_PLAN_BYTES + 16) * 4 / 3)).regex(/^[A-Za-z0-9_-]+$/),
  }),
])
export const header = z.strictObject({ group: digest, sender: digest, previous: digest.nullable() })
export const body = header.extend({ op: operation })
export const packetSchema = z.strictObject({ body, signature })
export const historySchema = z.array(packetSchema).min(1).max(MAX_EVENTS)
export type Header = z.infer<typeof header>
export type Operation = z.infer<typeof operation>
export type Packet = z.infer<typeof packetSchema>
export type History = readonly Packet[]
export type State = {
  readonly group: string
  readonly head: string
  readonly recovery: Identity
  readonly owner: Identity
  readonly members: readonly Identity[]
  readonly retired: readonly string[]
  readonly tickets: readonly string[]
}

export function verify(message: unknown, proof: string, who: Identity): void {
  check(ml_dsa65.verify(base.decode(proof), bytes(message), base.decode(who.signing)), 'Invalid signature')
}

export function authorized(state: State, sender: string): Identity {
  const found = [state.recovery, ...state.members].find(key => hash(key) === sender)
  check(found, 'Unknown or revoked device')
  return found
}

function initial(packet: Packet): State {
  const { group, sender, previous, op } = packet.body
  check(op.action === 'start' && previous === null, 'Missing genesis')
  check(hash(op.recovery) === group && sender === group && hash(op.owner) !== group, 'Wrong group')
  verify(packet.body, packet.signature, op.recovery)
  return {
    group, head: hash(packet), recovery: op.recovery, owner: op.owner,
    members: [op.owner], tickets: [], retired: [],
  }
}

function freshMember(state: State, member: Identity): void {
  const id = hash(member)
  check(!state.retired.includes(id), 'Retired device')
  check([state.recovery, ...state.members].every(current =>
    current.signing !== member.signing && current.exchange !== member.exchange), 'Duplicate key')
}

/** Rechecked independently on every client. now is only supplied for new submissions. */
export function advance(state: State | undefined, packet: Packet, now?: number): State {
  if (!state) return initial(packet)
  const { group, sender, previous, op } = packet.body
  check(state.group === group && state.head === previous, 'Stale, reordered or forked history')
  verify(packet.body, packet.signature, authorized(state, sender))
  const next = { ...state, head: hash(packet) }
  if (op.action === 'publish') {
    check(sender !== group, 'Recovery key cannot publish')
    const targets = [state.recovery, ...state.members].map(hash)
    check(op.boxes.length === targets.length && op.boxes.every((b, i) =>
      b.recipient === targets[i]), 'Invalid recipients')
    return next
  }
  if (op.action === 'recover') {
    check(sender === group, 'Recovery signature required')
    freshMember(state, op.owner)
    return { ...next, owner: op.owner, members: [op.owner], retired: [...state.retired, ...state.members.map(hash)] }
  }
  check(sender === hash(state.owner), 'Owner signature required')
  if (op.action === 'revoke') {
    check(op.member !== sender && op.member !== group, 'Use recovery to replace owner')
    authorized(state, op.member)
    return { ...next, members: state.members.filter(m => hash(m) !== op.member), retired: [...state.retired, op.member] }
  }
  check(op.action === 'admit' && !state.tickets.includes(op.ticket), 'Invalid or spent invitation')
  check(now === undefined || (op.expiresAt > now && op.expiresAt <= now + INVITE_MS), 'Expired invitation')
  check(state.members.length < MAX_DEVICES, 'Group full')
  freshMember(state, op.member)
  return { ...next, members: [...state.members, op.member], tickets: [...state.tickets, op.ticket] }
}

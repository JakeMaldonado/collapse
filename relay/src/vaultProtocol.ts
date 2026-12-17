import { z } from 'zod'
import { box, check, digest, encoded, hash, identity, INVITE_MS, signature, verify, type Identity } from './protocol'

export const MAX_DATA = 3 * 1024 * 1024
export const MAX_WIRE = 6 * 1024 * 1024
const MAX_DEVICES = 5
const counter = z.int().positive()

// Only the recovery identity can replace the owner. Only an owner can change
// membership. Both attestations travel with the latest snapshot for offline peers.
export const authority = z.strictObject({
  kind: z.literal('vault-authority-2'), group: digest, recovery: identity, owner: identity, epoch: counter,
})
export const grant = z.strictObject({
  kind: z.literal('vault-grant-2'), authorityHash: digest, revision: counter,
  members: z.array(identity).min(1).max(MAX_DEVICES), admitUntil: counter.nullable(),
})
export const roster = z.strictObject({
  authority, rootSignature: signature, grant, ownerSignature: signature,
})
export type Roster = z.infer<typeof roster>

export const metaSchema = z.strictObject({
  kind: z.literal('vault-meta-2'), group: digest, sender: digest, previous: digest.nullable(),
  sequence: counter, rosterHash: digest,
})
export const snapshot = z.strictObject({
  meta: metaSchema, roster, payload: z.strictObject({
    action: z.literal('publish'), nonce: encoded(24), boxes: z.array(box).min(2).max(MAX_DEVICES + 1),
    ciphertext: z.string().min(22).max(Math.ceil((MAX_DATA + 16) * 4 / 3)).regex(/^[a-zA-Z0-9_-]+$/),
  }),
  signature,
})
export type Snapshot = z.infer<typeof snapshot>
export const statement = (meta: Snapshot['meta'], payload: Snapshot['payload']) =>
  ({ meta, payloadHash: hash(payload) })
export const headOf = (value: Pick<Snapshot, 'meta' | 'signature'>) => hash(['vault-head-2', value.meta, value.signature])

export const readSchema = z.strictObject({
  kind: z.literal('vault-read-2'), group: digest, sender: digest, nonce: digest, expiresAt: counter, known: digest.optional(), after: counter.optional(),
})
export const signedRead = z.strictObject({ body: readSchema, signature })
export const recipients = (roster: Roster) => [roster.authority.recovery, ...roster.grant.members]
export function findKey(roster: Roster, id: string) {
  const match = recipients(roster).find(key => hash(key) === id)
  check(match, 'Device is not authorized')
  return match
}

export function verifyRoster(group: string, value: Roster) {
  const { authority: a, grant: g } = value
  check(a.group === group && hash(a.recovery) === group, 'Untrusted recovery identity')
  verify(a, value.rootSignature, a.recovery)
  check(g.authorityHash === hash(a) && g.revision >= a.epoch, 'Invalid owner certificate')
  verify(g, value.ownerSignature, a.owner)
  check(hash(g.members[0]) === hash(a.owner), 'Invalid owner')
  const all = recipients(value)
  for (const field of ['signing', 'exchange'] as const) {
    check(new Set(all.map(member => member[field])).size === all.length, 'Duplicate key')
  }
}

export function verified(group: string, input: unknown): Snapshot {
  const value = snapshot.parse(input)
  const { meta, roster, payload } = value
  check(group === meta.group && meta.rosterHash === hash(roster), 'Wrong group or membership')
  verifyRoster(group, roster)
  check(meta.sequence >= roster.grant.revision && meta.sender !== group, 'Invalid author')
  const author = findKey(roster, meta.sender)
  const expected = recipients(roster).map(hash)
  check(payload.boxes.length === expected.length && payload.boxes.every((b, i) => b.recipient === expected[i]), 'Wrong recipients')
  verify(statement(meta, payload), value.signature, author)
  return value
}

export type Anchor = { head: string, sequence: number, roster: Roster }
export const anchor = (packet: Snapshot): Anchor =>
  ({ head: headOf(packet), sequence: packet.meta.sequence, roster: packet.roster })

export class VaultForkError extends Error {}
export class StaleInviteError extends Error {}
export class StaleAdminWrite extends Error {}
export type Transition = 'linked' | 'same' | 'adjacent' | 'gap' | 'superseded' | 'joined'

// Authority outranks membership, and membership outranks data. Only the
// recovery key can replace an authority. A member cannot advance either
// administrative counter by signing a series of ordinary snapshots.
function newerRoster(before: Roster, after: Roster): boolean {
  if (hash(before) === hash(after)) return false
  if (hash(before.authority) !== hash(after.authority)) {
    if (after.authority.epoch <= before.authority.epoch) throw new VaultForkError('Authority rollback')
    return true
  }
  if (after.grant.revision <= before.grant.revision) throw new VaultForkError('Membership rollback')
  return true
}

export function checkAdvance(last: Anchor, next: Snapshot): Transition {
  const { sequence, previous } = next.meta
  const newer = newerRoster(last.roster, next.roster)
  if (sequence > last.sequence + 1) return 'gap'
  if (newer) return 'superseded'
  if (sequence === last.sequence + 1 && previous === last.head) return 'adjacent'
  if (sequence === last.sequence && headOf(next) === last.head) return 'same'
  if (sequence < last.sequence) throw new VaultForkError('Snapshot rollback')
  throw new VaultForkError('Snapshot fork or broken predecessor')
}

function changes(before: Identity[], after: Identity[]) {
  const existing = new Set(before.map(hash))
  return after.filter(key => !existing.has(hash(key))).length
}

/** Atomic server-side compare and swap, including any recipient changes. */
export function checkWrite(last: Anchor | undefined, next: Snapshot, now: number) {
  const { meta, roster: { authority, grant } } = next
  check(meta.sequence === (last?.sequence ?? 0) + 1 && meta.previous === (last?.head ?? null), 'Stale snapshot')
  if (last) checkAdvance(last, next)
  if (last && hash(last.roster) === meta.rosterHash) return
  check(meta.sender === hash(authority.owner) && grant.revision === meta.sequence, 'Owner required')
  if (!last || hash(last.roster.authority) !== hash(authority)) {
    check(authority.epoch === meta.sequence && grant.members.length === 1 && grant.admitUntil === null, 'Invalid reset')
    return
  }
  const before = last.roster.grant.members
  const added = changes(before, grant.members)
  const removed = changes(grant.members, before)
  check(added + removed === 1, 'Expected one membership change')
  if (added) {
    if (!grant.admitUntil || grant.admitUntil <= now || grant.admitUntil > now + INVITE_MS) throw new StaleInviteError('Expired invitation')
  } else {
    check(grant.admitUntil === null, 'Invalid revocation')
  }
}

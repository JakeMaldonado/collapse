// Desktop-side protocol. Network and key persistence are provided by the main process.
import { base64urlnopad as base } from '@scure/base'
import { z } from 'zod'
import { readSnapshot } from './vaultLinks'
import { device, seal, unseal, type Device } from './keys'
import { check, digest, hash, identity, INVITE_MS, random, READ_MS, signature, verify, type Identity } from './protocol'
import {
  anchor, authority, checkWrite, grant, headOf, MAX_DATA, metaSchema, readSchema,
  recipients, roster, snapshot, statement, verifyRoster, type Roster, type Snapshot, StaleInviteError, VaultForkError, type Transition,
} from './vaultProtocol'

export { StaleInviteError, VaultForkError, type Transition }
const CLOCK_MARGIN = 10_000
export type Send = (group: string, body: unknown, setup?: string) => Promise<unknown>
const checkpoint = {
  seed: digest, group: digest, head: digest, sequence: z.int().positive(),
}
const active = z.strictObject({ ...checkpoint, roster })
const pending = z.strictObject({ ...checkpoint, owner: digest, roster: z.null() })
const sessionSchema = z.union([active, pending])
type Active = z.infer<typeof active>
export type Session = z.infer<typeof sessionSchema>

export function validateSession(raw: unknown): Session {
  const session = sessionSchema.parse(raw)
  if (session.roster) {
    verifyRoster(session.group, session.roster)
    const self = device(session.seed)
    check(session.roster.grant.members.some(key => hash(key) === self.id), 'Invalid session')
  }
  return session
}

export function inspect(session: Session) {
  const id = device(session.seed).id
  const owner = session.roster ? hash(session.roster.authority.owner) : session.owner
  const members = session.roster?.grant.members.map(hash) ?? [owner, id]
  return { group: session.group, id, owner, members }
}

const seed = () => base.encode(random(32))
const fingerprint = (value: unknown) => hash(value).slice(0, 22)
const ticketSchema = z.strictObject({
  kind: z.literal('vault-invite-2'), group: digest, head: digest, sequence: z.int().positive(),
  owner: digest, nonce: digest, expiresAt: z.int().positive(),
})
const proofSchema = z.strictObject({
  kind: z.literal('vault-join-2'), ticket: digest, member: identity,
})
const signedProof = z.strictObject({ body: proofSchema, signature })
const receipt = z.strictObject({ accepted: digest })

function ticketOf(text: string) {
  check(text.length <= 1024, 'Invalid invitation')
  const ticket = ticketSchema.parse(JSON.parse(text))
  const now = Date.now()
  if (ticket.expiresAt <= now || ticket.expiresAt > now + INVITE_MS) throw new StaleInviteError('Expired invitation')
  return ticket
}

function requireOwner(session: Session): asserts session is Active {
  check(session.roster && device(session.seed).id === hash(session.roster.authority.owner), 'Owner required')
}

export function invite(session: Session): string {
  requireOwner(session)
  const { group, head, sequence } = session
  return JSON.stringify(ticketSchema.parse({
    kind: 'vault-invite-2', group, head, sequence, owner: hash(session.roster.authority.owner),
    nonce: seed(), expiresAt: Date.now() + INVITE_MS,
  }))
}

export function join(text: string) {
  const ticket = ticketOf(text)
  const { group, head, sequence, owner } = ticket
  const session = pending.parse({ group, head, sequence, owner, roster: null, seed: seed() })
  const guest = device(session.seed)
  const body = proofSchema.parse({ kind: 'vault-join-2', ticket: hash(ticket), member: guest.publicKeys })
  const proof = JSON.stringify({ body, signature: guest.sign(body) })
  return { session, proof, fingerprint: fingerprint(body) }
}

function validProof(session: Session, invite: string, text: string) {
  requireOwner(session)
  const ticket = ticketOf(invite)
  if (ticket.group !== session.group || ticket.head !== session.head || ticket.sequence !== session.sequence) {
    throw new StaleInviteError('Stale invitation')
  }
  check(ticket.owner === hash(session.roster.authority.owner) && text.length <= 16_384, 'Invalid invitation')
  const { body, signature } = signedProof.parse(JSON.parse(text))
  check(body.ticket === hash(ticket), 'Wrong invitation')
  verify(body, signature, body.member)
  return { body, expiresAt: ticket.expiresAt }
}

export function checkProof(session: Session, invite: string, proof: string): string {
  return fingerprint(validProof(session, invite, proof).body)
}

type Certificate = Pick<Roster, 'authority' | 'rootSignature'>
function authorize(owner: Device, cert: Certificate, revision: number, members: Identity[], admitUntil: number | null) {
  const body = grant.parse({ kind: 'vault-grant-2', authorityHash: hash(cert.authority), revision, members, admitUntil })
  return roster.parse({ authority: cert.authority, rootSignature: cert.rootSignature, grant: body, ownerSignature: owner.sign(body) })
}

async function write(send: Send, key: string, last: Snapshot | Active | undefined, list: Roster, text: string, setup?: string) {
  const prior = last && ('meta' in last ? anchor(last) : last)
  const data = new TextEncoder().encode(text)
  check(data.length <= MAX_DATA, 'Snapshot too large')
  const sender = device(key)
  const group = list.authority.group
  const meta = metaSchema.parse({
    kind: 'vault-meta-2', group, previous: prior?.head ?? null, sequence: (prior?.sequence ?? 0) + 1,
    sender: sender.id, rosterHash: hash(list),
  })
  const payload = seal(meta, recipients(list), data)
  const next = snapshot.parse({ meta, roster: list, payload, signature: sender.sign(statement(meta, payload)) })
  checkWrite(prior, next, Date.now())
  const ack = receipt.parse(await send(group, next, setup))
  check(ack.accepted === headOf(next), 'Snapshot not acknowledged')
  return active.parse({ seed: key, group, ...anchor(next) })
}

async function initialize(send: Send, recovery: Device, text: string, last?: Snapshot, setup?: string) {
  const key = seed()
  const owner = device(key)
  const epoch = (last?.meta.sequence ?? 0) + 1
  const cert = authority.parse({
    kind: 'vault-authority-2', group: recovery.id, recovery: recovery.publicKeys, owner: owner.publicKeys, epoch,
  })
  const list = authorize(owner, { authority: cert, rootSignature: recovery.sign(cert) }, epoch, [owner.publicKeys], null)
  return write(send, key, last, list, text, setup)
}

export async function create(send: Send, setup: string | undefined, plaintext: string, recoveryCode?: string) {
  const recovery = recoveryCode ?? seed()
  const session = await initialize(send, device(recovery), plaintext, undefined, setup === undefined ? undefined : digest.parse(setup))
  return { session, recovery }
}

async function request(send: Send, group: string, who: Device, after?: number, known?: string) {
  const body = readSchema.parse({
    kind: 'vault-read-2', group, sender: who.id, nonce: seed(), expiresAt: Date.now() + READ_MS - CLOCK_MARGIN, known, after,
  })
  return send(group, { body, signature: who.sign(body) })
}

export async function pull(send: Send, session: Session) {
  const self = device(session.seed)
  return decode(session, self, await request(send, session.group, self, session.sequence))
}

export async function poll(send: Send, session: Session) {
  if (!session.roster) return pull(send, session)
  const self = device(session.seed)
  const raw = await request(send, session.group, self, session.sequence, session.head)
  const result = z.strictObject({ unchanged: digest }).safeParse(raw)
  if (!result.success) return decode(session, self, raw)
  if (result.data.unchanged !== session.head) throw new VaultForkError('Wrong checkpoint')
  return null
}

function decode(session: Session, self: Device, raw: unknown) {
  const { packet, transition } = readSnapshot(session.group, raw, session.roster ? session : undefined)
  const { roster, meta, payload } = packet
  if (!session.roster) {
    check(meta.sequence > session.sequence && roster.grant.revision > session.sequence, 'Pending approval')
    check(hash(roster.authority.owner) === session.owner && roster.authority.epoch <= session.sequence, 'Wrong owner')
    if (meta.sequence === session.sequence + 1) check(meta.previous === session.head, 'Wrong invitation head')
  }
  check(roster.grant.members.some(key => hash(key) === self.id), 'Device revoked')
  const plaintext = unseal(self, meta, payload)
  return { transition, session: active.parse({ seed: session.seed, group: session.group, ...anchor(packet) }), plaintext }
}

export async function push(send: Send, session: Session, plaintext: string) {
  check(session.roster, 'Awaiting approval')
  return write(send, session.seed, session, session.roster, plaintext)
}

/** The app must have compared checkProof against the joining screen before invoking this. */
export async function admit(send: Send, session: Session, invite: string, proof: string) {
  requireOwner(session)
  const { body, expiresAt } = validProof(session, invite, proof)
  const current = await pull(send, session)
  if (current.transition !== 'same') throw new StaleInviteError('Stale invitation')
  const members = [...session.roster.grant.members, body.member]
  const list = authorize(device(session.seed), session.roster, session.sequence + 1, members, expiresAt)
  try {
    return await write(send, session.seed, session, list, current.plaintext)
  } catch (error) {
    if (stale(error)) throw new StaleInviteError('Stale invitation')
    throw error
  }
}

// A lost response is ambiguous. Retry only an explicit CAS conflict and
// only after authenticating the next data update under the same roster.
const stale = (error: unknown) => error instanceof Error && 'status' in error && error.status === 409
const MAX_ATTEMPTS = 3
function requireProgress(transition: Transition, first: boolean) {
  if (first && transition === 'same') return
  if (transition !== 'linked' && transition !== 'adjacent') {
    throw new VaultForkError('Sync and review before retrying')
  }
}

export async function revoke(send: Send, session: Session, id: string) {
  requireOwner(session)
  const { owner, members } = inspect(session)
  check(id !== owner && members.includes(id), 'Select a current guest device')
  let prior = session
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await pull(send, prior)
    requireProgress(current.transition, attempt === 0)
    const last = current.session
    requireOwner(last)
    const kept = last.roster.grant.members.filter(member => hash(member) !== id)
    const list = authorize(device(last.seed), last.roster, last.sequence + 1, kept, null)
    try {
      return await write(send, last.seed, last, list, current.plaintext)
    } catch (error) {
      if (!stale(error) || attempt + 1 === MAX_ATTEMPTS) throw error
      prior = last
    }
  }
  throw new Error('Revocation interrupted')
}

export async function recover(send: Send, recovery: string): Promise<Session> {
  const who = device(digest.parse(recovery))
  let last: Snapshot | undefined
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const raw = await request(send, who.id, who, last?.meta.sequence)
    const current = readSnapshot(who.id, raw, last ? anchor(last) : undefined)
    if (last) requireProgress(current.transition, false)
    const { packet } = current
    try {
      return await initialize(send, who, unseal(who, packet.meta, packet.payload), packet)
    } catch (error) {
      if (!stale(error) || attempt + 1 === MAX_ATTEMPTS) throw error
      last = packet
    }
  }
  throw new Error('Recovery interrupted')
}

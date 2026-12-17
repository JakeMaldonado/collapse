import { base64urlnopad as base } from '@scure/base'
import { z } from 'zod'
import QRCode from 'qrcode'
import { planFromFile, planToFile } from '../../src/shared/planFile'
import {
  advance, body, check, digest, hash, header, historySchema, identity, INVITE_MS, MAX_PLAN_BYTES,
  packetSchema, random, READ_MS, readBody, signature, verify, type Operation, type Packet, type State,
} from './protocol'
import { device, seal, unseal, type Device } from './keys'

function sign(who: Device, group: string, previous: string | null, op: Operation): Packet {
  const parsed = body.parse({ group, sender: who.id, previous, op })
  return packetSchema.parse({ body: parsed, signature: who.sign(parsed) })
}

function update(who: Device, state: State, op: Operation): Packet {
  const packet = sign(who, state.group, state.head, op)
  advance(state, packet, Date.now())
  return packet
}

export function bootstrap() {
  const recoveryCode = base.encode(random(32))
  const recovery = device(recoveryCode)
  const owner = device()
  const initial = sign(recovery, recovery.id, null, {
    action: 'start', recovery: recovery.publicKeys, owner: owner.publicKeys,
  })
  return { recoveryCode, owner, group: recovery.id, initial, anchor: { group: recovery.id, head: hash(initial) } }
}

export function read(who: Device, group: string) {
  const parsed = readBody.parse({
    action: 'read', group, sender: who.id, nonce: base.encode(random(32)), expiresAt: Date.now() + READ_MS,
  })
  return { body: parsed, signature: who.sign(parsed) }
}

export const revoke = (owner: Device, state: State, peer: string) =>
  update(owner, state, { action: 'revoke', member: peer })

export const recover = (recovery: Device, state: State, replacement: Device) =>
  update(recovery, state, { action: 'recover', owner: replacement.publicKeys })

const ticketSchema = z.strictObject({
  group: digest, head: digest, nonce: digest, expiresAt: z.int().positive(),
})

function parseTicket(scan: string) {
  check(scan.length <= 512, 'Invalid invitation')
  const ticket = ticketSchema.parse(JSON.parse(scan))
  const now = Date.now()
  check(ticket.expiresAt > now && ticket.expiresAt <= now + INVITE_MS, 'Expired invitation')
  return ticket
}

export async function invite(owner: Device, state: State) {
  check(owner.id === hash(state.owner), 'Only the owner can invite')
  const scan = JSON.stringify({
    group: state.group, head: state.head, nonce: base.encode(random(32)), expiresAt: Date.now() + INVITE_MS,
  })
  return { scan, qr: await QRCode.toString(scan, { type: 'terminal', small: true }) }
}

/** Direct return channel. Compare fingerprint on the joining device before confirming. */
export function join(peer: Device, scan: string) {
  const ticket = hash(parseTicket(scan))
  const proof = { ticket, member: peer.publicKeys }
  return { proof, signature: peer.sign(proof), fingerprint: hash(proof) }
}

export function confirm(owner: Device, state: State, original: string, reply: ReturnType<typeof join>, seen: string) {
  const ticket = parseTicket(original)
  check(ticket.group === state.group && ticket.head === state.head, 'Stale invitation')
  const member = identity.parse(reply.proof.member)
  const proof = { ticket: hash(ticket), member }
  check(hash(proof) === seen && reply.proof.ticket === proof.ticket, 'Fingerprint mismatch')
  verify(proof, signature.parse(reply.signature), member)
  return update(owner, state, { action: 'admit', ...proof, expiresAt: ticket.expiresAt })
}

/** The exact portable payload is displayed and approved before encryption. */
export function preview(raw: string) {
  check(new TextEncoder().encode(raw).length <= MAX_PLAN_BYTES, 'Plan exceeds demo size limit')
  const plan = planFromFile(raw)
  check(plan.shared && !plan.unshared, 'Only shared plans are eligible')
  const portable = planToFile(plan)
  check(new TextEncoder().encode(portable).length <= MAX_PLAN_BYTES, 'Plan exceeds demo size limit')
  return { portable, fingerprint: hash(portable) }
}

export function publish(who: Device, state: State, raw: string, confirmed: string) {
  const view = preview(raw)
  check(view.fingerprint === confirmed, 'Review changed plan again')
  const meta = header.parse({ group: state.group, sender: who.id, previous: state.head })
  const op = seal(meta, [state.recovery, ...state.members], new TextEncoder().encode(view.portable))
  return update(who, state, op)
}

export type Anchor = { readonly group: string, readonly head: string }

/** Never replace local state until the entire signed history and supplied checkpoint verify. */
export function receive(who: Device, raw: unknown, anchor?: Anchor) {
  const history = historySchema.parse(raw)
  const state = history.reduce<State | undefined>((prior, packet) => advance(prior, packet), undefined)
  check(state, 'Missing genesis')
  if (anchor) {
    check(anchor.group === state.group && history.some(packet => hash(packet) === anchor.head), 'Rollback or fork')
  } else {
    check(who.id === state.group, 'Devices require an independently trusted checkpoint')
  }
  check(who.id === state.group || state.members.some(member => hash(member) === who.id), 'Revoked device')
  const versions = history.flatMap(({ body: { op, ...meta } }) => {
    if (op.action !== 'publish' || !op.boxes.some(box => box.recipient === who.id)) return []
    return [preview(unseal(who, meta, op)).portable]
  })
  return { ...state, versions }
}

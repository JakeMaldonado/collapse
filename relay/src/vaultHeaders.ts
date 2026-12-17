import { z } from 'zod'
import { check, digest, hash, identity, signature, verify } from './protocol'
import { authority, findKey, headOf, StaleAdminWrite, metaSchema, statement, type Anchor, type Snapshot } from './vaultProtocol'

export const HEADER = {
  kind: 'X-Vault-Kind', sender: 'X-Vault-Sender', meta: 'X-Vault-Meta', proof: 'X-Vault-Proof',
  payload: 'X-Vault-Payload', owner: 'X-Vault-Owner', root: 'X-Vault-Root',
} as const

// The POST body remains authoritative. Preflight headers duplicate public
// data so the object can authenticate large writes before buffering payloads.
export function vaultHeaders(raw: unknown): Record<string, string> {
  const read = z.object({ body: z.object({ kind: z.literal('vault-read-2'), sender: digest }) }).safeParse(raw)
  if (read.success) return { [HEADER.kind]: 'read', [HEADER.sender]: read.data.body.sender }
  const packet = raw as Snapshot | undefined
  if (packet?.meta?.kind !== 'vault-meta-2') return {}
  const { roster, meta, payload } = packet
  const reset = roster.authority.epoch === meta.sequence && meta.sequence > 1
  return {
    [HEADER.kind]: 'write', [HEADER.sender]: meta.sender, [HEADER.meta]: JSON.stringify(meta),
    [HEADER.payload]: statement(meta, payload).payloadHash, [HEADER.proof]: packet.signature,
    ...(reset ? { [HEADER.owner]: JSON.stringify(roster.authority.owner), [HEADER.root]: roster.rootSignature } : {}),
  }
}

type HeadersView = { get(key: string): string | null }
const bounded = (headers: HeadersView, field: string, max: number) => {
  const text = headers.get(field)
  check(text && text.length <= max, 'Missing or oversized request header')
  return text
}

function resetKey(last: Anchor, headers: HeadersView, sender: string, sequence: number) {
  const { group, recovery } = last.roster.authority
  const owner = identity.parse(JSON.parse(bounded(headers, HEADER.owner, 5000)))
  check(hash(owner) === sender, 'Wrong replacement owner')
  const cert = authority.parse({ kind: 'vault-authority-2', group, recovery, owner, epoch: sequence })
  verify(cert, signature.parse(bounded(headers, HEADER.root, 5000)), recovery)
  return owner
}

export function preauthorize(last: Anchor, headers: HeadersView, kind: string, sender: string) {
  if (kind === 'read') {
    findKey(last.roster, sender)
    return
  }
  const meta = metaSchema.parse(JSON.parse(bounded(headers, HEADER.meta, 512)))
  check(meta.group === last.roster.authority.group && meta.sender === sender && sender !== meta.group, 'Unknown sender')
  const proof = signature.parse(bounded(headers, HEADER.proof, 5000))
  const id = headOf({ meta, signature: proof })
  const stale = id !== last.head && (meta.previous !== last.head || meta.sequence !== last.sequence + 1)
  const member = headers.get(HEADER.root) ?
    resetKey(last, headers, sender, meta.sequence) : findKey(last.roster, sender)
  const payloadHash = digest.parse(headers.get(HEADER.payload))
  verify({ meta, payloadHash }, proof, member)
  if (stale && meta.sequence <= last.sequence && (headers.get(HEADER.root) ||
    (sender === hash(last.roster.authority.owner) && meta.rosterHash !== hash(last.roster)))) {
    throw new StaleAdminWrite()
  }
  check(!stale, 'Stale header')
  return id
}

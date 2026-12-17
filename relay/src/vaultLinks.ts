import { z } from 'zod'
import { digest, hash, signature, verify } from './protocol'
import { checkAdvance, headOf, metaSchema, verified, type Anchor, type Snapshot, type Transition } from './vaultProtocol'

export const LINK_WINDOW = 64
const linkSchema = z.strictObject({ meta: metaSchema, payloadHash: digest, signature })

/** Only a complete chain of signed headers from our trusted checkpoint
 * can turn a gap into an automatic update. No intervening roster change
 * is eligible, even when identical members later return. */
function linked(last: Anchor, packet: Snapshot, links: unknown) {
  const expected = packet.meta.sequence - last.sequence - 1
  if (expected < 1 || expected >= LINK_WINDOW || !Array.isArray(links) || links.length !== expected) return false
  const rosterHash = hash(last.roster)
  if (packet.meta.rosterHash !== rosterHash) return false
  const members = new Map(last.roster.grant.members.map(member => [hash(member), member]))
  let previous = last.head
  for (const [offset, value] of links.entries()) {
    const result = linkSchema.safeParse(value)
    if (!result.success) return false
    const { meta, payloadHash, signature } = result.data
    if (meta.group !== packet.meta.group || meta.rosterHash !== rosterHash ||
      meta.sequence !== last.sequence + offset + 1 || meta.previous !== previous) return false
    const author = members.get(meta.sender)
    if (!author) return false
    try {
      verify({ meta, payloadHash }, signature, author)
    } catch {
      // A malformed proof cannot promote a quarantined gap to a linked update.
      return false
    }
    previous = headOf(result.data)
  }
  return previous === packet.meta.previous
}

export function readSnapshot(group: string, raw: unknown, last?: Anchor) {
  const { links, ...input } = z.looseObject({ links: z.unknown().optional() }).parse(raw)
  const packet = verified(group, input)
  const change: Transition = last ? checkAdvance(last, packet) : 'joined'
  const proven = last && change === 'gap' && linked(last, packet, links)
  const transition: Transition = proven ? 'linked' : change
  return { packet, transition }
}

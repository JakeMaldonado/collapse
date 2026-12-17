import { hash, packetSchema, type Packet } from './protocol'

export type Delivery =
  | { readonly status: 'accepted', readonly id: string }
  | { readonly status: 'pending', readonly reason: string, readonly packet: Packet }

type Submit = (packet: Packet) => Promise<unknown>

/** The caller keeps the sealed packet on timeout, refusal or lost acknowledgement.
 * No automatic re-encryption after a membership change. Pull, re-review and sign again. */
export async function deliver(raw: unknown, submit: Submit): Promise<Delivery> {
  const packet = packetSchema.parse(raw)
  const id = hash(packet)
  try {
    const result = await submit(packet)
    if (result && typeof result === 'object' && 'accepted' in result && result.accepted === id) {
      return { status: 'accepted', id }
    }
    return { status: 'pending', packet, reason: 'Relay did not acknowledge this exact change' }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unknown transport error'
    return { status: 'pending', packet, reason }
  }
}

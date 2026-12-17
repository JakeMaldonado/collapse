import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { ml_kem768_x25519 as kem } from '@noble/post-quantum/hybrid.js'
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64urlnopad as base } from '@scure/base'
import { bytes, check, digest, hash, random, type Identity, type Header, type Operation } from './protocol'

export function device(recoveryCode?: string) {
  const seed = recoveryCode === undefined ? random(32) : base.decode(digest.parse(recoveryCode))
  const derive = (purpose: string) => hkdf(sha256, seed, undefined, bytes(purpose), 32)
  const signing = ml_dsa65.keygen(derive('sign'))
  const exchange = kem.keygen(derive('exchange'))
  const publicKeys: Identity = {
    signing: base.encode(signing.publicKey),
    exchange: base.encode(exchange.publicKey),
  }
  return {
    publicKeys,
    id: hash(publicKeys),
    sign: (message: unknown) => base.encode(ml_dsa65.sign(bytes(message), signing.secretKey)),
    unwrap: (encapsulation: string) => kem.decapsulate(base.decode(encapsulation), exchange.secretKey),
  }
}
export type Device = ReturnType<typeof device>
type Publication = Extract<Operation, { action: 'publish' }>

function wrapCipher(shared: Uint8Array, meta: Header, id: string, nonce: string) {
  const context = bytes(['wrap', meta, id, nonce])
  const key = hkdf(sha256, shared, undefined, context, 32)
  return xchacha20poly1305(key, base.decode(nonce), context)
}

export function seal(meta: Header, recipients: readonly Identity[], plaintext: Uint8Array): Publication {
  const messageKey = random(32)
  const nonce = base.encode(random(24))
  const boxes = recipients.map(peer => {
    const recipient = hash(peer)
    const { cipherText, sharedSecret } = kem.encapsulate(base.decode(peer.exchange))
    const wrapped = wrapCipher(sharedSecret, meta, recipient, nonce).encrypt(messageKey)
    return { recipient, encapsulation: base.encode(cipherText), wrapped: base.encode(wrapped) }
  })
  const ciphertext = xchacha20poly1305(messageKey, base.decode(nonce), bytes(['plan', meta])).encrypt(plaintext)
  return { action: 'publish', nonce, boxes, ciphertext: base.encode(ciphertext) }
}

export function unseal(device: Device, meta: Header, data: Publication): string {
  const box = data.boxes.find(entry => entry.recipient === device.id)
  check(box, 'No key for this device')
  const shared = device.unwrap(box.encapsulation)
  const key = wrapCipher(shared, meta, device.id, data.nonce).decrypt(base.decode(box.wrapped))
  const plain = xchacha20poly1305(key, base.decode(data.nonce), bytes(['plan', meta])).decrypt(base.decode(data.ciphertext))
  return new TextDecoder('utf-8', { fatal: true }).decode(plain)
}

import { hash } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'

// Registration only. Yield between batches so the window and local IPC stay responsive.
const MAX_ATTEMPTS = 6_000_000
const BATCH = 1500
export async function registration(group: string): Promise<string> {
  const minute = Math.floor(Date.now() / 60_000)
  const prefix = 'collapse-registration-v1:' + group + ':' + minute + '.'
  for (let nonce = 0; nonce < MAX_ATTEMPTS; nonce++) {
    if (nonce % BATCH === 0) await setImmediate()
    const digest = hash('sha256', prefix + nonce, 'buffer')
    if (digest.readUIntBE(0, 3) < 64) return minute + '.' + nonce
  }
  throw new Error('Registration work limit reached. Try again.')
}

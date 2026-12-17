import { randomUUID, createHash } from 'node:crypto'
import { z } from 'zod'
import type { Records } from '../vaultRecords'

export const historical = z.strictObject({
  id: z.uuid(),
  key: z.string(),
  at: z.iso.datetime(),
  value: z.string(),
  after: z.string(),
})
type Previous = z.infer<typeof historical>
const fingerprint = (value?: string) =>
  createHash('sha256')
    .update(JSON.stringify(value ?? null))
    .digest('hex')
const MAX_HISTORY = 32 * 1024 * 1024

/** Retain the whole most recent batch, even for a large deletion. Entries remain
 * inside the encrypted local device file and never go to the Worker. */
export function remember(previous: Previous[], before: Records, next: Records) {
  const at = new Date().toISOString()
  const additions = Object.entries(before)
    .filter(([key, value]) => next[key] !== value)
    .map(([key, value]) => ({
      key,
      value,
      id: randomUUID(),
      at,
      after: fingerprint(next[key]),
    }))
  const retained: Previous[] = [...additions]
  let bytes = Buffer.byteLength(JSON.stringify(additions))
  for (const entry of previous) {
    bytes += Buffer.byteLength(JSON.stringify(entry))
    if (bytes > MAX_HISTORY || retained.length >= 256) break
    retained.push(entry)
  }
  return retained
}

export function restore(history: Previous[], current: Records, id: string) {
  const entry = history.find((row) => row.id === id)
  if (!entry || fingerprint(current[entry.key]) !== entry.after) throw new Error('A newer edit exists.')
  return { ...current, [entry.key]: entry.value }
}

import { createHash } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { z } from 'zod'
import type { VaultConflict } from '../../shared/vault'

type Records = Record<string, string>
export type Decision = Pick<VaultConflict, 'key' | 'token'> & { choice: 'local' | 'remote' }
const MAX_RAW = 16 * 1024 * 1024
const MAX_WIRE = 3 * 1024 * 1024
const schema = z.strictObject({ version: z.literal(1), records: z.record(z.string(), z.string()) })
export class SizeError extends Error {}
export function encodeSnapshot(records: Records): string {
  const raw = Buffer.from(JSON.stringify({ version: 1, records }))
  if (raw.length > MAX_RAW) throw new SizeError()
  const data = deflateRawSync(raw).toString('base64url')
  if (data.length > MAX_WIRE) throw new SizeError()
  return data
}
export function decodeSnapshot(data: string): Records {
  if (data.length > MAX_WIRE || !/^[a-zA-Z0-9_-]+$/.test(data)) throw new SizeError()
  const raw = inflateRawSync(Buffer.from(data, 'base64url'), { maxOutputLength: MAX_RAW })
  return schema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))).records
}

const row = (values: Records, key: string) => (Object.hasOwn(values, key) ? values[key]! : null)
const entry = (key: string, value: string | null): [string, string][] => (value === null ? [] : [[key, value]])
export const same = (a: Records, b: Records) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => row(b, key) === value)

function conflict(key: string, local: string | null, remote: string | null): VaultConflict {
  const token = createHash('sha256')
    .update(JSON.stringify([key, local, remote]))
    .digest('base64url')
  return { key, local, remote, token }
}

/** Missing keys represent deletions relative to the last common snapshot.
 * While disputed, keep each copy exactly where it was. Other keys can still converge. */
export function reconcile(
  base: Records,
  here: Records,
  there: Records,
  previous: VaultConflict[] = [],
  decision?: Decision,
  gap = false
) {
  const pending = new Set(previous.map((c) => c.key))
  const keys = new Set([...Object.keys(base), ...Object.keys(here), ...Object.keys(there)])
  if (
    decision &&
    (!pending.has(decision.key) ||
      conflict(decision.key, row(here, decision.key), row(there, decision.key)).token !== decision.token)
  ) {
    throw new Error('Conflict changed')
  }
  const kind = (key: string) => key.split('/')[0]
  const remoteKinds = new Set(Object.keys(there).map(kind))
  const removed = Object.keys(here).filter((key) => Object.hasOwn(base, key) && !Object.hasOwn(there, key))
  const pairs = Array.from(keys, (key) => {
    const local = row(here, key),
      remote = row(there, key),
      last = row(base, key)
    if (decision?.key === key) {
      const value = decision.choice === 'local' ? local : remote
      return { key, local: value, remote: value }
    }
    if (local === remote) return { key, local, remote }
    const unverified = gap && remote !== last
    const sweep =
      key.includes('/') &&
      local !== null &&
      last !== null &&
      remote === null &&
      (removed.length >= 5 || !remoteKinds.has(kind(key)))
    if (sweep || unverified || pending.has(key) || (local !== last && remote !== last)) {
      return { key, local, remote, conflict: conflict(key, local, remote) }
    }
    const value = local === last ? remote : local
    return { key, local: value, remote: value }
  })
  return {
    local: Object.fromEntries(pairs.flatMap((pair) => entry(pair.key, pair.local))),
    remote: Object.fromEntries(pairs.flatMap((pair) => entry(pair.key, pair.remote))),
    conflicts: pairs.flatMap((pair) => (pair.conflict ? [pair.conflict] : [])),
  }
}

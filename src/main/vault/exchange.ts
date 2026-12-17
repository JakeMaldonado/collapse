import { remember, restore } from './history'
import * as vault from '../../../relay/src/vault'
import { applyRecords, readRecords, validateRecords, type Records } from '../vaultRecords'
import { decodeSnapshot, encodeSnapshot, reconcile, same, type Decision } from './merge'
import { identity, type Saved } from './storage'

export type Locks = <T>(work: () => Promise<T>) => Promise<T>
export type Context = {
  data: string
  lock: Locks
  onChanged: (notes: boolean, keys: string[]) => void
  commit: (state: Saved) => Promise<void>
  send: vault.Send
}
const now = () => new Date().toISOString()

async function read(ctx: Context, state: Saved) {
  if (state.profile !== (await identity(ctx.data))) throw new Error('Data folder changed')
  // The base describes the remote snapshot. A quarantined addition might never
  // have existed on this Mac, so its missing directory is expected.
  const pending = new Set(state.conflicts.map((row) => row.key))
  const known = Object.fromEntries([
    ...Object.entries(state.base).filter(([key]) => !pending.has(key)),
    ...state.conflicts.flatMap((row) => (row.local === null ? [] : [[row.key, row.local]])),
  ])
  return readRecords(ctx.data, known)
}

function notify(ctx: Context, before: Records, after: Records) {
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).filter((key) => before[key] !== after[key])
  ctx.onChanged(
    keys.some((key) => key.startsWith('note/')),
    keys
  )
}

async function install(ctx: Context, records: Records, target: Records) {
  if (same(records, target)) return
  try {
    await applyRecords(ctx.data, records, target)
  } finally {
    // Even a failed apply could have replaced some files before interruption.
    notify(ctx, records, target)
  }
}

export async function restorePrevious(ctx: Context, state: Saved, id: string) {
  await ctx.lock(async () => {
    const before = await read(ctx, state)
    const history = state.history ?? []
    const found = history.find((entry) => entry.id === id)
    if (!found || state.conflicts.some((c) => c.key === found.key)) throw new Error('Stale restore')
    const after = restore(history, before, id)
    validateRecords(after)
    await ctx.commit({ ...state, history: remember(history, before, after) })
    await install(ctx, before, after)
  })
}

type Incoming = Awaited<ReturnType<typeof vault.pull>>
async function apply(ctx: Context, state: Saved, incoming: Incoming, remote: Records, decision?: Decision) {
  const records = await read(ctx, state)
  const gap = incoming.transition === 'gap' || incoming.transition === 'superseded'
  const result = reconcile(state.base, records, remote, state.conflicts, decision, gap)
  validateRecords(result.remote)
  validateRecords(result.local)
  const hold = (gap || !!state.hold) && result.conflicts.length > 0
  const outgoing = hold || same(remote, result.remote) ? null : encodeSnapshot(result.remote)
  const history = remember(state.history ?? [], records, result.local)
  const trusted = { ...state, hold, session: incoming.session, conflicts: result.conflicts, history }
  // Persist disputed copies and pre-images before advancing any local file.
  // Leave the old merge base intact until the apply has completed.
  if (!same(records, result.local) || incoming.session.head !== state.session.head) await ctx.commit(trusted)
  await install(ctx, records, result.local)
  const received = { ...trusted, verified: incoming.session.head, base: remote }
  const identical =
    state.verified === incoming.session.head &&
    !outgoing &&
    !decision &&
    same(records, result.local) &&
    JSON.stringify(result.conflicts) === JSON.stringify(state.conflicts)
  if (!identical) await ctx.commit(outgoing || hold ? received : { ...received, lastSync: now() })
  return { received, result, outgoing }
}

/** Network operations happen outside the local write lock. A lost ACK
 * triggers a fresh three-way merge instead of replaying an outdated write. */
export async function exchange(ctx: Context, state: Saved, decision?: Decision) {
  const unchanged =
    !decision &&
    state.verified === state.session.head &&
    !state.conflicts.length &&
    same(state.base, await ctx.lock(() => read(ctx, state)))
  const incoming = await (unchanged ? vault.poll : vault.pull)(ctx.send, state.session)
  if (!incoming) return
  const remote = decodeSnapshot(incoming.plaintext)
  validateRecords(remote)
  const { received, result, outgoing } = await ctx.lock(() => apply(ctx, state, incoming, remote, decision))
  if (!outgoing) return
  const session = await vault.push(ctx.send, received.session, outgoing)
  await ctx.commit({ ...received, session, verified: session.head, base: result.remote, lastSync: now() })
}

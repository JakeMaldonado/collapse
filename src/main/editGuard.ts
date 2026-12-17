import { AsyncLocalStorage } from 'node:async_hooks'
import type { Proposal } from '../shared/blocks/types'

const screens = new Map([
  ['note', 'notes'], ['person', 'people'], ['pin', 'map'], ['route', 'map'],
  ['item', 'supplies'], ['object', 'supplies'], ['plan', 'plans'],
])

export const screensFor = (keys: string[]): string[] =>
  [...new Set(keys.flatMap(key => screens.get(key.split('/')[0]!) ?? []))]

/** An addition receives a new ID and cannot overwrite a record. */
export function targets(kind: Proposal['kind'], changes: unknown): string[] {
  if (!Array.isArray(changes)) return []
  return changes.flatMap(change => {
    if (!change || typeof change !== 'object') return []
    if (kind === 'people' && typeof change.id === 'string') return ['person/' + change.id]
    if (kind === 'plan' && typeof change.plan?.id === 'string') return ['plan/' + change.plan.id]
    if (kind !== 'inventory') return []
    if (change.op === 'take_component' && typeof change.objectId === 'string') return ['object/' + change.objectId]
    if (typeof change.id !== 'string') return []
    return [(change.op === 'remove_object' ? 'object/' : 'item/') + change.id]
  })
}

/** One main renderer. Snapshot the generation before loading a screen, never on
 * a background list refresh that might leave a stale form or draft in place. */
export function editGuard() {
  let latest = 0
  let viewed = 0
  let modified = new Map<string, number>()
  const model = new AsyncLocalStorage<number>()
  return {
    beginView() { viewed = latest },
    changed(keys: string[]) {
      latest += 1
      modified = new Map([...modified, ...keys.map(key => [key, latest] as const)])
    },
    withModel: <T>(run: () => Promise<T>) => model.run(latest, run),
    proposalVersion: () => model.getStore() ?? latest,
    /** Capture when queued. Check inside the same lock that applies incoming changes. */
    check(keys: string[], proposedAt?: number) {
      const version = proposedAt ?? viewed
      return () => {
        if (!keys.some(key => (modified.get(key) ?? 0) > version)) return
        throw new Error(proposedAt === undefined
          ? 'Another Mac updated this record. Copy any draft, then reload this screen before editing.'
          : 'Another Mac edited this record. Ask for a new suggestion before applying changes.')
      }
    },
  }
}

import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { allTasks, type Plan } from '../shared/plan'
import { planToFile, PLAN_FILE_EXTENSION, withoutThumbnails } from '../shared/planFile'
import { mergePlans, newerWithTicks, revisionOrder } from '../shared/planMerge'
import { PLAN_ID, storedPlan } from '../shared/planSchema'
import { writeFileAtomic } from './atomicWrite'
import type { PlanStore } from './plans'
import { listSharedFiles, readSharedPlan, type SharedFile } from './sharedFolder'
import { archive, folderKey, isMissing, stopJournal } from './planJournal'

export interface PlanSync {
  readonly folderId: string
  beginSharing(plan: Plan): Promise<Plan>
  writeShared(plan: Plan): Promise<void>
  scan(): Promise<{ changed: string[] }>
  unshare(id: string): Promise<void>
}

export interface PlanSyncOptions {
  readonly store: PlanStore
  readonly folder: string
  readonly device: string
  readonly now: () => Date
}

export function withoutSharing(plan: Plan): Plan {
  const { unshared, syncedAt, syncFolder, syncIssue, syncPending, shareId, ...rest } = plan
  return { ...rest, shared: false }
}

const sameContent = (a: unknown, b: unknown): boolean => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)))
const planContent = (plan: Plan): Plan => {
  const { changedBy, ...rest } = withoutSharing(withoutThumbnails(plan))
  return rest
}

function keepThumbnails(plan: Plan, local: Plan | null): Plan {
  const thumbnails = new Map((local?.sources ?? []).flatMap(source => source.thumbnail ? [[source.ref, source.thumbnail] as const] : []))
  return { ...plan, sources: plan.sources.map(source => thumbnails.has(source.ref) ? { ...source, thumbnail: thumbnails.get(source.ref) } : source) }
}

const CONFLICT = 'Both versions are kept. Compare the saved plans in plans/conflicts before resolving the shared copy.'
const SESSION = 'A different copy is being shared. Stop sharing locally and compare the two copies before rejoining.'
const RETRY = 'The shared file could not be updated. Check the folder and its permissions. Collapse will retry.'
const MOVED = 'This plan belongs to a different folder. Choose its original folder to resume sharing.'

function ambiguous(a: Plan, b: Plan): boolean {
  const order = revisionOrder(a, b)
  if (order === 'concurrent') return true
  const names = new Map(allTasks(a).map(task => [task.id, task.title]))
  return allTasks(b).some(task => names.has(task.id) && names.get(task.id) !== task.title)
}

export function createPlanSync({ store, folder, device, now }: PlanSyncOptions): PlanSync {
  const fileOf = (id: string): string => {
    if (!PLAN_ID.test(id)) throw new Error('Invalid plan file name.')
    return path.join(folder, id + '.' + PLAN_FILE_EXTENSION)
  }
  const journal = stopJournal(store.directory, folder)
  const folderId = folderKey(folder)
  const elsewhere = (plan: Plan) => Boolean(plan.syncFolder && plan.syncFolder !== folderId)

  async function readCurrent(id: string): Promise<Plan | null> {
    try {
      const plan = await readSharedPlan(fileOf(id))
      if (plan.id !== id) throw new Error('The shared file contains a different plan.')
      return plan
    } catch (error) {
      if (isMissing(error)) return null
      throw new Error('The shared copy cannot be read and was left intact.', { cause: error })
    }
  }

  /** Rejoining an existing share is always an explicit gesture. */
  async function beginSharing(plan: Plan): Promise<Plan> {
    const current = await readCurrent(plan.id)
    const join = current && !await journal.stopped(current)
    const shareId = join ? current.shareId : randomUUID()
    const phases = plan.phases.map(phase => ({ ...phase, id: phase.id ?? randomUUID() }))
    return { ...withoutSharing(plan), phases, shared: true, shareId, syncFolder: folderId, syncPending: true }
  }

  async function mergeChecked(a: Plan, b: Plan): Promise<Plan> {
    const merged = mergePlans(a, b, now())
    if (!ambiguous(a, b) && storedPlan.safeParse(merged).success) return merged
    await Promise.all([archive(store.directory, a), archive(store.directory, b)])
    // Direct recovery writes without an existing local plan must leave a readable file.
    if (!await store.find(a.id)) return newerWithTicks(a, b, now())
    throw new Error(CONFLICT)
  }

  async function markIssue(id: string, error: unknown): Promise<boolean> {
    console.warn('Shared plan ' + id + ' needs attention', error)
    const plan = await store.find(id)
    const syncIssue = error instanceof Error && [CONFLICT, MOVED, SESSION].includes(error.message) ? error.message : RETRY
    if (!plan || plan.syncIssue === syncIssue) return false
    await store.save({ ...plan, syncIssue })
    return true
  }

  async function markStopped(plan: Plan): Promise<void> {
    await journal.remember(plan)
    await store.save({ ...withoutSharing(plan), unshared: true })
  }

  async function writeShared(plan: Plan): Promise<void> {
    if (!plan.shared) return
    if (elsewhere(plan)) throw new Error(MOVED)
    const current = await readCurrent(plan.id)
    if (await journal.stopped(plan)) return markStopped(plan)
    if (!current && plan.syncedAt) {
      // A missing folder is a temporary outage. A missing file inside it is a stop.
      await fs.readdir(folder)
      return markStopped(plan)
    }
    if (current && current.shareId !== plan.shareId && !await journal.stopped(current)) throw new Error(SESSION)
    const merged = current && current.shareId === plan.shareId
      ? await mergeChecked(withoutThumbnails(current), withoutThumbnails(plan))
      : withoutThumbnails(plan)
    const shared = { ...planContent(merged), shareId: plan.shareId, shared: true, changedBy: device }
    storedPlan.parse(shared)
    await writeFileAtomic(fileOf(plan.id), planToFile(shared))
    const local = await store.find(plan.id)
    if (local) await store.save({ ...keepThumbnails(shared, local), syncFolder: folderId, syncedAt: now().toISOString() })
  }

  async function absorbFile(entry: SharedFile): Promise<boolean> {
    if (!PLAN_ID.test(entry.id)) return false
    const incoming = await readSharedPlan(entry.file)
    if (incoming.id !== entry.id) throw new Error('The file name does not match the plan it holds.')
    const local = await store.find(entry.id)
    if (local && !local.shared) return false
    if (local && elsewhere(local)) throw new Error(MOVED)
    if (local && await journal.stopped(local)) {
      await markStopped(local)
      return true
    }
    if (await journal.stopped(incoming)) {
      if (!entry.conflict && local?.shared && local.shareId !== incoming.shareId) await writeShared(local)
      return false
    }
    if (local && local.shareId !== incoming.shareId) throw new Error(SESSION)
    if (entry.conflict && !await readCurrent(entry.id)) {
      await archive(store.directory, incoming)
      throw new Error('Waiting for the original file before resolving a conflict.')
    }
    const merged = local ? await mergeChecked(withoutThumbnails(local), incoming) : incoming
    const next: Plan = {
      ...keepThumbnails(merged, local), shared: true, unshared: false,
      syncFolder: folderId, syncedAt: local?.syncedAt ?? now().toISOString(),
    }
    const writeBack = entry.conflict || !sameContent(planContent(next), planContent(incoming))
    const changed = !local || !!local.syncPending || !sameContent(planContent(next), planContent(local))
    if (changed) await store.save({ ...next, syncPending: writeBack || undefined })
    if (writeBack) await writeShared(next)
    if (entry.conflict && await readCurrent(entry.id) && sameContent(await readSharedPlan(entry.file), incoming)) {
      await fs.rm(entry.file)
    }
    return changed
  }

  async function restoreStops(changed: Set<string>): Promise<void> {
    for (const pending of await journal.pending()) {
      try {
        await journal.deliver(pending, async () => {
          const plan = await store.find(pending.id)
          if (!plan || plan.shareId !== pending.shareId) return
          await markStopped(plan)
          changed.add(plan.id)
        })
      } catch (error) {
        if (await markIssue(pending.id, error)) changed.add(pending.id)
      }
    }
  }

  async function reconcileMissing(present: ReadonlySet<string>, changed: Set<string>): Promise<void> {
    for (const { id } of await store.list()) {
      if (present.has(id)) continue
      const local = await store.find(id)
      if (!local?.shared) continue
      try {
        if (elsewhere(local)) throw new Error(MOVED)
        if (local.syncedAt) await markStopped(local)
        else if (local.syncPending) await writeShared(local)
        else continue
        changed.add(id)
      } catch (error) {
        if (await markIssue(id, error)) changed.add(id)
      }
    }
  }

  async function scan(): Promise<{ changed: string[] }> {
    const changed = new Set<string>()
    await restoreStops(changed)
    const files = await listSharedFiles(folder)
    const issues = new Set<string>()
    for (const entry of [...files].sort((a, b) => Number(a.conflict) - Number(b.conflict))) {
      try {
        if (await absorbFile(entry)) changed.add(entry.id)
      } catch (error) {
        issues.add(entry.id)
        if (await markIssue(entry.id, error)) changed.add(entry.id)
      }
    }
    const present = new Set(files.map(entry => entry.id).filter(id => PLAN_ID.test(id)))
    for (const id of present) {
      if (issues.has(id)) continue
      const plan = await store.find(id)
      if (!plan?.syncIssue || !plan.shared) continue
      await store.save({ ...plan, syncIssue: undefined })
      changed.add(id)
    }
    await reconcileMissing(present, changed)
    return { changed: [...changed] }
  }

  async function unshare(id: string): Promise<void> {
    const plan = await store.get(id)
    if (!plan.shared) return
    if (elsewhere(plan)) throw new Error(MOVED)
    await journal.enqueue(plan)
    await store.save({ ...plan, shared: false, syncPending: true, syncFolder: folderId })
    try {
      await journal.deliver(plan, () => markStopped(plan))
    } catch (error) {
      await markIssue(id, error)
    }
  }

  return { folderId, beginSharing, writeShared, scan, unshare }
}

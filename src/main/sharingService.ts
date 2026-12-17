import { randomUUID } from 'node:crypto'
import { newerWithTicks, revisionOrder } from '../shared/planMerge'
import { nextRevision } from './planJournal'
import { dialog } from 'electron'
import type { Plan } from '../shared/plan'
import type { SyncSettings } from '../shared/types'
import type { PlanStore } from './plans'
import { createPlanSync, type PlanSync } from './planSync'
import type { Settings, SettingsStore } from './settings'
import { watchSharedFolder } from './sharedPlansWatch'

export interface SharingOptions {
  readonly settings: SettingsStore
  readonly planStore: PlanStore
  readonly onChanged: () => void
}

export const syncSettingsOf = (settings: Settings): SyncSettings => ({ deviceName: settings.deviceName, sharedPlansFolder: settings.sharedPlansFolder })

const NO_FOLDER = 'Choose a shared plans folder first, in Plans.'

/** Keeps shared plans in step with the shared folder on this computer, and holds the folder watcher. */
export function createSharingService({ settings, planStore, onChanged }: SharingOptions) {
  let active: { sync: PlanSync; stop: () => void } | null = null
  let chain: Promise<unknown> = Promise.resolve()

  /** Runs `fn` after every call queued before it. Scans and local changes to plans never interleave, so a stale read cannot overwrite a newer write. */
  function withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn)
    chain = run.catch(() => undefined)
    return run
  }

  const stop = (): void => {
    active?.stop()
    active = null
  }

  /** Starts (or restarts) the sync on the folder in the settings, or stops it when there is none. The old watcher's scan finishes first. */
  const restart = (): Promise<void> =>
    withLock(async () => {
      const current = await settings.read()
      stop()
      if (!current.sharedPlansFolder) return
      const folder = current.sharedPlansFolder
      const sync = createPlanSync({ store: planStore, folder, device: current.deviceName, now: () => new Date() })
      active = { sync, stop: watchSharedFolder({ folder, scan: () => withLock(() => sync.scan()), onChanged }) }
    })

  const requireSync = (): PlanSync => {
    if (!active) throw new Error(NO_FOLDER)
    return active.sync
  }

  /** After a local change is saved, a shared plan is written to the folder. A failure is logged: the local change stands. */
  async function publishSafely(plan: Plan): Promise<void> {
    if (!plan.shared || !active) return
    try {
      await active.sync.writeShared(plan)
    } catch (error) {
      console.log(`Plan ${plan.id} was saved here but its shared copy could not be written: ${(error as Error).message}`)
    }
  }

  const setTaskDone = (id: unknown, taskId: unknown, done: unknown, ensureFresh?: () => void): Promise<Plan> =>
    withLock(async () => {
      ensureFresh?.()
      const device = (await settings.read()).deviceName
      const updated = await planStore.setTaskDone(id, taskId, done, device)
      await publishSafely(updated)
      return planStore.get(id)
    })

  /** Re-read under the same lock used for scans. A proposal can wait in Ask while a
   * task is checked, sharing changes, or another device accepts a competing edit. */
  const savePlan = (proposal: Plan, ensureFresh?: () => void): Promise<void> =>
    withLock(async () => {
      ensureFresh?.()
      await savePlanUnlocked(proposal)
    })

  /** For callers already inside withLock, after a fresh read of the plan. */
  async function savePlanUnlocked(proposal: Plan): Promise<void> {
    const current = await planStore.find(proposal.id)
    if (!current) {
      if (proposal.shared || proposal.revision || proposal.phases.some(phase => phase.id)) {
        throw new Error('This plan was removed. Ask for a new plan.')
      }
      await planStore.save({ ...proposal, phases: proposal.phases.map(phase => ({ ...phase, id: randomUUID() })) })
      return
    }
    if (revisionOrder(current, proposal) !== 'equal') throw new Error('The plan changed. Ask for a fresh revision.')
    const revision = await nextRevision(planStore.directory, current)
    const merged = newerWithTicks({ ...proposal, revision }, current)
    const updated = await planStore.save({
      ...merged, shared: current.shared, unshared: current.unshared, shareId: current.shareId,
      syncFolder: current.syncFolder, syncPending: current.shared || current.syncPending,
      syncIssue: current.syncIssue, syncedAt: current.syncedAt,
    })
    await publishSafely(updated)
    onChanged()
  }

  const setShared = (id: string, shared: boolean, ensureFresh?: () => void): Promise<void> =>
    withLock(async () => {
      ensureFresh?.()
      const plan = await planStore.get(id)
      if (!shared) {
        await requireSync().unshare(id)
        return
      }
      const sync = requireSync()
      if (plan.syncPending && !plan.shared) throw new Error('Waiting for the previous stop request to reach the folder.')
      const next = plan.shared ? plan : await sync.beginSharing(plan)
      await planStore.save(next)
      await publishSafely(next)
    })

  const removePlan = (id: string, ensureFresh?: () => void): Promise<void> =>
    withLock(async () => {
      ensureFresh?.()
      if ((await planStore.get(id)).shared) await requireSync().unshare(id)
      await planStore.remove(id)
    })

  async function chooseFolder(): Promise<SyncSettings | null> {
    const chosen = await dialog.showOpenDialog({ title: 'Choose the shared plans folder', properties: ['openDirectory', 'createDirectory'] })
    const folder = chosen.filePaths[0]
    if (chosen.canceled || !folder) return null
    const next = await settings.setSharedPlansFolder(folder)
    await restart()
    return syncSettingsOf(next)
  }

  async function setDeviceName(name: unknown): Promise<SyncSettings> {
    const next = await settings.setDeviceName(name)
    await restart()
    return syncSettingsOf(next)
  }

  return { restart, stop, withLock, savePlan, savePlanUnlocked, setTaskDone, setShared, removePlan, chooseFolder, setDeviceName }
}

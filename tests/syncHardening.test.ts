import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { writeFileAtomic } from '../src/main/atomicWrite'
import { createSettingsStore } from '../src/main/settings'
import { createPlanStore, type PlanStore } from '../src/main/plans'
import { createPlanSync } from '../src/main/planSync'
import { createSharingService } from '../src/main/sharingService'
import { POLL_INTERVAL_MS, watchSharedFolder } from '../src/main/sharedPlansWatch'
import { planFromFile, planToFile } from '../src/shared/planFile'
import { mergePlans } from '../src/shared/planMerge'
import { basePlan, edited, taskOf } from './syncFixtures'
import { tempDir } from './helpers'

vi.mock('electron', () => ({ dialog: {} }))

const at = (time: string) => () => new Date(`2027-01-15T${time}:00Z`)
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('sync hardening', () => {
  it('REQ-SYNC-3 a tick made while a scan is reading the store survives locally and in the shared file', async () => {
    const root = await tempDir()
    const folder = path.join(root, 'shared')
    await fs.mkdir(folder)
    const alphaStore = createPlanStore(path.join(root, 'alpha'), at('12:00'))
    const alpha = createPlanSync({ store: alphaStore, folder, device: 'Alpha', now: at('12:00') })
    const betaStore = createPlanStore(path.join(root, 'beta'), at('12:30'))
    await betaStore.save({ ...basePlan(), shared: true, syncedAt: '2027-01-15T10:00:00.000Z' })
    const alphaCopy = await alphaStore.save({
      ...edited(basePlan(), '2027-01-15T12:00:00.000Z', { tasks: { t2: { done: true, doneAt: '2027-01-15T12:00:00.000Z', doneBy: 'Alpha' } } }),
      shared: true,
    })
    await alpha.writeShared(alphaCopy)

    let scanEntered = (): void => {}
    const entered = new Promise<void>((resolve) => {
      scanEntered = resolve
    })
    let scanFinished = (): void => {}
    const finished = new Promise<void>((resolve) => {
      scanFinished = resolve
    })
    let firstRead = true
    const slowStore: PlanStore = {
      ...betaStore,
      async find(id: string) {
        const copy = await betaStore.find(id)
        if (firstRead) {
          firstRead = false
          scanEntered()
          await sleep(50)
        }
        return copy
      },
    }

    const settings = createSettingsStore(path.join(root, 'settings.json'))
    await settings.setSharedPlansFolder(folder)
    await settings.setDeviceName('Beta')
    const sharing = createSharingService({ settings, planStore: slowStore, onChanged: () => scanFinished() })
    await sharing.restart()
    await entered
    await Promise.all([sharing.setTaskDone('plan-a', 't1', true), finished])
    sharing.stop()

    const local = await betaStore.get('plan-a')
    expect(taskOf(local, 't1')).toMatchObject({ done: true, doneBy: 'Beta' })
    expect(taskOf(local, 't2')).toMatchObject({ done: true, doneBy: 'Alpha' })
    const shared = planFromFile(await fs.readFile(path.join(folder, 'plan-a.collapse-plan'), 'utf8'))
    expect(taskOf(shared, 't1')).toMatchObject({ done: true, doneBy: 'Beta' })
    expect(taskOf(shared, 't2')).toMatchObject({ done: true, doneBy: 'Alpha' })
    await fs.rm(root, { recursive: true, force: true })
  })

  it('REQ-SYNC-3 two concurrent writes to one file both resolve, the file holds one of them, and no temp file is left behind', async () => {
    const dir = await tempDir()
    const file = path.join(dir, 'plan-a.collapse-plan')
    await Promise.all([writeFileAtomic(file, 'first\n'), writeFileAtomic(file, 'second\n')])
    expect(['first\n', 'second\n']).toContain(await fs.readFile(file, 'utf8'))
    expect(await fs.readdir(dir)).toEqual(['plan-a.collapse-plan'])
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('REQ-SYNC-3 a copy or tick dated more than a day ahead counts as now, so a copy dated 2099 does not win and a real later untick undoes its tick', () => {
    const now = new Date('2027-01-15T12:00:00.000Z')
    const future = edited(basePlan(), '2099-01-01T00:00:00.000Z', {
      title: 'From the future',
      tasks: { t1: { done: true, doneAt: '2099-01-01T00:00:00.000Z', doneBy: 'Clock' } },
    })
    const real = edited(basePlan(), '2027-01-15T12:30:00.000Z', {
      title: 'Real edit',
      tasks: { t1: { done: false, doneAt: '2027-01-15T12:30:00.000Z', doneBy: 'Beta' } },
    })
    const merged = mergePlans(future, real, now)
    expect(merged.title).toBe('Real edit')
    expect(taskOf(merged, 't1')).toMatchObject({ done: false, doneBy: 'Beta' })
  })

  it('REQ-SYNC-3 an incoming file that reuses task id t1 in another phase still merges to a valid plan, and the shared file stays readable', async () => {
    const root = await tempDir()
    const folder = path.join(root, 'shared')
    await fs.mkdir(folder)
    const store = createPlanStore(path.join(root, 'alpha'), at('12:00'))
    const sync = createPlanSync({ store, folder, device: 'Alpha', now: at('12:00') })
    const local = edited(basePlan(), '2027-01-15T12:00:00.000Z', { tasks: { t2: { done: true, doneAt: '2027-01-15T12:00:00.000Z', doneBy: 'Alpha' } } })
    const incoming = {
      ...basePlan(),
      updatedAt: '2027-01-15T11:00:00.000Z',
      shared: true,
      changedBy: 'Beta',
      phases: [
        { title: 'Day one', tasks: [taskOf(basePlan(), 't2')] },
        { title: 'Day two', tasks: [{ ...taskOf(basePlan(), 't1'), title: 'Another task' }] },
      ],
    }
    await fs.writeFile(path.join(folder, 'plan-a.collapse-plan'), planToFile(incoming))
    await sync.writeShared({ ...local, shared: true })

    const shared = planFromFile(await fs.readFile(path.join(folder, 'plan-a.collapse-plan'), 'utf8'))
    expect(shared.phases.map((phase) => phase.title)).toEqual(['Day one'])
    expect(taskOf(shared, 't2')).toMatchObject({ done: true, doneBy: 'Alpha' })
    await fs.rm(root, { recursive: true, force: true })
  })

  it('REQ-SYNC-2 many triggers during one slow scan cause at most one extra scan', async () => {
    vi.useFakeTimers()
    try {
      let release: () => void = () => {}
      let calls = 0
      const scan = vi.fn(() => {
        calls += 1
        if (calls > 1) return Promise.resolve({ changed: [] as string[] })
        return new Promise<{ changed: string[] }>((resolve) => {
          release = () => resolve({ changed: [] })
        })
      })
      const stop = watchSharedFolder({ folder: path.join('/nonexistent-collapse-folder', 'shared'), scan, onChanged: () => undefined })
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10)
      release()
      await vi.advanceTimersByTimeAsync(1)
      stop()
      expect(scan).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('REQ-SYNC-3 scanning a file identical to a local plan except for thumbnails changes nothing and does not rewrite the file', async () => {
    const root = await tempDir()
    const folder = path.join(root, 'shared')
    await fs.mkdir(folder)
    const store = createPlanStore(path.join(root, 'beta'), at('12:30'))
    const plan = basePlan()
    const source = { ref: 1, book: 'manual', bookTitle: 'Manual', topic: 'water', path: 'manual/1', title: 'Boil water', passage: 'Boil it.' }
    await store.save({ ...plan, shared: true, syncedAt: '2027-01-15T10:00:00.000Z', sources: [{ ...source, thumbnail: 'http://127.0.0.1:9999/thumb.png' }] })
    const file = path.join(folder, 'plan-a.collapse-plan')
    const onDisk = planToFile({ ...plan, shared: true, changedBy: 'Alpha', sources: [source] })
    await fs.writeFile(file, onDisk)

    const sync = createPlanSync({ store, folder, device: 'Beta', now: at('12:30') })
    expect((await sync.scan()).changed).toEqual([])
    expect(await fs.readFile(file, 'utf8')).toBe(onDisk)
    await fs.rm(root, { recursive: true, force: true })
  })

  it('REQ-SYNC-5 setDeviceName rejects a name containing the Unicode bidi override U+202E', async () => {
    const root = await tempDir()
    const store = createSettingsStore(path.join(root, 'settings.json'))
    await expect(store.setDeviceName('Kitchen‮laptop')).rejects.toThrow()
    await fs.rm(root, { recursive: true, force: true })
  })
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createPlanStore } from '../src/main/plans'
import { createSettingsStore } from '../src/main/settings'
import { basePlan, taskOf } from './syncFixtures'
import { tempDir } from './helpers'

vi.mock('node:os', async (original) => {
  const actual = await original<typeof import('node:os')>()
  const hostname = () => "Travel-MacBook.local"
  return { ...actual, hostname, default: { ...actual, hostname } }
})

describe('device name and shared folder', () => {
  it('REQ-SYNC-5 the device name defaults to the computer name without .local, and the shared folder to none', async () => {
    const dir = await tempDir()
    const settings = await createSettingsStore(path.join(dir, 'settings.json')).read()
    expect(os.hostname()).toBe("Travel-MacBook.local")
    expect(settings).toMatchObject({ deviceName: "Travel-MacBook", sharedPlansFolder: null })
  })

  it('REQ-SYNC-5 the device name can be changed (trimmed, 1 to 60 characters)', async () => {
    const dir = await tempDir()
    const store = createSettingsStore(path.join(dir, 'settings.json'))
    expect((await store.setDeviceName('  Kitchen laptop  ')).deviceName).toBe('Kitchen laptop')
    expect((await store.read()).deviceName).toBe('Kitchen laptop')
    await expect(store.setDeviceName('   ')).rejects.toThrow()
    await expect(store.setDeviceName('x'.repeat(61))).rejects.toThrow()
    expect((await store.read()).deviceName).toBe('Kitchen laptop')
  })

  it('REQ-SYNC-1 the shared plans folder is remembered, can be cleared, and must be an absolute path', async () => {
    const dir = await tempDir()
    const store = createSettingsStore(path.join(dir, 'settings.json'))
    expect((await store.setSharedPlansFolder('/Users/demo/Sync/plans')).sharedPlansFolder).toBe('/Users/demo/Sync/plans')
    await expect(store.setSharedPlansFolder('relative/plans')).rejects.toThrow()
    expect((await store.read()).sharedPlansFolder).toBe('/Users/demo/Sync/plans')
    expect((await store.setSharedPlansFolder(null)).sharedPlansFolder).toBeNull()
  })

  it('REQ-SYNC-5 ticking a task records when and on which device', async () => {
    const dir = await tempDir()
    const store = createPlanStore(dir, () => new Date('2027-01-15T12:00:00Z'))
    await store.save(basePlan())
    const ticked = await store.setTaskDone('plan-a', 't1', true, 'Kitchen laptop')
    expect(taskOf(ticked, 't1')).toMatchObject({ done: true, doneAt: '2027-01-15T12:00:00.000Z', doneBy: 'Kitchen laptop' })
    await fs.rm(dir, { recursive: true, force: true })
  })
})

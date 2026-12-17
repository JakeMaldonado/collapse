import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPlanStore } from '../src/main/plans'
import { createPlanSync } from '../src/main/planSync'
import { planFromFile, planToFile } from '../src/shared/planFile'
import { basePlan, edited, taskOf } from './syncFixtures'
import { tempDir } from './helpers'

const at = (time: string) => () => new Date(`2027-01-15T${time}:00Z`)
let root: string
let folder: string
beforeEach(async () => {
  root = await tempDir()
  folder = path.join(root, 'syncthing')
  await fs.mkdir(folder)
})
afterEach(() => fs.rm(root, { recursive: true, force: true }))

/** One computer: its own plan store, sharing `folder` under its own device name. */
const computer = (device: string, time = '12:00') => {
  const now = at(time)
  const store = createPlanStore(path.join(root, device), now)
  return { store, sync: createPlanSync({ store, folder, device, now }) }
}
const fileOf = (id: string) => path.join(folder, `${id}.collapse-plan`)
const readShared = async (id: string) => planFromFile(await fs.readFile(fileOf(id), 'utf8'))

describe('shared plans sync', () => {
  it('REQ-SYNC-1 a plan marked Shared is written to the folder as a .collapse-plan file, stamped with the device, and rewritten when it changes', async () => {
    const { store, sync } = computer('Alpha')
    const plan = await store.save({ ...basePlan(), shared: true })
    await store.save({ ...basePlan('plan-private') })
    await sync.writeShared(plan)
    await sync.writeShared(await store.get('plan-private'))
    expect(await fs.readdir(folder)).toEqual(['plan-a.collapse-plan'])
    expect((await readShared('plan-a')).changedBy).toBe('Alpha')

    await sync.writeShared({ ...plan, title: 'Renamed', updatedAt: '2027-01-15T12:30:00.000Z' })
    expect((await readShared('plan-a')).title).toBe('Renamed')
  })

  it('REQ-SYNC-2 a plan file that appears in the folder is added as a shared plan with the device that changed it, and a later change shows too', async () => {
    const alpha = computer('Alpha')
    const beta = computer('Beta')
    await alpha.sync.writeShared(await alpha.store.save({ ...basePlan(), shared: true }))

    expect((await beta.sync.scan()).changed).toEqual(['plan-a'])
    expect(await beta.store.get('plan-a')).toMatchObject({ shared: true, changedBy: 'Alpha', title: 'Cabin week' })

    await alpha.sync.writeShared({ ...(await alpha.store.get('plan-a')), title: 'Cabin fortnight', updatedAt: '2027-01-15T13:00:00.000Z' })
    expect((await beta.sync.scan()).changed).toEqual(['plan-a'])
    expect((await beta.store.get('plan-a')).title).toBe('Cabin fortnight')
    expect((await beta.sync.scan()).changed).toEqual([])
  })

  it('REQ-SYNC-2 a file that is not a plan is skipped without stopping the scan', async () => {
    const alpha = computer('Alpha')
    const beta = computer('Beta')
    await fs.writeFile(path.join(folder, 'junk.collapse-plan'), 'not json')
    await alpha.sync.writeShared(await alpha.store.save({ ...basePlan(), shared: true }))
    await expect(beta.sync.scan()).resolves.toEqual({ changed: ['plan-a'] })
  })

  it('REQ-SYNC-3 the same plan changed on two devices is merged in both the folder and the local copy: ticks by recency, nothing lost', async () => {
    const alpha = computer('Alpha')
    const beta = computer('Beta')
    await alpha.sync.writeShared(await alpha.store.save({ ...basePlan(), shared: true }))
    await beta.sync.scan()

    await alpha.store.save(edited(await alpha.store.get('plan-a'), '2027-01-15T12:00:00.000Z', { tasks: { t1: { done: true, doneAt: '2027-01-15T12:00:00.000Z', doneBy: 'Alpha' } } }))
    await beta.store.save(edited(await beta.store.get('plan-a'), '2027-01-15T12:10:00.000Z', { tasks: { t2: { done: true, doneAt: '2027-01-15T12:10:00.000Z', doneBy: 'Beta' } } }))
    await alpha.sync.writeShared(await alpha.store.get('plan-a'))
    await beta.sync.writeShared(await beta.store.get('plan-a'))

    const merged = await readShared('plan-a')
    expect(taskOf(merged, 't1')).toMatchObject({ done: true, doneBy: 'Alpha' })
    expect(taskOf(merged, 't2')).toMatchObject({ done: true, doneBy: 'Beta' })
    await alpha.sync.scan()
    expect(taskOf(await alpha.store.get('plan-a'), 't2')).toMatchObject({ done: true, doneBy: 'Beta' })
  })

  it('REQ-SYNC-3 a Syncthing conflict copy is merged into its plan and then deleted', async () => {
    const alpha = computer('Alpha')
    await alpha.sync.writeShared(await alpha.store.save({ ...basePlan(), shared: true }))
    const conflict = edited(basePlan(), '2027-01-15T12:45:00.000Z', { tasks: { t2: { done: true, doneAt: '2027-01-15T12:45:00.000Z', doneBy: 'Beta' } } })
    const conflictFile = path.join(folder, 'plan-a.sync-conflict-20270115-124500-ABCDEFG.collapse-plan')
    await fs.writeFile(conflictFile, planToFile(conflict))

    expect((await alpha.sync.scan()).changed).toEqual(['plan-a'])
    expect(taskOf(await alpha.store.get('plan-a'), 't2')).toMatchObject({ done: true, doneBy: 'Beta' })
    expect(taskOf(await readShared('plan-a'), 't2').done).toBe(true)
    await expect(fs.access(conflictFile)).rejects.toThrow()
  })

  it('REQ-SYNC-4 when a shared plan\'s file disappears, the local copy is kept and marked no longer shared', async () => {
    const beta = computer('Beta')
    const alpha = computer('Alpha')
    await alpha.sync.writeShared(await alpha.store.save({ ...basePlan(), shared: true }))
    await beta.sync.scan()
    await fs.rm(fileOf('plan-a'))

    expect((await beta.sync.scan()).changed).toEqual(['plan-a'])
    expect(await beta.store.get('plan-a')).toMatchObject({ title: 'Cabin week', shared: false, unshared: true })
  })

  it('REQ-SYNC-4 a plan marked Shared whose file was never written is not flagged', async () => {
    const { store, sync } = computer('Alpha')
    await store.save({ ...basePlan(), shared: true })
    await sync.scan()
    expect(await store.get('plan-a')).toMatchObject({ shared: true })
    expect((await store.get('plan-a')).unshared).toBeFalsy()
  })
})

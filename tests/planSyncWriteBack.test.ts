import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPlanStore } from '../src/main/plans'
import { createPlanSync } from '../src/main/planSync'
import { planFromFile } from '../src/shared/planFile'
import { basePlan, edited, taskOf } from './syncFixtures'
import { tempDir } from './helpers'

let root: string
let folder: string
beforeEach(async () => {
  root = await tempDir()
  folder = path.join(root, 'shared')
  await fs.mkdir(folder)
})
afterEach(() => fs.rm(root, { recursive: true, force: true }))

const computer = (device: string) => {
  const now = () => new Date('2027-01-15T12:00:00Z')
  const store = createPlanStore(path.join(root, device), now)
  return { store, sync: createPlanSync({ store, folder, device, now }) }
}
const shared = async (id = 'plan-a') => planFromFile(await fs.readFile(path.join(folder, `${id}.collapse-plan`), 'utf8'))

describe('two devices writing the shared file at the same moment', () => {
  it('REQ-SYNC-3 a scan that finds the file behind the local copy writes the merge back, and then both settle', async () => {
    const alpha = computer('Alpha')
    const beta = computer('Beta')
    const plan = { ...basePlan(), shared: true }
    // Both had the plan; each ticked a different task while the other's write raced theirs.
    await alpha.store.save(edited(plan, '2027-01-15T11:00:00Z', { tasks: { t1: { done: true, doneAt: '2027-01-15T11:00:00Z', doneBy: 'Alpha' } } }))
    await beta.store.save(edited(plan, '2027-01-15T11:00:01Z', { tasks: { t2: { done: true, doneAt: '2027-01-15T11:00:01Z', doneBy: 'Beta' } } }))
    // Beta wrote first; Alpha's write landed last, from a read taken before Beta's, so the file lost Beta's tick.
    await alpha.sync.writeShared(await alpha.store.get('plan-a'))
    expect(taskOf(await shared(), 't2').done).toBe(false)

    await beta.sync.scan()
    expect(taskOf(await shared(), 't2')).toMatchObject({ done: true, doneBy: 'Beta' })

    await alpha.sync.scan()
    const fromAlpha = await alpha.store.get('plan-a')
    expect([taskOf(fromAlpha, 't1').doneBy, taskOf(fromAlpha, 't2').doneBy]).toEqual(['Alpha', 'Beta'])

    // Settled: further scans on both sides change nothing and do not rewrite the file.
    const before = await fs.stat(path.join(folder, 'plan-a.collapse-plan'))
    expect((await beta.sync.scan()).changed).toEqual([])
    expect((await alpha.sync.scan()).changed).toEqual([])
    expect((await fs.stat(path.join(folder, 'plan-a.collapse-plan'))).mtimeMs).toBe(before.mtimeMs)
  })
})

describe('a Syncthing conflict copy with a later untick', () => {
  it('REQ-SYNC-3 an untick in a conflict copy that is newer than the tick wins on every device', async () => {
    const alpha = computer('Alpha')
    const plan = { ...basePlan(), shared: true }
    await alpha.store.save(edited(plan, '2027-01-15T11:00:00Z', { tasks: { t1: { done: true, doneAt: '2027-01-15T11:00:00Z', doneBy: 'Alpha' } } }))
    await alpha.sync.writeShared(await alpha.store.get('plan-a'))
    const file = await shared()
    const conflict = edited(file, '2027-01-15T11:00:00Z', { tasks: { t1: { done: false, doneAt: '2027-01-15T11:30:00Z', doneBy: 'Cousin' } } })
    await fs.writeFile(path.join(folder, 'plan-a.sync-conflict-20270115-113000-ABCDEF7.collapse-plan'), JSON.stringify({ format: 'collapse-plan', version: 1, plan: { ...conflict, changedBy: 'Cousin' } }))

    await alpha.sync.scan()
    expect(taskOf(await alpha.store.get('plan-a'), 't1')).toMatchObject({ done: false, doneBy: 'Cousin' })
    expect(taskOf(await shared(), 't1')).toMatchObject({ done: false, doneBy: 'Cousin' })
    expect((await fs.readdir(folder)).filter((name) => name.includes('conflict'))).toEqual([])
  })
})

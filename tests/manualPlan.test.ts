import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { tempDir } from './helpers'
import { createPlanStore } from '../src/main/plans'
import { createSharingService } from '../src/main/sharingService'
import { createSettingsStore } from '../src/main/settings'
import { createManualPlan } from '../src/main/manualPlan'
import { participantNames } from '../src/shared/manualPlan'
import { allTasks } from '../src/shared/plan'
import { personInput } from '../src/shared/peopleSchema'
import { planFromFile, planToFile } from '../src/shared/planFile'

vi.mock('electron', () => ({ dialog: {} }))
vi.mock('../src/main/sharedPlansWatch', () => ({ watchSharedFolder: () => () => undefined }))

let root: string
beforeEach(async () => { root = await tempDir() })
afterEach(() => fs.rm(root, { recursive: true, force: true }))

const member = { ...personInput.parse({ name: 'River', needs: ['Private charger'] }), id: 'person-a', addedAt: new Date().toISOString() }
const input = {
  title: 'Home', meeting: 'Cabin', contact: 'Radio at noon',
  participants: [{ name: member.name, id: member.id }],
  tasks: [{ title: 'Check supplies', phase: 0, who: ['River'] }],
  supplies: [{ name: 'Water', quantity: 2, unit: 'L', priority: 'critical' }],
}
async function session() {
  const store = createPlanStore(path.join(root, 'plans'))
  const settings = createSettingsStore(path.join(root, 'settings.json'))
  const folder = path.join(root, 'shared')
  await fs.mkdir(folder)
  await settings.setSharedPlansFolder(folder)
  await settings.setDeviceName('Test device')
  const service = createSharingService({ settings, planStore: store, onChanged: () => undefined })
  await service.restart()
  const save = (raw: unknown, people = [member]) => service.withLock(() => createManualPlan(raw, store, people, service.savePlanUnlocked))
  return { save, service, store, folder }
}

it('REQ-PLAN-3 writes a validated checklist and contacts without copying private roster fields', async () => {
  const { save, store } = await session()
  const plan = await save(input)
  expect(participantNames(plan)).toEqual(['River'])
  expect(plan.situation.constraints.join(' ')).toContain('Radio at noon')
  expect(allTasks(plan)[0]?.who).toEqual(['River'])
  expect(plan.supplies[0]).toMatchObject(input.supplies[0]!)
  expect(planToFile(plan)).not.toContain('Private charger')
  expect(planFromFile(planToFile(plan))).toEqual(await store.get(plan.id))
})

it('REQ-SYNC-3 revises a shared checklist with stable IDs and ticks, rejects stale work', async () => {
  const { save, store, service, folder } = await session()
  const { id } = await save(input)
  await service.setShared(id, true)
  const old = await store.get(id)
  const task = allTasks(old)[0]!
  await service.setTaskDone(id, task.id, true)
  const tasks = [{ ...input.tasks[0], id: task.id }, { title: 'Pack kit', who: [], phase: 0 }]
  const change = { ...input, title: 'Cabin', id, tasks, base: JSON.stringify(old) }
  await expect(save(change)).rejects.toThrow(/changed/i)
  const before = await store.get(id)
  const plan = await save({ ...change, base: JSON.stringify(before) })
  expect(allTasks(plan)[0]).toEqual(allTasks(before)[0])
  expect(plan.phases[0]?.id).toEqual(old.phases[0]?.id)
  expect(allTasks(plan)[1]).toMatchObject({ title: 'Pack kit', done: false })
  expect(planFromFile(await fs.readFile(path.join(folder, id + '.collapse-plan'), 'utf8')).title).toBe('Cabin')
})

it('REQ-PLAN-3 rejects ambiguous, missing and stale names plus unexpected changes', async () => {
  const { save, store } = await session()
  await expect(save(input, [member, { ...member, id: 'other' }])).rejects.toThrow(/people/i)
  await expect(save(input, [])).rejects.toThrow(/people/i)
  await expect(save(input, [{ ...member, id: 'other' }])).rejects.toThrow(/people/i)
  await expect(save({ ...input, participants: [] })).rejects.toThrow(/assign/i)
  await expect(save({ ...input, shared:true })).rejects.toThrow()
  await expect(save({ ...input, supplies:[{...input.supplies[0], quantity:0}] })).rejects.toThrow()
  expect(await store.list()).toEqual([])
})

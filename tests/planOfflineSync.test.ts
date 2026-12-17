import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createImageRegistry } from '../src/main/agent/blocks'
import { createSourceRegistry } from '../src/main/agent/sources'
import { TOOLS } from '../src/main/agent/tools'
import { EMPTY_LIBRARY } from '../src/main/library'
import { createProposalBook } from '../src/main/proposals'
import { createPlanStore } from '../src/main/plans'
import { createPlanSync } from '../src/main/planSync'
import { createSharingService } from '../src/main/sharingService'
import { createSettingsStore } from '../src/main/settings'
import { allTasks, keepProgress, type Plan } from '../src/shared/plan'
import { planFromFile, planToFile } from '../src/shared/planFile'
import { tempDir } from './helpers'
import { basePlan, taskOf } from './syncFixtures'

vi.mock('electron', () => ({ dialog: {} }))
vi.mock('../src/main/sharedPlansWatch', () => ({ watchSharedFolder: () => () => undefined }))

let root: string
let folder: string
const id = 'plan-a'
const file = () => path.join(folder, id + '.collapse-plan')
const read = async () => planFromFile(await fs.readFile(file(), 'utf8'))
beforeEach(async () => {
  root = await tempDir()
  folder = path.join(root, 'shared')
  await fs.mkdir(folder)
})
afterEach(() => fs.rm(root, { recursive: true, force: true }))

async function device(name: string, hour = 12) {
  const now = () => new Date(Date.UTC(2027, 0, 15, hour))
  const store = createPlanStore(path.join(root, name), now)
  const sync = createPlanSync({ store, folder, device: name, now })
  const settings = createSettingsStore(path.join(root, name + '.json'))
  await settings.setSharedPlansFolder(folder)
  await settings.setDeviceName(name)
  const service = createSharingService({ settings, planStore: store, onChanged: () => undefined })
  await service.restart()
  return { store, sync, service }
}

async function start(plan = basePlan()) {
  const a = await device('alpha')
  await a.store.save(plan)
  await a.service.setShared(id, true)
  return a
}

const revision = (before: Plan, titles: readonly string[]) => keepProgress(before, {
  ...basePlan(), updatedAt: '2027-01-15T11:00:00.000Z',
  phases: [{ title: 'Day one', tasks: titles.map((title, i) => ({ ...taskOf(basePlan(), 't1'), title, id: 't' + (i + 1) })) }],
})

it('REQ-SYNC-3 a replacement task cannot inherit a tick or resurrect a removed task after a stale replay', async () => {
  const a = await start()
  await a.service.setTaskDone(id, 't1', true)
  const original = await read()
  const next = revision(await a.store.get(id), ['Collect water'])
  expect(allTasks(next)[0]!.id).not.toBe('t1')
  await a.service.savePlan(next)
  await fs.writeFile(file(), planToFile(original))
  await a.sync.scan()
  expect(allTasks(await read()).map(task => [task.title, task.done])).toEqual([['Collect water', false]])
  expect((await a.sync.scan()).changed).toEqual([])
})

it('REQ-SYNC-1 accepted additions keep identities, sharing state and intervening ticks', async () => {
  const a = await start()
  const original = await a.store.get(id)
  const next = revision(original, ['Collect water', 'Split wood', 'Melt snow'])
  await a.service.setTaskDone(id, 't1', true)
  await a.service.savePlan(next)
  expect(taskOf(await read(), 't1')).toMatchObject({ title: 'Split wood', done: true })
  expect((await read()).phases[0]!.id).toBeDefined()
  expect(allTasks(await read())).toHaveLength(3)
  expect((await a.store.get(id)).shared).toBe(true)
})

it('REQ-SYNC-1 first publish retries after restart and never transmits local delivery fields', async () => {
  await fs.rmdir(folder)
  const a = await start()
  expect((await a.store.get(id)).syncPending).toBe(true)
  await a.service.setTaskDone(id, 't2', true)
  await fs.mkdir(folder)
  const restart = await device('alpha')
  await restart.sync.scan()
  expect(taskOf(await read(), 't2').done).toBe(true)
  expect((await restart.store.get(id)).syncPending).toBeFalsy()
  expect(await fs.readFile(file(), 'utf8')).not.toMatch(/syncPending|syncFolder|syncedAt|syncIssue/)
})

it('REQ-SYNC-3 undo observed across skewed clocks survives duplicated and reordered delivery', async () => {
  const a = await start()
  await a.service.setTaskDone(id, 't1', true)
  const original = await read()
  const b = await device('beta', 11)
  await b.sync.scan()
  await b.service.setTaskDone(id, 't1', false)
  await b.sync.scan()
  expect(taskOf(await read(), 't1').done).toBe(false)
  await a.sync.scan()
  await fs.writeFile(file(), planToFile(original))
  await a.sync.scan()
  expect(taskOf(await read(), 't1').done).toBe(false)
  expect((await b.sync.scan()).changed).toEqual([])
})

it.each(['delete', 'unshare'])('REQ-SYNC-4 %s prevents a stale peer from restarting delivery', async action => {
  const a = await start()
  const b = await device('beta')
  await b.sync.scan()
  const stale = await read()
  if (action === 'delete') await a.service.removePlan(id)
  else await a.service.setShared(id, false)
  await b.service.setTaskDone(id, 't2', true)
  await expect(fs.stat(file())).rejects.toMatchObject({ code: 'ENOENT' })
  await fs.writeFile(file(), planToFile(stale))
  await a.sync.scan()
  expect((await a.store.find(id))?.shared).toBeFalsy()
  if (action === 'delete') expect(await a.store.find(id)).toBeNull()
  await b.sync.scan()
  expect(taskOf(await b.store.get(id), 't2').done).toBe(true)
  expect((await b.store.get(id)).shared).toBe(false)
})

it('REQ-SYNC-4 disconnected unshare completes after restart', async () => {
  const a = await start()
  const offline = path.join(root, 'offline')
  await fs.rename(folder, offline)
  await a.service.setShared(id, false)
  expect((await a.store.get(id)).syncPending).toBe(true)
  await fs.rename(offline, folder)
  const b = await device('alpha')
  await b.sync.scan()
  await expect(fs.stat(file())).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await b.store.get(id)).syncPending).toBeFalsy()
})

it('REQ-SYNC-3 preserves a valid conflict when the union exceeds the phase limit', async () => {
  const a = await start(revision(basePlan(), Array.from({ length: 40 }, (_, i) => 'Task ' + i)))
  const original = await read()
  const extra = { ...taskOf(basePlan(), 't1'), id: 't41', title: 'Extra work' }
  const conflict = { ...original, phases: [{ title: 'Day one', tasks: [extra] }] }
  const other = path.join(folder, 'plan-a.sync-conflict-20270115-113000-X.collapse-plan')
  await fs.writeFile(other, planToFile(conflict))
  await a.sync.scan()
  expect(await fs.readFile(other, 'utf8')).toBe(planToFile(conflict))
  expect((await a.store.get(id)).syncIssue).toBeTruthy()
  expect(allTasks(await read())).toHaveLength(40)
})

it('REQ-SYNC-3 concurrent structural edits preserve both in the local conflict archive', async () => {
  const a = await start()
  const b = await device('beta')
  await b.sync.scan()
  const bRevision = revision(await b.store.get(id), ['Beta change'])
  await a.service.savePlan(revision(await a.store.get(id), ['Alpha change']))
  await b.service.savePlan(bRevision)
  await b.sync.scan()
  const saved = await b.store.get(id)
  expect(saved.syncIssue).toContain('plans/conflicts')
  expect(allTasks(saved)[0]!.title).toBe('Beta change')
  expect(allTasks(await read())[0]!.title).toBe('Alpha change')
  const files = await fs.readdir(path.join(root, 'beta', 'conflicts'))
  expect(files).toHaveLength(2)
})

it('REQ-SYNC-4 a new generation survives replay of the previous generation and allows deliberate rejoining', async () => {
  const a = await start()
  const b = await device('beta')
  await b.sync.scan()
  const stale = await read()
  await a.service.setShared(id, false)
  await b.sync.scan()
  await a.service.setShared(id, true)
  const current = await read()
  expect(current.shareId).not.toEqual(stale.shareId)
  await fs.writeFile(file(), planToFile(stale))
  await a.sync.scan()
  expect((await read()).shareId).toBe(current.shareId)
  await b.sync.scan()
  expect((await b.store.get(id)).shared).toBeFalsy()
  await b.service.setShared(id, true)
  expect((await b.store.get(id)).shareId).toBe(current.shareId)
  expect((await b.store.get(id)).syncPending).toBeFalsy()
})

it('REQ-SYNC-4 unshare stays pending when editing the private copy, then another folder cannot receive it', async () => {
  const a = await start()
  await fs.rename(folder, path.join(root, 'offline'))
  await a.service.setShared(id, false)
  await a.service.setTaskDone(id, 't1', true)
  expect((await a.store.get(id)).syncPending).toBe(true)
  const other = path.join(root, 'unrelated')
  await fs.mkdir(other)
  await createPlanSync({ store: a.store, folder: other, device: 'alpha', now: () => new Date() }).scan()
  expect(await fs.readdir(other)).toEqual([])
})

it('REQ-SYNC-2 a pending first publish is confined to the original folder', async () => {
  await fs.rmdir(folder)
  const a = await start()
  const other = path.join(root, 'unrelated')
  await fs.mkdir(other)
  await createPlanSync({ store: a.store, folder: other, device: 'alpha', now: () => new Date() }).scan()
  expect(await fs.readdir(other)).toEqual([])
  expect((await a.store.get(id)).syncIssue).toContain('different folder')
})

it('REQ-SYNC-3 preserves the newer accepted revision when an older proposal is accepted late', async () => {
  const a = await start()
  const initial = await a.store.get(id)
  await a.service.savePlan(revision(initial, ['Alpha change']))
  await expect(a.service.savePlan(revision(initial, ['Older change']))).rejects.toThrow('plan changed')
  expect(allTasks(await read())[0]!.title).toBe('Alpha change')
})

it('REQ-SYNC-3 a conflict arriving before the canonical file remains recoverable', async () => {
  const a = await start()
  const saved = await fs.readFile(file(), 'utf8')
  const other = path.join(folder, 'plan-a.sync-conflict-20270115-113000-X.collapse-plan')
  await fs.rename(file(), other)
  await a.sync.scan()
  expect(await fs.readFile(other, 'utf8')).toBe(saved)
})

it('REQ-PLAN-4 REQ-SYNC-1 accepted Ask revision reaches a peer after a full round trip', async () => {
  const a = await start()
  await a.service.setTaskDone(id, 't1', true)
  const b = await device('beta')
  await b.sync.scan()
  const proposals = createProposalBook(async (_, changes) => {
    for (const change of changes) await a.service.savePlan((change as { plan: Plan }).plan)
  })
  const tool = TOOLS.find(tool => tool.definition.function.name === 'propose_plan_update')!
  const plan = { title: 'Cabin week', objectives: ['Stay warm'], situation: { place: 'Longlac' },
    phases: [{ title: 'Day one', tasks: [{ title: 'Collect water' }] }] }
  const result = await tool.run({ id, plan }, {
    library: EMPTY_LIBRARY, documents: null, sources: createSourceRegistry(), images: createImageRegistry(),
    remainingChars: () => 1000, plans: a.store, proposals,
  })
  const block = result.blocks?.find(block => block.type === 'proposal')
  expect(block).toBeDefined()
  await proposals.resolve(block!.proposal.id, true)
  await b.sync.scan()
  expect(allTasks(await b.store.get(id)).map(task => [task.title, task.done])).toEqual([['Collect water', false]])
  expect((await a.sync.scan()).changed).toEqual([])
})

it('REQ-SYNC-4 a deleted plan remains deleted when an old copy arrives before its stop marker', async () => {
  const a = await start()
  const saved = await fs.readFile(file(), 'utf8')
  await a.service.removePlan(id)
  await fs.rename(folder, path.join(root, 'delayed'))
  await fs.mkdir(folder)
  await fs.writeFile(file(), saved)
  const b = await device('alpha')
  await b.sync.scan()
  expect(await b.store.find(id)).toBeNull()
})

it('REQ-SYNC-3 a delayed stop cannot delete a later generation', async () => {
  const a = await start()
  const old = await read()
  await fs.rename(folder, path.join(root, 'delayed'))
  await a.service.setShared(id, false)
  await fs.mkdir(folder)
  const fresh = { ...old, shareId: crypto.randomUUID() }
  await fs.writeFile(file(), planToFile(fresh))
  await a.sync.scan()
  expect((await read()).shareId).toBe(fresh.shareId)
  expect((await a.store.get(id)).shared).toBe(false)
})

it.each(['initial delivery', 'retry'])('REQ-SYNC-4 failed final stop save on %s can finish after restart and re-share', async mode => {
  const a = await start()
  const before = await read()
  const offline = path.join(root, 'offline')
  if (mode === 'retry') {
    await fs.rename(folder, offline)
    await a.service.setShared(id, false)
    await fs.rename(offline, folder)
  }
  const store = {
    ...a.store,
    save: async (plan: Plan) => {
      if (plan.unshared && !plan.syncPending) throw new Error('Simulated disk failure after stop delivery')
      return a.store.save(plan)
    },
  }
  const interrupted = createPlanSync({ store, folder, device: 'alpha', now: () => new Date() })
  if (mode === 'retry') await interrupted.scan()
  else await interrupted.unshare(id)
  await expect(fs.stat(file())).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await a.store.get(id)).toMatchObject({ shared: false, syncPending: true })
  const reopened = await device('alpha')
  await reopened.sync.scan()
  const stopped = await reopened.store.get(id)
  expect(stopped.syncPending).toBeFalsy()
  expect(stopped.unshared).toBe(true)
  expect((await fs.readdir(store.directory)).some(name => name.endsWith('.pending-stop'))).toBe(false)
  await reopened.service.setShared(id, true)
  expect((await read()).shareId).not.toBe(before.shareId)
})

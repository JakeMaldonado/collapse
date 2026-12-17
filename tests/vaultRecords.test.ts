import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { dataPaths } from '../src/shared/paths'
import { createPeopleStore } from '../src/main/people'
import { createInventoryStore } from '../src/main/inventory'
import { createRouteStore } from '../src/main/routes'
import { createPinStore } from '../src/main/pins'
import { createNoteStore } from '../src/main/notes'
import { createPlanStore } from '../src/main/plans'
import { createPlanSync } from '../src/main/planSync'
import { applyRecords, readRecords, validateRecords } from '../src/main/vaultRecords'
import { basePlan } from './syncFixtures'

let a: string
let b: string
beforeEach(async () => {
  a = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-source-'))
  b = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-destination-'))
})
afterEach(async () => {
  await Promise.all([a, b].map(dir => fs.rm(dir, { recursive: true, force: true })))
})

async function populate() {
  const paths = dataPaths(a)
  await createNoteStore(paths.notes).save({ title: 'Tools', body: 'Take a saw' })
  await createPeopleStore(paths.people).apply([{ op: 'add', person: { name: 'River' } }])
  await createInventoryStore(paths.inventory).apply([
    { op: 'add', item: { name: 'Rope' } },
    { op: 'add_object', name: 'Table', breakdown: { object: 'Table', components: [{ name: 'Leg' }] } },
  ])
  await createPinStore(paths.pins).add({ name: 'Site', kind: 'cache', lat: 40, lon: -90 })
  await createRouteStore(paths.routes).add({ name: 'Trail', waypoints: [{ lat: 40, lon: -90 }, { lat: 42, lon: -91 }] })
  await createPlanStore(paths.plans).save({ ...basePlan(), shared: true, shareId: randomUUID(), syncFolder: 'private', changedBy: 'private' })
  await fs.mkdir(paths.conversations)
  await fs.writeFile(path.join(paths.conversations, 'chat.json'), 'private')
  await fs.writeFile(paths.settings, 'private')
  await fs.writeFile(path.join(paths.notes, 'NOT A NOTE.md'), 'private')
  await fs.writeFile(path.join(paths.plans, 'plan-a.json.bak'), 'private')
  return readRecords(a)
}

it('REQ-VAULT-1 round-trips the six approved categories with stable ids, then removes only approved records', async () => {
  const first = await populate()
  expect(Object.keys(first).map(k => k.split('/')[0]).sort()).toEqual(['item','note','object','person','pin','plan','route'])
  expect(JSON.stringify(first)).not.toContain('private')
  await applyRecords(b, {}, first)
  expect(await readRecords(b)).toStrictEqual(first)
  const paths = dataPaths(b)
  expect(await createInventoryStore(paths.inventory).objects()).toMatchObject([{ name: 'Table', breakdown: { components: [{ name: 'Leg' }] } }])
  expect((await createPlanStore(paths.plans).get('plan-a')).shared).toBeFalsy()
  expect(await createRouteStore(paths.routes).list()).toMatchObject([{ name: 'Trail', waypoints: [{ lat: 40, lon: -90 }, { lat: 42, lon: -91 }] }])
  expect(await createNoteStore(paths.notes).list()).toMatchObject([{ title: 'Tools', body: 'Take a saw' }])
  await fs.writeFile(paths.settings, 'private')
  await applyRecords(b, first, {})
  expect(await readRecords(b)).toEqual({})
  expect(await fs.readFile(paths.settings, 'utf8')).toEqual('private')
})

it('REQ-VAULT-1 rejects stale applies and leaves external Markdown edits intact', async () => {
  const previous = await populate()
  const source = path.join(a, 'notes', 'tools.md')
  const edit = '  Title\r\n\r\n    # example\r\n'
  await fs.writeFile(source, edit)
  await expect(applyRecords(a, previous, {})).rejects.toThrow()
  const current = await readRecords(a)
  await applyRecords(b, {}, current)
  expect(await fs.readFile(path.join(b, 'notes', 'tools.md'), 'utf8')).toEqual(edit)
})

it('REQ-VAULT-1 rejects unsafe names, injected fields, noncanonical values, coordinates and forbidden data before writing', async () => {
  const valid = await populate()
  const badPlan = { ...basePlan(), phases: [{ ...basePlan().phases[0], hidden: 'blocked' }] }
  for (const bad of [
    { 'note/../stolen': JSON.stringify({ id: '../stolen', markdown: 'Bad' }) },
    { 'note/test': valid['note/tools']! },
    { 'conversation/private': '{}' },
    { 'plan/plan-a': JSON.stringify({ ...basePlan(), shared: true }) },
    { 'plan/plan-a': JSON.stringify({ ...basePlan(), syncFolder: '/private' }) },
    { 'plan/plan-a': JSON.stringify(badPlan) },
    { 'note/tools': ' ' + valid['note/tools'] },
    { 'pin/pin-a': JSON.stringify({ name: 'Pin', kind: 'other', note: '', lat: 91, lon: 0, id: 'pin-a', createdAt: new Date().toISOString() }) },
    JSON.parse('{"__proto__":"{}"}'),
  ]) {
    expect(() => validateRecords(bad)).toThrow()
    await expect(applyRecords(b, {}, { ...valid, ...bad })).rejects.toThrow()
    expect(await fs.readdir(b)).toEqual([])
  }
})

it('REQ-VAULT-1 fails closed on damaged local records, wrong plan names and duplicate ids', async () => {
  await populate()
  const people = dataPaths(a).people
  const raw = JSON.parse(await fs.readFile(people, 'utf8'))
  await fs.writeFile(people, JSON.stringify({ ...raw, people: [...raw.people, ...raw.people] }))
  await expect(readRecords(a)).rejects.toThrow()
  await fs.writeFile(people, 'bad')
  await expect(readRecords(a)).rejects.toThrow()
  await fs.writeFile(people, JSON.stringify(raw))
  await fs.writeFile(path.join(a, 'plans', 'plan-b.json'), JSON.stringify(basePlan()))
  await expect(readRecords(a)).rejects.toThrow()
  await expect(readRecords(path.join(a, 'offline-volume'))).rejects.toThrow()
})

it('REQ-VAULT-1 rejects links to files and folders and never follows them on writes', async () => {
  const records = await populate()
  await fs.symlink(dataPaths(a).notes, dataPaths(b).notes)
  await expect(readRecords(b)).rejects.toThrow()
  await expect(applyRecords(b, {}, records)).rejects.toThrow()
  await fs.unlink(dataPaths(b).notes)
  await fs.symlink(dataPaths(a).people, dataPaths(b).people)
  await expect(readRecords(b)).rejects.toThrow()
  await fs.unlink(dataPaths(b).people)
  await fs.link(dataPaths(a).people, dataPaths(b).people)
  await expect(readRecords(b)).rejects.toThrow()
  await expect(readRecords(dataPaths(b).people)).rejects.toThrow()
})

it.each(['edit', 'remove'])('REQ-VAULT-1 %s of a shared plan never auto-forwards to a plain folder or reimports stale data', async op => {
  const store = createPlanStore(dataPaths(a).plans)
  const sync = createPlanSync({ store, folder: b, device: 'Test', now: () => new Date() })
  const shared = await sync.beginSharing(basePlan())
  await store.save(shared)
  await sync.writeShared(shared)
  const file = path.join(b, 'plan-a.collapse-plan')
  const original = await fs.readFile(file, 'utf8')
  const before = await readRecords(a)
  await applyRecords(a, before, before)
  expect((await store.get('plan-a')).shared).toBe(true)
  const after: Record<string, string> = op === 'edit' ? { 'plan/plan-a': before['plan/plan-a']!.replace('Cabin week', 'New plan') } : {}
  await applyRecords(a, before, after)
  await sync.scan()
  expect(await readRecords(a)).toEqual(after)
  expect(await fs.readFile(file, 'utf8')).toBe(original)
  expect((await store.find('plan-a'))?.shared).toBeFalsy()
})

it('REQ-VAULT-1 a missing collection or directory must not imply a mass deletion', async () => {
  const first = await populate()
  for (const collection of ['people', 'inventory', 'routes', 'pins', 'notes', 'plans'] as const) {
    const file = dataPaths(a)[collection]
    await fs.rename(file, file + '.hidden')
    await expect(readRecords(a, first)).rejects.toThrow()
    await fs.rename(file + '.hidden', file)
  }
  await createNoteStore(dataPaths(a).notes).remove('tools')
  expect(await readRecords(a, first)).not.toHaveProperty('note/tools')
})

it('REQ-VAULT-1 a changed note leaves the concurrent pending folder delivery alone', async () => {
  const paths = dataPaths(a)
  const before = await populate()
  const store = createPlanStore(paths.plans)
  const pending = { ...await store.get('plan-a'), syncPending: true }
  await store.save(pending)
  const next = { ...before, 'note/tools': before['note/tools']!.replace('Take a saw', 'Remember the saw') }
  await applyRecords(a, before, next)
  expect(await store.get('plan-a')).toStrictEqual(pending)
  expect(await readRecords(a)).toStrictEqual(next)
})

it('REQ-VAULT-1 preserves valid legacy plans without publishing device labels, folder details or thumbnails', async () => {
  const paths = dataPaths(a)
  const store = createPlanStore(paths.plans)
  await store.save(basePlan())
  const file = path.join(paths.plans, 'plan-a.json')
  const raw = JSON.parse(await fs.readFile(file, 'utf8'))
  const tasks = raw.phases[0].tasks.map(({ who, ...task }: { who: unknown }) => ({ ...task, doneBy: 'private' }))
  const sources = [{ ref: 1, book: 'docs', bookTitle: 'Manual', topic: 'general', path: '/A/Manual', title: 'A', passage: '', thumbnail: 'private' }]
  const legacy = { ...raw, syncedAt: raw.createdAt, syncFolder: 'private', phases: [{ ...raw.phases[0], tasks }], sources }
  await fs.writeFile(file, JSON.stringify(legacy))
  const first = await readRecords(a)
  expect(JSON.stringify(first)).not.toContain('private')
  await applyRecords(b, {}, first)
  expect(await readRecords(b)).toEqual(first)
})

it('REQ-VAULT-1 refuses to overwrite an ignored case variant on a case-insensitive drive', async () => {
  await fs.mkdir(dataPaths(a).notes)
  const file = path.join(a, 'notes', 'TOOLS.md')
  await fs.writeFile(file, 'Private manual file')
  const records = { 'note/tools': JSON.stringify({ id: 'tools', markdown: '# New' }) }
  const alias = path.join(a, 'notes', 'tools.md')
  if (await fs.stat(alias).then(() => true, () => false)) await expect(applyRecords(a, {}, records)).rejects.toThrow()
  else await applyRecords(a, {}, records)
  expect(await fs.readFile(file, 'utf8')).toBe('Private manual file')
})

it('REQ-VAULT-1 a small file descriptor budget can handle hundreds of notes', async () => {
  await fs.mkdir(dataPaths(a).notes)
  for (let i = 0; i < 320; i++) await fs.writeFile(path.join(a, 'notes', 'note-' + i + '.md'), '# Shared')
  const first = await readRecords(a)
  expect(Object.keys(first)).toHaveLength(320)
})

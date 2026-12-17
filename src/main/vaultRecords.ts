import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { dataPaths } from '../shared/paths'
import { PLAN_ID, storedPlan } from '../shared/planSchema'
import { writeFileAtomic } from './atomicWrite'
import { ID as NOTE_ID } from './notes'
import { isMissing, nextRevision, stopJournal } from './planJournal'
import { collections, encode, entries, lossless, validateRecords, type Records } from './vaultRecordsSchema'

export { validateRecords, type Records }

const READ_BATCH = 16
const MAX_FILE_BYTES = 16 * 1024 * 1024
const MOVED = 'Local records changed during sync. Try again.'
const UNSAFE = 'Device sync requires regular, unlinked record files in the selected data folder.'
const planExtras = z.strictObject({
  syncFolder: z.string().optional(), syncIssue: z.string().optional(),
  syncPending: z.boolean().optional(), syncedAt: z.iso.datetime().optional(),
})
type Paths = ReturnType<typeof dataPaths>
type Collection = keyof typeof collections
type File = { file: string; source: string | null; rows: [string, string][] }
type Change = { file: string; source: string | null; text: string | null }
const kinds = Object.keys(collections) as Collection[]

async function stat(file: string) {
  try {
    return await fs.lstat(file)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

async function folder(dir: string, required = true): Promise<boolean> {
  const info = await stat(dir)
  if (!info && !required) return false
  if (!info?.isDirectory()) throw new Error(UNSAFE)
  return true
}

async function readFile(file: string): Promise<string | null> {
  const info = await stat(file)
  if (!info) return null
  if (!info.isFile() || info.nlink !== 1 || info.size > MAX_FILE_BYTES) throw new Error(UNSAFE)
  const fd = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = await fd.stat()
    if (opened.dev !== info.dev || opened.ino !== info.ino || opened.nlink !== 1) throw new Error(MOVED)
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await fd.readFile())
  } finally {
    await fd.close()
  }
}

// Older local plans predate task assignments. No other absent or malformed field may be dropped.
function localPlan(text: string) {
  const raw = JSON.parse(text)
  const { syncFolder, syncIssue, syncPending, syncedAt, ...body } = raw
  const phases = z.array(z.looseObject({ tasks: z.array(z.looseObject({ who: z.array(z.string()).default([]) })) })).parse(body.phases)
  const plan = lossless(storedPlan, { ...body, phases })
  return { ...plan, ...planExtras.parse({ syncFolder, syncIssue, syncPending, syncedAt }) }
}

async function individual(dir: string, kind: 'note' | 'plan'): Promise<File[]> {
  if (!await folder(dir, false)) return []
  const extension = kind === 'note' ? '.md' : '.json'
  const allowed = kind === 'note' ? NOTE_ID : PLAN_ID
  const names = (await fs.readdir(dir)).filter(name => name.endsWith(extension) && allowed.test(name.slice(0, -extension.length)))
  const load = async (name: string): Promise<File> => {
    const file = path.join(dir, name)
    const source = await readFile(file)
    if (source === null) throw new Error(MOVED)
    const id = name.slice(0, -extension.length)
    const raw = kind === 'note' ? { id, markdown: source } : localPlan(source)
    if (raw.id !== id) throw new Error('A plan id does not match its filename.')
    return { file, source, rows: [encode(kind, raw)] }
  }
  const batches = Array.from({ length: Math.ceil(names.length / READ_BATCH) }, (_, index) => index * READ_BATCH)
  return batches.reduce(async (before, start) => {
    const collected = await before
    const rows = await Promise.all(names.slice(start, start + READ_BATCH).map(load))
    return [...collected, ...rows]
  }, Promise.resolve<File[]>([]))
}

async function inspect(paths: Paths) {
  await folder(paths.root)
  const groups = await Promise.all(kinds.map(async kind => {
    const file = paths[kind]
    const source = await readFile(file)
    const rows = source === null ? [] : collections[kind].read(JSON.parse(source))
    return { kind, file, source, rows }
  }))
  const files = [...groups, ...await individual(paths.notes, 'note'), ...await individual(paths.plans, 'plan')]
  const rows = files.flatMap(file => file.rows)
  const records: Records = Object.fromEntries(rows)
  if (Object.keys(records).length !== rows.length) throw new Error('Local records contain duplicate ids.')
  return { files, groups, records }
}

/** App removals leave a (possibly empty) collection file or parent directory.
 * An entire store going missing may instead indicate a failed mount or restore. */
export async function readRecords(dataDir: string, known: Records = {}): Promise<Records> {
  const paths = dataPaths(dataDir)
  const present = new Set(Object.keys(known).map(key => key.split('/')[0]))
  const view = await inspect(paths)
  if (present.has('note')) await folder(paths.notes)
  if (present.has('plan')) await folder(paths.plans)
  const prefixes = { people: ['person'], inventory: ['object', 'item'], pins: ['pin'], routes: ['route'] }
  if (view.groups.some(group => group.source === null && prefixes[group.kind].some(kind => present.has(kind)))) {
    throw new Error('A local collection is missing. Check the selected data folder before syncing.')
  }
  return view.records
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
type View = Awaited<ReturnType<typeof inspect>>

function changes(paths: Paths, view: View, next: Records): Change[] {
  const list = entries(next)
  // Do not reorder an existing inventory just because a peer serialized keys differently.
  const groups = view.groups.flatMap(({ kind, source, file, rows }) => {
    const data = collections[kind].write(list)
    const rowMap = Object.fromEntries(collections[kind].read(data))
    return isDeepStrictEqual(Object.fromEntries(rows), rowMap) ? [] : [{ file, source, text: pretty(data) }]
  })
  const existing = new Map(view.files.map(file => [file.file, file.source]))
  const ids = new Set([...Object.keys(view.records), ...Object.keys(next)])
  return [...groups, ...Array.from(ids).flatMap(key => {
    if (view.records[key] === next[key]) return []
    const [kind, id] = key.split('/')
    if (kind !== 'note' && kind !== 'plan') return []
    const file = kind === 'note' ? path.join(paths.notes, id + '.md') : path.join(paths.plans, id + '.json')
    const target = next[key]
    const text = target === undefined ? null : kind === 'note' ? JSON.parse(target).markdown : pretty(JSON.parse(target))
    return [{ file, source: existing.get(file) ?? null, text }]
  })]
}

// An incoming edit must never be forwarded to another trust domain by the shared-folder watcher.
// A local stop receipt prevents a stale file from bringing back a deleted plan.
async function detach(paths: Paths, change: Change): Promise<string | null> {
  if (change.source === null || path.dirname(change.file) !== paths.plans) return change.text
  const previous = localPlan(change.source)
  if (previous.shared) await stopJournal(paths.plans, paths.plans).remember(previous)
  if (change.text === null) return null
  const revision = await nextRevision(paths.plans, previous)
  const sharing = previous.shared ? { shared: false, unshared: true } : {
    shared: previous.shared, unshared: previous.unshared, shareId: previous.shareId, syncFolder: previous.syncFolder,
    syncIssue: previous.syncIssue, syncPending: previous.syncPending, syncedAt: previous.syncedAt,
  }
  return pretty({ ...JSON.parse(change.text), ...sharing, revision })
}

async function check(paths: Paths, change: Change) {
  await folder(paths.root)
  const dir = path.dirname(change.file)
  if (dir !== paths.root && !await folder(dir, false) && change.source !== null) throw new Error(MOVED)
  if (await readFile(change.file) !== change.source) throw new Error(MOVED)
  if (path.dirname(change.file) === paths.plans && change.source && change.text) {
    const author = await readFile(path.join(paths.plans, '.revision-author'))
    if (author !== null) z.uuid().parse(author)
  }
}

/** Caller holds the application mutation lock including shared-folder scans. Validate the
 * whole snapshot before writing, then compare each file again to catch external edits. */
export async function applyRecords(dataDir: string, expected: Records, next: Records): Promise<void> {
  validateRecords(expected)
  validateRecords(next)
  const paths = dataPaths(dataDir)
  const view = await inspect(paths)
  if (!isDeepStrictEqual(view.records, expected)) throw new Error(MOVED)
  const writes = changes(paths, view, next)
  for (const change of writes) await check(paths, change)
  for (const change of writes) {
    const dir = path.dirname(change.file)
    if (dir !== paths.root && !await folder(dir, false)) await fs.mkdir(dir, { mode: 0o700 })
    await check(paths, change)
    const text = await detach(paths, change)
    if (text === null) await fs.unlink(change.file)
    else await writeFileAtomic(change.file, text)
  }
}

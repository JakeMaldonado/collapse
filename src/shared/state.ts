import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { TIERS } from './types'

const SAFE_ZIM_NAME = /^[\w][\w.-]*\.zim$/
/** True for a bare ZIM file name with no folder parts. */
export const isSafeZimName = (name: string): boolean => SAFE_ZIM_NAME.test(name) && !name.includes('..')

const installedPackSchema = z.object({
  file: z.string().refine(isSafeZimName, 'must be a plain .zim file name'),
  bytes: z.number(),
  sha256: z.string(),
  url: z.string(),
  status: z.enum(['verified', 'failed-checksum']),
  installedAt: z.string(),
})

const userFileSchema = z.object({
  id: z.string(),
  file: z.string(),
  kind: z.enum(['zim', 'pdf', 'epub', 'md', 'pmtiles']),
  topic: z.string(),
  source: z.string(),
  addedAt: z.string(),
  indexed: z.boolean(),
})

const stateSchema = z.object({
  version: z.literal(1),
  tier: z.enum(TIERS).nullable(),
  packs: z.record(z.string(), installedPackSchema),
  userFiles: z.array(userFileSchema),
})

export type InstalledPack = z.infer<typeof installedPackSchema>
export type UserFile = z.infer<typeof userFileSchema>
export type State = z.infer<typeof stateSchema>

export const emptyState = (): State => ({ version: 1, tier: null, packs: {}, userFiles: [] })

export async function readState(file: string): Promise<State> {
  let text: string
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState()
    throw error
  }
  const result = stateSchema.safeParse(JSON.parse(text))
  if (!result.success) throw new Error(`${file} is not a valid state file: ${z.prettifyError(result.error)}`)
  return result.data
}

/** Writes through a temp file so a crash never leaves a half-written state. */
export async function writeState(file: string, state: State): Promise<void> {
  stateSchema.parse(state)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await fs.writeFile(temp, `${JSON.stringify(state, null, 2)}\n`)
  await fs.rename(temp, file)
}

export const withPack = (state: State, id: string, pack: InstalledPack): State => ({
  ...state,
  packs: { ...state.packs, [id]: pack },
})

export const withoutPack = (state: State, id: string): State => ({
  ...state,
  packs: Object.fromEntries(Object.entries(state.packs).filter(([key]) => key !== id)),
})

export const withUserFile = (state: State, file: UserFile): State => ({
  ...state,
  userFiles: [...state.userFiles.filter((existing) => existing.id !== file.id), file],
})

// The document indexer and setup share one file. Serialize their read/modify/write
// cycles in this process. Other processes must still coordinate installation.
const writers = new Map<string, Promise<void>>()

export async function updateState(file: string, change: (state: State) => State): Promise<State> {
  const key = path.resolve(file)
  const previous = writers.get(key)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  writers.set(key, gate)
  try {
    await previous
    const next = change(await readState(key))
    await writeState(key, next)
    return next
  } finally {
    release()
    if (writers.get(key) === gate) writers.delete(key)
  }
}

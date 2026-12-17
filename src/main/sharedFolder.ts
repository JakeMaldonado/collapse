import fs from 'node:fs/promises'
import path from 'node:path'
import type { Plan } from '../shared/plan'
import { planFromFile, PLAN_FILE_EXTENSION } from '../shared/planFile'

const MAX_SHARED_FILE_BYTES = 5 * 1024 * 1024
const SUFFIX = `.${PLAN_FILE_EXTENSION}`
/** What Syncthing appends to a file it could not merge: "plan-a.sync-conflict-<date>-<time>-<device>.collapse-plan". */
const CONFLICT_MARK = /\.sync-conflict-[A-Za-z0-9.-]+$/

export interface SharedFile {
  readonly id: string
  readonly file: string
  readonly conflict: boolean
}

function describe(folder: string, name: string): SharedFile {
  const base = name.slice(0, -SUFFIX.length)
  const conflict = CONFLICT_MARK.test(base)
  return { id: base.replace(CONFLICT_MARK, ''), file: path.join(folder, name), conflict }
}

/** Plan files directly inside the folder. Symlinks and folders are not followed, so nothing outside it is read. */
export async function listSharedFiles(folder: string): Promise<SharedFile[]> {
  const entries = await fs.readdir(folder, { withFileTypes: true })
  return entries.filter((entry) => entry.isFile() && entry.name.endsWith(SUFFIX)).map((entry) => describe(folder, entry.name))
}

/** Reads and checks one plan file. Throws when it is too large or is not a plan. */
export async function readSharedPlan(file: string): Promise<Plan> {
  const stat = await fs.lstat(file)
  if (!stat.isFile()) throw new Error('The shared plan must be a regular file.')
  if (stat.size > MAX_SHARED_FILE_BYTES) throw new Error('the file is too large to be a plan')
  return planFromFile(await fs.readFile(file, 'utf8'))
}

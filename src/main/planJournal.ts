import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { Plan } from '../shared/plan'
import { planToFile } from '../shared/planFile'
import { PLAN_ID } from '../shared/planSchema'
import { writeFileAtomic } from './atomicWrite'
import { listSharedFiles, readSharedPlan } from './sharedFolder'

export const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'
export const folderKey = (folder: string): string => createHash('sha256').update(path.resolve(folder)).digest('hex')

/** Independent of the human-readable device name, which can change or collide. */
export async function nextRevision(directory: string, plan: Plan): Promise<Plan['revision']> {
  const file = path.join(directory, '.revision-author')
  const author = await fs.readFile(file, 'utf8').catch(async error => {
    if (!isMissing(error)) throw error
    const uuid = randomUUID()
    await fs.writeFile(file, uuid, { flag: 'wx' })
    return uuid
  })
  const key = z.uuid().parse(author)
  return { ...plan.revision, [key]: (plan.revision?.[key] ?? 0) + 1 }
}

type Generation = Pick<Plan, 'id' | 'shareId'>
const generation = ({ id, shareId }: Generation): string => {
  if (!PLAN_ID.test(id)) throw new Error('Invalid plan name.')
  return id + '.' + (shareId === undefined ? 'legacy' : z.uuid().parse(shareId))
}
const exists = async (file: string): Promise<boolean> => {
  try {
    await fs.lstat(file)
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

/** An immutable stop marker per sharing generation travels alongside the plan.
 * A separate local queue survives deletion of the plan itself and folder outages.
 */
export function stopJournal(directory: string, folder: string) {
  const suffix = '.' + folderKey(folder) + '.pending-stop'
  const queued = (plan: Generation) => path.join(directory, generation(plan) + suffix)
  const receipt = (plan: Generation) => path.join(directory, generation(plan) + '.stopped')
  const marker = (plan: Generation) => path.join(folder, generation(plan) + '.collapse-stop')
  const stopped = async (plan: Generation) => await exists(receipt(plan)) || await exists(queued(plan)) || await exists(marker(plan))

  async function remember(plan: Generation): Promise<void> {
    if (!await exists(receipt(plan))) await writeFileAtomic(receipt(plan), 'stop\n')
  }

  async function enqueue(plan: Generation): Promise<void> {
    await writeFileAtomic(queued(plan), 'stop\n')
  }

  async function deliver(plan: Generation, finalize: () => Promise<void>): Promise<void> {
    if (!await exists(marker(plan))) await writeFileAtomic(marker(plan), 'stop\n')
    const files = await listSharedFiles(folder)
    for (const copy of files.filter(entry => entry.id === plan.id)) {
      const remote = await readSharedPlan(copy.file)
      if (generation(remote) !== generation(plan)) continue
      // Never discard an unresolved conflict. Keep it locally before removing shared data.
      if (copy.conflict) await archive(directory, remote)
      await fs.rm(copy.file, { force: true })
    }
    await remember(plan)
    // The queue also drives local recovery if a crash interrupts the final save.
    await finalize()
    await fs.rm(queued(plan), { force: true })
  }

  async function pending(): Promise<Generation[]> {
    const names = await fs.readdir(directory).catch(error => {
      if (isMissing(error)) return []
      throw error
    })
    return names.filter(name => name.endsWith(suffix)).map(name => {
      const [id, token] = name.slice(0, -suffix.length).split('.')
      if (!id || !PLAN_ID.test(id)) throw new Error('Invalid pending stop file.')
      return { id, shareId: token === 'legacy' ? undefined : z.uuid().parse(token) }
    })
  }

  return { stopped, enqueue, deliver, pending, remember }
}

/** A content hash deduplicates retries. These files never enter the folder watcher. */
export async function archive(directory: string, plan: Plan): Promise<void> {
  const text = planToFile(plan)
  const hash = createHash('sha256').update(text).digest('hex')
  const dir = path.join(directory, 'conflicts')
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, hash + '.collapse-plan')
  if (!await exists(file)) await writeFileAtomic(file, text)
}

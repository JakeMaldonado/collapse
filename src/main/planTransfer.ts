import { dialog } from 'electron'
import fsPromises from 'node:fs/promises'
import type { Plan } from '../shared/plan'
import { planFromFile, planToFile, PLAN_FILE_EXTENSION } from '../shared/planFile'
import { writeFileAtomic } from './atomicWrite'

const MAX_PLAN_FILE_BYTES = 5 * 1024 * 1024
const PLAN_FILTER = { name: 'Collapse plan', extensions: [PLAN_FILE_EXTENSION] }

export const fileNameFor = (title: string, extension: string): string => `${title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'plan'}.${extension}`

/** Asks where to save the plan, then writes it there. Resolves with the path, or null if cancelled. */
export async function exportPlanFile(plan: Plan): Promise<string | null> {
  const chosen = await dialog.showSaveDialog({ title: 'Export the plan', defaultPath: fileNameFor(plan.title, PLAN_FILE_EXTENSION), filters: [PLAN_FILTER] })
  if (chosen.canceled || !chosen.filePath) return null
  await writeFileAtomic(chosen.filePath, planToFile(plan))
  return chosen.filePath
}

/** Asks for a plan file and checks it. Resolves with the plan, or null if cancelled. */
export async function readPlanFile(): Promise<Plan | null> {
  const chosen = await dialog.showOpenDialog({ title: 'Import a plan', properties: ['openFile'], filters: [PLAN_FILTER] })
  const file = chosen.filePaths[0]
  if (chosen.canceled || !file) return null
  if ((await fsPromises.stat(file)).size > MAX_PLAN_FILE_BYTES) throw new Error('That file is too large to be a plan.')
  return planFromFile(await fsPromises.readFile(file, 'utf8'))
}

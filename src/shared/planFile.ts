import type { Plan } from './plan'
import { storedPlan } from './planSchema'

export const PLAN_FILE_EXTENSION = 'collapse-plan'
const PLAN_FILE_FORMAT = 'collapse-plan'
const PLAN_FILE_VERSION = 1
const NOT_A_PLAN = 'That file is not a Collapse plan.'

/** The plan as one `.collapse-plan` file: a small envelope around the plan, readable as JSON. */
export function planToFile(plan: Plan): string {
  const { syncFolder, syncPending, syncIssue, syncedAt, ...portable } = plan
  return `${JSON.stringify({ format: PLAN_FILE_FORMAT, version: PLAN_FILE_VERSION, plan: portable }, null, 2)}\n`
}

function parseEnvelope(text: string): Record<string, unknown> {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(NOT_A_PLAN)
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error(NOT_A_PLAN)
  return data as Record<string, unknown>
}

/** Reads a plan file, refusing anything that is not a plan this version of the app can read. */
export function planFromFile(text: string): Plan {
  const envelope = parseEnvelope(text)
  if (envelope.format !== PLAN_FILE_FORMAT) throw new Error(NOT_A_PLAN)
  if (envelope.version !== PLAN_FILE_VERSION) throw new Error(`That plan file uses version ${String(envelope.version)}, which this version of Collapse cannot read.`)
  const result = storedPlan.safeParse(envelope.plan)
  if (!result.success) {
    const where = result.error.issues[0]?.path.join('.') || 'plan'
    throw new Error(`That file does not hold a valid plan (${where}).`)
  }
  return withoutThumbnails(result.data)
}

/** Thumbnails point at the sender's own library server, which this computer cannot reach, so plans are compared and merged without them. */
export function withoutThumbnails(plan: Plan): Plan {
  return { ...plan, sources: plan.sources.map(({ thumbnail: _dropped, ...source }) => source) }
}

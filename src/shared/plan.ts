import type { MapPath, MapPoint, SupplyLine } from './blocks/types'
import type { SourceRef } from './types'

export interface PlanTask {
  readonly id: string
  readonly title: string
  readonly why: string
  /** Estimated time in minutes, or null when none was given. */
  readonly minutes: number | null
  readonly supplies: readonly string[]
  readonly hazards: readonly string[]
  readonly cite: readonly number[]
  /** Names of the recorded people who do this task; empty when nobody is named. */
  readonly who: readonly string[]
  readonly done: boolean
  /** When the tick was last changed, and on which device. Older plans have neither. */
  readonly doneAt?: string | null
  readonly doneBy?: string
  readonly tickVersion?: number
}

export interface PlanPhase {
  readonly id?: string
  readonly title: string
  readonly tasks: readonly PlanTask[]
}

export interface PlanNeed {
  readonly name: string
  readonly quantity: number | null
  readonly unit: string
  readonly priority: 'critical' | 'important' | 'useful'
  readonly why: string
  readonly substitutes: readonly string[]
}

export interface PlanSituation {
  readonly place: string
  readonly lat: number | null
  readonly lon: number | null
  /** The date the plan is for, as YYYY-MM-DD, or empty. */
  readonly date: string
  readonly durationDays: number | null
  readonly people: number | null
  readonly constraints: readonly string[]
}

export interface Plan {
  readonly id: string
  readonly title: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly situation: PlanSituation
  readonly objectives: readonly string[]
  readonly phases: readonly PlanPhase[]
  readonly supplies: readonly PlanNeed[]
  readonly risks: readonly { readonly risk: string; readonly mitigation: string }[]
  readonly map: { readonly markers: readonly MapPoint[]; readonly lines: readonly MapPath[]; readonly areas: readonly MapPath[] }
  /** The sources the plan's tasks cite, kept with the plan so they open long after the conversation. */
  readonly sources: readonly SourceRef[]
  /** Kept in the shared plans folder while true. */
  readonly shared?: boolean
  /** The device that last wrote this plan to the shared folder. */
  readonly changedBy?: string
  /** True when its file left the shared folder: this computer kept its copy, which is no longer shared. */
  readonly unshared?: boolean
  /** Local only, never written to a plan file: when this copy was last in step with the shared folder. */
  readonly syncedAt?: string
  /** Each explicit share has a fresh generation. A stop applies only to that generation. */
  readonly shareId?: string
  /** Structural revision counters. Ticks have independent logical clocks. */
  readonly revision?: Readonly<Record<string, number>>
  /** Local only. Saved atomically with the plan before a folder write is attempted. */
  readonly syncPending?: boolean
  readonly syncFolder?: string
  readonly syncIssue?: string
}

/** The outcome of importing a plan file: the imported copy was added, or the more recent existing copy was kept. */
export interface PlanImport {
  readonly kept: 'imported' | 'existing'
  readonly plan: Plan
}

/** A plan as the Plans screen shows it: with its supplies checked against the inventory as it is now. */
export interface PlanView {
  readonly supplyIssue?: string
  readonly plan: Plan
  readonly supplies: readonly SupplyLine[]
}

export interface PlanSummary {
  readonly id: string
  readonly title: string
  readonly place: string
  readonly updatedAt: string
  readonly tasks: number
  readonly done: number
  readonly lat: number | null
  readonly lon: number | null
}

export const allTasks = (plan: Pick<Plan, 'phases'>): PlanTask[] => plan.phases.flatMap((phase) => phase.tasks)

export const summarise = (plan: Plan): PlanSummary => {
  const tasks = allTasks(plan)
  return { id: plan.id, title: plan.title, place: plan.situation.place, updatedAt: plan.updatedAt, tasks: tasks.length, done: tasks.filter((task) => task.done).length, lat: plan.situation.lat, lon: plan.situation.lon }
}

export const formatMinutes = (minutes: number | null): string =>
  minutes === null ? '' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`

const key = (title: string): string => title.trim().toLowerCase().replace(/\s+/g, ' ')

export interface PlanDiff {
  readonly added: readonly string[]
  readonly removed: readonly string[]
  readonly changed: readonly string[]
}

const listDiff = (label: string, before: readonly string[], after: readonly string[], diff: { added: string[]; removed: string[] }): void => {
  const old = new Set(before.map(key))
  const next = new Set(after.map(key))
  for (const entry of after) if (!old.has(key(entry))) diff.added.push(`${label}: ${entry}`)
  for (const entry of before) if (!next.has(key(entry))) diff.removed.push(`${label}: ${entry}`)
}

/** What would be added, removed and changed if `after` replaced `before`. Tasks are matched by title. */
export function diffPlans(before: Plan, after: Plan): PlanDiff {
  const diff = { added: [] as string[], removed: [] as string[], changed: [] as string[] }
  if (key(before.title) !== key(after.title)) diff.changed.push(`Title: “${before.title}” becomes “${after.title}”`)
  const situation = (plan: Plan): string => JSON.stringify({ ...plan.situation, constraints: undefined })
  if (situation(before) !== situation(after)) diff.changed.push('Situation (place, date, duration or people)')
  listDiff('Constraint', before.situation.constraints, after.situation.constraints, diff)
  listDiff('Objective', before.objectives, after.objectives, diff)

  const phaseOf = (plan: Plan): Map<string, { task: PlanTask; phase: string }> => new Map(plan.phases.flatMap((phase) => phase.tasks.map((task) => [key(task.title), { task, phase: phase.title }] as const)))
  const oldTasks = phaseOf(before)
  const newTasks = phaseOf(after)
  for (const [title, { task, phase }] of newTasks) {
    const old = oldTasks.get(title)
    if (!old) {
      diff.added.push(`Task: ${task.title} (${phase})`)
      continue
    }
    const changes = [
      old.phase !== phase ? `moved to “${phase}”` : null,
      old.task.minutes !== task.minutes ? `time ${formatMinutes(old.task.minutes) || 'none'} → ${formatMinutes(task.minutes) || 'none'}` : null,
      old.task.why !== task.why ? 'reason reworded' : null,
      JSON.stringify(old.task.supplies) !== JSON.stringify(task.supplies) ? 'supplies changed' : null,
      JSON.stringify(old.task.hazards) !== JSON.stringify(task.hazards) ? 'hazards changed' : null,
      JSON.stringify(old.task.who ?? []) !== JSON.stringify(task.who ?? []) ? `now done by ${task.who?.length ? task.who.join(' and ') : 'nobody in particular'}` : null,
    ].filter(Boolean)
    if (changes.length > 0) diff.changed.push(`Task: ${task.title} (${changes.join(', ')})`)
  }
  for (const [title, { task }] of oldTasks) if (!newTasks.has(title)) diff.removed.push(`Task: ${task.title}${task.done ? ' (already done)' : ''}`)

  listDiff('Supply', before.supplies.map((need) => need.name), after.supplies.map((need) => need.name), diff)
  for (const need of after.supplies) {
    const old = before.supplies.find((candidate) => key(candidate.name) === key(need.name))
    if (old && (old.quantity !== need.quantity || old.unit !== need.unit)) diff.changed.push(`Supply: ${need.name} (${old.quantity ?? '?'} ${old.unit} → ${need.quantity ?? '?'} ${need.unit})`.replace(/ +/g, ' '))
  }
  listDiff('Risk', before.risks.map((entry) => entry.risk), after.risks.map((entry) => entry.risk), diff)
  if (JSON.stringify(before.map) !== JSON.stringify(after.map)) diff.changed.push('Map markers, routes or areas')
  return diff
}

/** Revisions can reorder tasks. Match only unambiguous names, never positions. */
function uniqueByTitle<T extends { readonly title: string }>(items: readonly T[], title: string): T | undefined {
  const matches = items.filter(item => key(item.title) === key(title))
  return matches.length === 1 ? matches[0] : undefined
}

export function keepProgress(before: Plan, after: Plan): Plan {
  const oldTasks = allTasks(before)
  const newTasks = allTasks(after)
  const phases = after.phases.map(phase => {
    const previous = uniqueByTitle(after.phases, phase.title) && uniqueByTitle(before.phases, phase.title)
    const tasks = phase.tasks.map(task => {
      const old = uniqueByTitle(newTasks, task.title) && uniqueByTitle(oldTasks, task.title)
      if (!old) return { ...task, id: crypto.randomUUID(), done: false }
      const { id, done, doneAt, doneBy, tickVersion } = old
      return { ...task, id, done, doneAt, doneBy, tickVersion }
    })
    return { ...phase, id: previous?.id ?? crypto.randomUUID(), tasks }
  })
  return { ...before, ...after, phases, createdAt: before.createdAt }
}

import type { Plan, PlanPhase, PlanTask } from './plan'

type TickKey = readonly [string, number, string]

const DAY_MS = 24 * 60 * 60 * 1000

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** A time more than a day past `now` is a wrong clock, so it counts as `now`: it must not beat every honest edit. */
const clampTime = (iso: string, nowMs: number): string => (Date.parse(iso) > nowMs + DAY_MS ? new Date(nowMs).toISOString() : iso)

const tickKey = (task: PlanTask, nowMs: number): TickKey => [task.doneAt ? clampTime(task.doneAt, nowMs) : '', task.done ? 1 : 0, task.doneBy ?? '']

/** Positive when `a` is the later tick. A time beats none; equal times fall back to the state and the device, so the result never depends on order. */
function compareTicks(a: PlanTask, b: PlanTask, nowMs: number): number {
  const counter = (a.tickVersion ?? 0) - (b.tickVersion ?? 0)
  if (counter) return counter
  const [timeA, doneA, byA] = tickKey(a, nowMs)
  const [timeB, doneB, byB] = tickKey(b, nowMs)
  return compareText(timeA, timeB) || doneA - doneB || compareText(byA, byB)
}

/** The task's own text and fields, with the tick copied from `tick`. */
function withTickOf(task: PlanTask, tick: PlanTask): PlanTask {
  const { doneAt: _doneAt, doneBy: _doneBy, done: _done, ...rest } = task
  return {
    ...rest,
    done: tick.done,
    tickVersion: tick.tickVersion,
    ...(tick.doneAt !== undefined ? { doneAt: tick.doneAt } : {}),
    ...(tick.doneBy !== undefined ? { doneBy: tick.doneBy } : {}),
  }
}

/** Tasks of the primary copy, each with the later tick of the two; tasks only in the other copy are kept. */
function mergeTasks(primary: readonly PlanTask[], other: readonly PlanTask[], nowMs: number): PlanTask[] {
  const theirs = new Map(other.map((task) => [task.id, task] as const))
  const ours = new Set(primary.map((task) => task.id))
  const kept = primary.map((task) => {
    const twin = theirs.get(task.id)
    return twin && twin.title === task.title && compareTicks(twin, task, nowMs) > 0 ? withTickOf(task, twin) : task
  })
  return [...kept, ...other.filter((task) => !ours.has(task.id))]
}

/** Never match two different identities by label. Older files can instead match
 * on shared task identities, then a title unique on both sides. */
function phaseCandidate(phase: PlanPhase, others: readonly PlanPhase[]): PlanPhase | undefined {
  const exact = phase.id && others.find(other => other.id === phase.id)
  if (exact) return exact
  const compatible = others.filter(other => !phase.id || !other.id)
  const ids = new Set(phase.tasks.map(task => task.id))
  const overlap = compatible.filter(other => other.tasks.some(task => ids.has(task.id)))
  if (overlap.length) return overlap.length === 1 ? overlap[0] : undefined
  const titled = compatible.filter(other => phase.title === other.title)
  return titled.length === 1 ? titled[0] : undefined
}

function mergePhases(primary: readonly PlanPhase[], other: readonly PlanPhase[], nowMs: number): PlanPhase[] {
  const matches = primary.map(phase => {
    const twin = phaseCandidate(phase, other)
    return twin && phaseCandidate(twin, primary) === phase ? twin : undefined
  })
  const kept = primary.map((phase, index) => {
    const twin = matches[index]
    if (!twin) return phase
    const identity = !phase.id && twin.id ? { id: twin.id } : {}
    return { ...phase, ...identity, tasks: mergeTasks(phase.tasks, twin.tasks, nowMs) }
  })
  return [...kept, ...other.filter(phase => !matches.includes(phase))]
}

/** Structural edits are complete snapshots. An observed successor supersedes the
 * exact task list, including removals. Concurrent edits need manual resolution. */
export function revisionOrder(a: Plan, b: Plan): 'before' | 'after' | 'equal' | 'concurrent' {
  const keys = [...new Set([...Object.keys(a.revision ?? {}), ...Object.keys(b.revision ?? {})])]
  const diff = keys.map(key => (a.revision?.[key] ?? 0) - (b.revision?.[key] ?? 0))
  const before = diff.some(value => value < 0)
  const after = diff.some(value => value > 0)
  return before && after ? 'concurrent' : before ? 'before' : after ? 'after' : 'equal'
}

/** The more recently changed copy comes first; equal times are ordered by content so either argument order gives the same result. */
export function newestFirst(a: Plan, b: Plan, now: Date = new Date()): readonly [Plan, Plan] {
  const order = revisionOrder(a, b)
  if (order === 'after') return [a, b]
  if (order === 'before') return [b, a]
  const nowMs = now.getTime()
  const later = Date.parse(clampTime(a.updatedAt, nowMs)) - Date.parse(clampTime(b.updatedAt, nowMs))
  if (later !== 0) return later > 0 ? [a, b] : [b, a]
  return JSON.stringify(a) >= JSON.stringify(b) ? [a, b] : [b, a]
}

/**
 * Merges two copies of the same plan so that nothing is lost: each task's tick keeps its most
 * recent change, and everything else comes from the most recently changed copy.
 */
export function mergePlans(a: Plan, b: Plan, now: Date = new Date()): Plan {
  if (a.id !== b.id) throw new Error('Only copies of the same plan can be merged.')
  if (revisionOrder(a, b) !== 'equal') return newerWithTicks(a, b, now)
  const [newer, older] = newestFirst(a, b, now)
  return { ...newer, phases: mergePhases(newer.phases, older.phases, now.getTime()) }
}

/** The newer copy, with each task it already has given the other copy's tick where that is later. Adds nothing from the other copy. */
export function newerWithTicks(a: Plan, b: Plan, now: Date = new Date()): Plan {
  const [newer, older] = newestFirst(a, b, now)
  const theirs = new Map(older.phases.flatMap((phase) => phase.tasks).map((task) => [task.id, task] as const))
  const phases = newer.phases.map((phase) => ({
    ...phase,
    tasks: phase.tasks.map((task) => {
      const twin = theirs.get(task.id)
      return twin && twin.title === task.title && compareTicks(twin, task, now.getTime()) > 0 ? withTickOf(task, twin) : task
    }),
  }))
  return { ...newer, phases }
}

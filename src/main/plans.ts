import fs from 'node:fs/promises'
import path from 'node:path'
import type { SupplyLine } from '../shared/blocks/types'
import { coverage, type InventoryItem } from '../shared/inventory'
import { summarise, type Plan, type PlanImport, type PlanSummary, type PlanView } from '../shared/plan'
import { recordedNames } from '../shared/people'
import { PLAN_ID, type PlanInput } from '../shared/planSchema'
import type { SourceRef } from '../shared/types'
import { writeFileAtomic } from './atomicWrite'

const MISSING_PLAN = 'That plan does not exist.'

/** Turns the model's plan into a stored plan: ids for tasks, nothing done yet, sources resolved from citation numbers. */
export function planFromInput(input: PlanInput, id: string, now: Date, lookUp: (ref: number) => SourceRef | undefined, people: readonly string[] = []): Plan {
  let counter = 0
  const cited = new Map<number, SourceRef>()
  const phases = input.phases.map((phase) => ({
    title: phase.title,
    tasks: phase.tasks.map((task) => {
      const cite = (task.cite ?? []).filter((ref) => {
        const source = lookUp(ref)
        if (source) cited.set(ref, source)
        return Boolean(source)
      })
      return { id: `t${++counter}`, title: task.title, why: task.why ?? '', minutes: task.minutes ?? null, supplies: task.supplies ?? [], hazards: task.hazards ?? [], cite, who: recordedNames(task.who, people), done: false }
    }),
  }))
  const pathOf = (shape: { points: [number, number][]; label?: string | undefined }) => ({ points: shape.points, label: shape.label ?? '' })
  const stamp = now.toISOString()
  return {
    id,
    title: input.title,
    createdAt: stamp,
    updatedAt: stamp,
    situation: {
      place: input.situation.place,
      lat: input.situation.lat ?? null,
      lon: input.situation.lon ?? null,
      date: input.situation.date ?? '',
      durationDays: input.situation.duration_days ?? null,
      // With people recorded, a plan that does not say how many it is for is for all of them.
      people: input.situation.people ?? (people.length > 0 ? people.length : null),
      constraints: input.situation.constraints ?? [],
    },
    objectives: input.objectives,
    phases,
    supplies: (input.supplies ?? []).map((need) => ({ name: need.name, quantity: need.quantity ?? null, unit: need.unit ?? '', priority: need.priority ?? 'important', why: need.why ?? '', substitutes: need.substitutes ?? [] })),
    risks: (input.risks ?? []).map((entry) => ({ risk: entry.risk, mitigation: entry.mitigation ?? '' })),
    map: { markers: input.map?.markers ?? [], lines: (input.map?.lines ?? []).map(pathOf), areas: (input.map?.areas ?? []).map(pathOf) },
    sources: [...cited.values()].sort((a, b) => a.ref - b.ref),
  }
}

const STATUS_ORDER = { missing: 0, partial: 1, substitute: 2, have: 3 } as const
const PRIORITY_ORDER = { critical: 0, important: 1, useful: 2 } as const

/** The plan's supplies checked, by the app, against the inventory as it stands now. */
export function planSupplies(plan: Plan, inventory: readonly InventoryItem[], today: Date): SupplyLine[] {
  return plan.supplies
    .map((need): SupplyLine => ({ ...need, ...coverage(need, inventory, today) }))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
}

export interface PlanStore {
  readonly directory: string
  list(): Promise<PlanSummary[]>
  get(id: unknown): Promise<Plan>
  view(id: unknown, inventory: readonly InventoryItem[]): Promise<PlanView>
  save(plan: Plan): Promise<Plan>
  setTaskDone(id: unknown, taskId: unknown, done: unknown, device?: string): Promise<Plan>
  /** The saved plan, or null when there is none with that id. */
  find(id: string): Promise<Plan | null>
  /** Adds a plan from a file. An existing plan with the same id is kept when it was changed at least as recently. */
  importPlan(plan: Plan): Promise<PlanImport>
  remove(id: unknown): Promise<void>
  newId(): string
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Saved plans, one readable JSON file each. */
export function createPlanStore(dir: string, now: () => Date = () => new Date()): PlanStore {
  const fileFor = (id: unknown): string => {
    if (typeof id !== 'string' || !PLAN_ID.test(id)) throw new Error(MISSING_PLAN)
    return path.join(dir, `${id}.json`)
  }
  const get = async (id: unknown): Promise<Plan> => {
    try {
      const plan = JSON.parse(await fs.readFile(fileFor(id), 'utf8')) as Plan
      // Plans saved before tasks could name people have no such list.
      return { ...plan, phases: plan.phases.map((phase) => ({ ...phase, tasks: phase.tasks.map((task) => ({ ...task, who: task.who ?? [] })) })) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(MISSING_PLAN)
      throw error
    }
  }
  const existingCopy = async (id: string): Promise<Plan | null> => {
    try {
      return await get(id)
    } catch (error) {
      if ((error as Error).message === MISSING_PLAN) return null
      throw error
    }
  }
  const save = async (plan: Plan): Promise<Plan> => {
    const file = fileFor(plan.id)
    await fs.mkdir(dir, { recursive: true })
    await writeFileAtomic(file, `${JSON.stringify(plan, null, 2)}\n`)
    return plan
  }
  let counter = 0
  return {
    directory: dir,
    get,
    save,
    async importPlan(plan) {
      const current = await existingCopy(plan.id)
      const incoming = Date.parse(plan.updatedAt)
      // A copy dated more than a day ahead of this computer's clock cannot win: it would beat every honest copy.
      const fromTheFuture = !(incoming <= now().getTime() + DAY_MS)
      if (current && (fromTheFuture || !(Date.parse(current.updatedAt) < incoming))) return { kept: 'existing', plan: current }
      // The copy being replaced is kept beside it, so an import never destroys anyone's ticks.
      if (current) await fs.writeFile(`${fileFor(plan.id)}.bak`, `${JSON.stringify(current, null, 2)}\n`)
      return { kept: 'imported', plan: await save(plan) }
    },
    newId: () => `plan-${now().getTime().toString(36)}-${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    async list() {
      const names = await fs.readdir(dir).catch(() => [] as string[])
      const plans = await Promise.all(names.filter((name) => name.endsWith('.json')).map((name) => get(name.slice(0, -5)).catch(() => null)))
      return plans.filter((plan): plan is Plan => plan !== null).map(summarise).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    async view(id, inventory) {
      const plan = await get(id)
      return { plan, supplies: planSupplies(plan, inventory, now()) }
    },
    async setTaskDone(id, taskId, done, device) {
      const plan = await get(id)
      if (typeof taskId !== 'string' || typeof done !== 'boolean') throw new Error('That task could not be updated.')
      if (!plan.phases.some((phase) => phase.tasks.some((task) => task.id === taskId))) throw new Error('That task is no longer in the plan.')
      const stamp = now().toISOString()
      const phases = plan.phases.map(phase => ({
        ...phase,
        tasks: phase.tasks.map(task => task.id !== taskId ? task : {
          ...task, done, doneAt: stamp, doneBy: device, tickVersion: (task.tickVersion ?? 0) + 1,
        }),
      }))
      return save({ ...plan, updatedAt: stamp, phases, syncPending: plan.shared || plan.syncPending })
    },
    find: existingCopy,
    async remove(id) {
      await fs.rm(fileFor(id), { force: true })
    },
  }
}

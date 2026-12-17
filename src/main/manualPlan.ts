import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Person } from '../shared/people'
import type { Plan, PlanNeed, PlanTask } from '../shared/plan'
import { PLAN_ID, storedPlan } from '../shared/planSchema'
import { NO_CONTROL } from '../shared/deviceName'
import { MEMBER, MEETING, CONTACT, distinctName, remainingConstraints, hasContext,
  type ManualPlanInput, type ChecklistRow, type Requirement } from '../shared/manualPlan'
import type { PlanStore } from './plans'

const line = (size: number) => z.string().trim().max(size).regex(NO_CONTROL)
const personName = line(80).min(1)
const manual = z.strictObject({
  id: z.string().regex(PLAN_ID).optional(),
  base: z.string().max(5 * 1024 * 1024).optional(),
  title: line(160).min(1),
  meeting: line(300 - MEETING.length),
  contact: line(300 - CONTACT.length),
  participants: z.array(z.strictObject({ id: line(120).min(1), name: personName })).max(20),
  tasks: z.array(z.strictObject({
    id: line(40).min(1).optional(), title: line(200).min(1),
    phase: z.number().int().min(0).max(11), who: z.array(personName).max(10),
  })).min(1).max(480),
  supplies: z.array(z.strictObject({
    original: z.number().int().min(0).max(79).optional(),
    name: line(120).min(1), quantity: z.number().positive().max(1_000_000).nullable(),
    unit: line(30), priority: z.enum(['critical','important','useful']),
  })).max(80),
})

function arrangements(input: ManualPlanInput, people: readonly Person[], old?: Plan) {
  const names = input.participants.map(person => person.name)
  const valid = input.participants.every(({ name, id }) =>
    distinctName(name, people) && people.some(person => person.id === id && person.name === name))
  if (!valid || new Set(names).size !== names.length) {
    throw new Error('Review People. A name is duplicated or the roster changed while this plan was open.')
  }
  for (const task of input.tasks) {
    if (task.who.some(name => !names.includes(name)) || new Set(task.who).size !== task.who.length) {
      throw new Error('Review assignments. Each person needs to be selected in the group.')
    }
  }
  const constraints = [
    ...remainingConstraints(old),
    ...(input.meeting ? [MEETING + input.meeting] : []),
    ...(input.contact ? [CONTACT + input.contact] : []),
    ...names.map(name => MEMBER + name),
  ]
  if (constraints.length > 20) throw new Error('This plan can hold 20 participants and arrangements combined.')
  return constraints
}

function reviseTask(task: ChecklistRow, old?: Plan): PlanTask {
  const { title, who } = task
  if (!task.id) return { id: randomUUID(), title, who, why: '', minutes: null, hazards: [], supplies: [], cite: [], done: false }
  const original = old?.phases[task.phase]?.tasks.find(t => t.id === task.id)
  if (!original) throw new Error('A task changed. Reopen this plan before editing.')
  if (original.title !== title && hasContext(original)) {
    throw new Error('Keep the original task with its details and add a new task instead.')
  }
  return { ...original, title, who }
}

function phasesOf(input: ManualPlanInput, old?: Plan) {
  const phases = old?.phases ?? [{ title: 'Checklist' }]
  if (input.tasks.some(task => !phases[task.phase])) throw new Error('Review the task groups in this plan.')
  return phases.map((phase, index) => {
    const tasks = input.tasks.filter(task => task.phase === index).map(task => reviseTask(task, old))
    if (!tasks.length || tasks.length > 40) throw new Error('Each phase needs between one and 40 tasks.')
    return { ...phase, tasks }
  })
}

function reviseNeed(row: Requirement, old?: Plan): PlanNeed {
  const { original, ...need } = row
  if (original === undefined) return { ...need, why: '', substitutes: [] }
  const previous = old?.supplies[original]
  if (!previous) throw new Error('A supply changed. Review this plan again.')
  if (need.name !== previous.name && (previous.why || previous.substitutes.length)) {
    throw new Error('Add a separate supply instead of renaming an item with substitutions or notes.')
  }
  return { ...previous, ...need }
}

function proposal(input: ManualPlanInput, people: readonly Person[], id: string, old?: Plan): Plan {
  const stamp = new Date().toISOString()
  const constraints = arrangements(input, people, old)
  const headcount = input.participants.length || (old?.situation.people && !old.situation.constraints.some(c => c.startsWith(MEMBER)) ? old.situation.people : null)
  const situation = old?.situation ?? { place: '', lat: null, lon: null, date: '', durationDays: null }
  const existing = input.supplies.flatMap(row => row.original === undefined ? [] : [row.original])
  if (new Set(existing).size !== existing.length) throw new Error('A supply was included twice. Refresh the plan.')
  return {
    createdAt: stamp, objectives: ['Complete the checklist together.'], risks: [], sources: [],
    map: { markers: [], lines: [], areas: [] }, ...old,
    id, title: input.title, updatedAt: stamp, situation: { ...situation, constraints, people: headcount },
    phases: phasesOf(input, old), supplies: input.supplies.map(need => reviseNeed(need, old)),
  }
}

/** The caller holds the same lock as incoming sync edits throughout read, check, save and delivery. */
export async function createManualPlan(raw: unknown, store: PlanStore, people: readonly Person[],
  savePlanUnlocked: (plan: Plan) => Promise<void>): Promise<Plan> {
  const result = manual.safeParse(raw)
  if (!result.success) throw new Error('Review the plan. Enter a name, a task and valid supply amounts.')
  const input = result.data
  const id = input.id ?? store.newId()
  const current = await store.find(id)
  if (input.id ? !current || JSON.stringify(current) !== input.base : current || input.base !== undefined) {
    throw new Error('This plan changed or was removed. Reopen it to review the latest copy.')
  }
  if (current?.syncIssue) throw new Error('Resolve the sharing issue before revising this plan.')
  if (current && [MEETING, CONTACT].some(prefix => current.situation.constraints.filter(c => c.startsWith(prefix)).length > 1)) {
    throw new Error('This plan has multiple meeting or contact arrangements. Start a separate checklist to keep the original intact.')
  }
  const next = proposal(input, people, id, current ?? undefined)
  if (!storedPlan.safeParse(next).success) throw new Error('This checklist has invalid or repeated entries. Check the plan and try again.')
  await savePlanUnlocked(next)
  return store.get(id)
}

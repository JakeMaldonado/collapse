import type { Person } from './people'
import type { Plan, PlanNeed, PlanTask } from './plan'

export type Participant = Pick<Person, 'id' | 'name'>
export interface ChecklistRow {
  readonly id?: string
  readonly title: string
  readonly phase: number
  readonly who: readonly string[]
}
export interface Requirement extends Pick<PlanNeed, 'name' | 'quantity' | 'unit' | 'priority'> {
  readonly original?: number
}
export interface ManualPlanInput {
  readonly id?: string
  /** Snapshot from the opened view, compared to the on-disk plan under the sharing lock. */
  readonly base?: string
  readonly title: string
  readonly meeting: string
  readonly contact: string
  readonly participants: readonly Participant[]
  readonly tasks: readonly ChecklistRow[]
  readonly supplies: readonly Requirement[]
}

export const MEMBER = 'Participating: '
export const MEETING = 'Meeting point: '
export const CONTACT = 'Contact plan: '
const labels = [MEMBER, MEETING, CONTACT]
export const arrangement = (plan: Plan, label: string) =>
  plan.situation.constraints.find(line => line.startsWith(label))?.slice(label.length) ?? ''
export const participantNames = (plan: Plan): string[] =>
  plan.situation.constraints.filter(line => line.startsWith(MEMBER)).map(line => line.slice(MEMBER.length))
export const remainingConstraints = (plan?: Plan) =>
  plan?.situation.constraints.filter(line => !labels.some(label => line.startsWith(label))) ?? []

export const nameKey = (name: string) => name.normalize('NFC').trim().toLowerCase()
export const distinctName = (name: string, people: readonly Participant[]) =>
  people.filter(person => nameKey(person.name) === nameKey(name)).length === 1

/** Renaming changes the meaning of existing ticks, instructions, citations and safety notes. */
export const hasContext = (task: PlanTask) => !!(task.done || task.hazards.length || task.why || task.cite.length || task.supplies.length || task.minutes)

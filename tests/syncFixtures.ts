import { planFromInput } from '../src/main/plans'
import type { Plan } from '../src/shared/plan'
import { planInput } from '../src/shared/planSchema'

const INPUT = planInput.parse({
  title: 'Cabin week',
  situation: { place: 'Longlac' },
  objectives: ['Stay warm'],
  phases: [{ title: 'Day one', tasks: [{ title: 'Split wood' }, { title: 'Melt snow' }] }],
})

/** A plan with tasks t1 and t2, made at 10:00. */
export const basePlan = (id = 'plan-a'): Plan => planFromInput(INPUT, id, new Date('2027-01-15T10:00:00Z'), () => undefined, [])

type TaskEdit = { done?: boolean; doneAt?: string | null; doneBy?: string }
/** A copy of the plan changed at `at`, with the given edits to its title and to tasks by id. */
export const edited = (plan: Plan, at: string, changes: { title?: string; tasks?: Record<string, TaskEdit> } = {}): Plan => ({
  ...plan,
  title: changes.title ?? plan.title,
  updatedAt: at,
  phases: plan.phases.map((phase) => ({ ...phase, tasks: phase.tasks.map((task) => ({ ...task, ...(changes.tasks?.[task.id] ?? {}) })) })),
})
export const taskOf = (plan: Plan, id: string) => plan.phases.flatMap((phase) => phase.tasks).find((task) => task.id === id)!

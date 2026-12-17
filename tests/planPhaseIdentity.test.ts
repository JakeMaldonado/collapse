import { expect, it } from 'vitest'
import type { Plan } from '../src/shared/plan'
import { mergePlans } from '../src/shared/planMerge'
import { storedPlan } from '../src/shared/planSchema'
import { basePlan, edited, taskOf } from './syncFixtures'

const now = new Date('2027-01-15T12:00:00Z')
const time = now.toISOString()
const repeated = (legacy = false): Plan => {
  const plan = basePlan()
  const phases = ['t1', 't2'].map(task => ({
    ...(legacy ? {} : { id: crypto.randomUUID() }), title: 'Daily work', tasks: [taskOf(plan, task)],
  }))
  return { ...plan, phases }
}

it('REQ-SYNC-3 two different phase IDs with the same title remain distinct even on replay', () => {
  const original = repeated()
  const merged = mergePlans(original, original, now)
  expect(storedPlan.safeParse(merged).success).toBe(true)
  expect(merged).toEqual(original)
})

it.each(['current', 'legacy', 'mixed'])('REQ-SYNC-3 independent ticks survive reordered, identically named %s phases', mode => {
  const original = repeated(mode === 'legacy')
  const a = edited(original, time, { tasks: { t1: { done: true, doneAt: time } } })
  const opposite = [...original.phases].reverse().map(phase => mode === 'mixed' ? { title: phase.title, tasks: phase.tasks } : phase)
  const b = edited({ ...original, phases: opposite }, time, { tasks: { t2: { done: true, doneAt: time } } })
  const merged = mergePlans(a, b, now)
  expect(storedPlan.safeParse(merged).success).toBe(true)
  expect(merged.phases).toHaveLength(2)
  expect(merged.phases.map(phase => phase.tasks.length)).toEqual([1, 1])
  expect(taskOf(merged, 't1').done).toBe(true)
  expect(taskOf(merged, 't2').done).toBe(true)
  expect(mergePlans(b, a, now)).toEqual(merged)
  if (mode !== 'legacy') expect(new Set(merged.phases.map(phase => phase.id))).toEqual(new Set(original.phases.map(phase => phase.id)))
})

it('REQ-SYNC-3 legacy phases with disjoint tasks fall back to one unambiguous title', () => {
  const plan = basePlan()
  const one = (id: string): Plan => ({ ...plan, phases: [{ title: 'Daily work', tasks: [taskOf(plan, id)] }] })
  const merged = mergePlans(one('t1'), one('t2'), now)
  expect(merged.phases).toHaveLength(1)
  expect(merged.phases[0]?.tasks).toHaveLength(2)
})

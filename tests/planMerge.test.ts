import { describe, expect, it } from 'vitest'
import { mergePlans } from '../src/shared/planMerge'
import { basePlan, edited, taskOf } from './syncFixtures'

// The fixtures are dated 2027-01-15; merging treats anything over a day ahead of now as now.
const NOW = new Date('2027-01-15T12:00:00Z')

const T9 = '2027-01-15T09:00:00.000Z'
const T11 = '2027-01-15T11:00:00.000Z'
const T12 = '2027-01-15T12:00:00.000Z'
const T13 = '2027-01-15T13:00:00.000Z'

describe('mergePlans', () => {
  it('REQ-SYNC-3 each task keeps its most recent tick, whichever copy is newer overall', () => {
    const a = edited(basePlan(), T13, { tasks: { t1: { done: true, doneAt: T11, doneBy: 'Alpha' } } })
    const b = edited(basePlan(), T12, { tasks: { t1: { done: false, doneAt: T12, doneBy: 'Beta' }, t2: { done: true, doneAt: T11, doneBy: 'Beta' } } })
    const merged = mergePlans(a, b, NOW)
    expect(taskOf(merged, 't1')).toMatchObject({ done: false, doneAt: T12, doneBy: 'Beta' })
    expect(taskOf(merged, 't2')).toMatchObject({ done: true, doneAt: T11, doneBy: 'Beta' })
    expect(merged.updatedAt).toBe(T13)
  })

  it('REQ-SYNC-3 a tick with a time beats one without, and other edits keep the most recently changed copy', () => {
    const a = edited(basePlan(), T11, { title: 'Old title', tasks: { t1: { done: true, doneAt: null } } })
    const b = edited(basePlan(), T12, { title: 'New title', tasks: { t1: { done: true, doneAt: T9, doneBy: 'Beta' } } })
    const merged = mergePlans(a, b, NOW)
    expect(merged.title).toBe('New title')
    expect(taskOf(merged, 't1').doneBy).toBe('Beta')
  })

  it('REQ-SYNC-3 a task only in the older copy is kept, so nothing is lost', () => {
    const older = basePlan()
    const newer = { ...edited(basePlan(), T12), phases: [{ ...basePlan().phases[0]!, tasks: [basePlan().phases[0]!.tasks[0]!] }] }
    const merged = mergePlans(older, newer, NOW)
    expect(merged.phases[0]!.tasks.map((task) => task.id)).toEqual(['t1', 't2'])
  })

  it('REQ-SYNC-3 merging is commutative and idempotent, and refuses plans with different ids', () => {
    const a = edited(basePlan(), T12, { tasks: { t1: { done: true, doneAt: T11, doneBy: 'Alpha' } } })
    const b = edited(basePlan(), T13, { title: 'Other', tasks: { t1: { done: true, doneAt: T12, doneBy: 'Beta' } } })
    expect(mergePlans(a, b, NOW)).toEqual(mergePlans(b, a, NOW))
    expect(mergePlans(mergePlans(a, b, NOW), b, NOW)).toEqual(mergePlans(a, b, NOW))
    expect(() => mergePlans(basePlan('plan-a'), basePlan('plan-b'))).toThrow()
  })
})

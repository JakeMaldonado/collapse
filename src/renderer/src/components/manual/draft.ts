import { allTasks, type Plan } from '../../../../shared/plan'
import { CONTACT, MEETING, arrangement, participantNames, type ManualPlanInput, type Participant, type ChecklistRow } from '../../../../shared/manualPlan'

export const templates = [
  { id: 'blank', title: 'Blank', name: '', icon: 'notes', tasks: [''] },
  { id: 'home', title: 'Stay home', name: 'Home outage', icon: 'plans', tasks: [
    'Confirm who is here and who needs support', 'Check supplies and available power', 'Agree on the next check-in',
  ] },
  { id: 'leave', title: 'Leave', name: 'Leaving home', icon: 'map', tasks: [
    'Confirm the destination and a backup meeting point', 'Check transport, routes and who needs help', 'Review the packing list together',
  ] },
  { id: 'regroup', title: 'Regroup', name: 'Meeting up', icon: 'people', tasks: [
    'Confirm the meeting point and alternate', 'Check who has arrived', 'Confirm how to reach anyone still away',
  ] },
] as const

export const checklistRow = (title: string, phase = 0): ChecklistRow => ({ title, phase, who: [] })

export function blank(plan: Plan | null): ManualPlanInput {
  if (!plan) return { title: '', meeting: '', contact: '', participants: [], tasks: [checklistRow('')], supplies: [] }
  return {
    id: plan.id, base: JSON.stringify(plan), title: plan.title,
    meeting: arrangement(plan, MEETING), contact: arrangement(plan, CONTACT), participants: [],
    tasks: plan.phases.flatMap(({ tasks }, phase) => tasks.map(({ title, id, who }) => ({ id, title, who, phase }))),
    supplies: plan.supplies.map(({ name, unit, priority, quantity }, original) => ({ name, unit, priority, quantity, original })),
  }
}

export function readRoster(plan: Plan, people: readonly Participant[]) {
  const names = [...new Set([...participantNames(plan), ...allTasks(plan).flatMap(task => task.who)])]
  const found = people.filter(p => names.includes(p.name))
  return { found, missing: names.filter(name => !found.some(p => p.name === name)) }
}

export const field = (event: Event) => (event.target as HTMLInputElement).value

export function replace<T>(rows: readonly T[], index: number, next: Partial<T>): T[] {
  return rows.map((row, i) => i === index ? { ...row, ...next } : row)
}

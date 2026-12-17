export const CAPACITIES = ['full', 'light', 'care'] as const
export type Capacity = (typeof CAPACITIES)[number]
export const CAPACITY_LABELS: Record<Capacity, string> = { full: 'Able for any work', light: 'Light duties only', care: 'Needs care' }

/** One member of the group. */
export interface Person {
  readonly id: string
  readonly name: string
  /** Age in years, or null when not recorded. */
  readonly age: number | null
  /** What they are to the group, e.g. "partner", "neighbour", "nurse". */
  readonly role: string
  readonly skills: readonly string[]
  /** Illnesses, injuries, allergies, pregnancy: anything that changes what they can do or what they need. */
  readonly conditions: readonly string[]
  /** What they depend on: medication, diet, glasses, a wheelchair. */
  readonly needs: readonly string[]
  readonly capacity: Capacity
  readonly notes: string
  readonly addedAt: string
}

export interface PeopleSummary {
  readonly total: number
  readonly byCapacity: Record<Capacity, number>
  readonly children: number
  /** Each skill with the names of those who have it, most widely held first. */
  readonly skills: readonly { skill: string; who: readonly string[] }[]
  /** Everything the group depends on, with who needs it. */
  readonly needs: readonly { need: string; who: readonly string[] }[]
}

export const needsCapacityCheck=(person:Pick<Person,'age'|'capacity'>)=>
  person.capacity==='full'&&person.age!==null&&person.age<18
export const capacityLabel=(person:Pick<Person,'age'|'capacity'>)=>
  needsCapacityCheck(person)?'Check with caregiver':CAPACITY_LABELS[person.capacity]

const CHILD_AGE = 14
const key = (text: string): string => text.trim().toLowerCase()

function index(people: readonly Person[], pick: (person: Person) => readonly string[]): { label: string; who: string[] }[] {
  const found = new Map<string, { label: string; who: string[] }>()
  for (const person of people) {
    for (const entry of pick(person)) {
      const existing = found.get(key(entry)) ?? { label: entry.trim(), who: [] }
      const duplicate=people.filter(p=>key(p.name)===key(person.name)).length>1
      const label=duplicate?person.name+' ('+(people.indexOf(person)+1)+')':person.name
      if (!existing.who.includes(label)) existing.who.push(label)
      found.set(key(entry), existing)
    }
  }
  return [...found.values()].sort((a, b) => b.who.length - a.who.length || a.label.localeCompare(b.label))
}

/** Headcount, who can work, and which skills and needs the group has. */
export function summarisePeople(people: readonly Person[]): PeopleSummary {
  return {
    total: people.length,
    byCapacity: { full: people.filter((person) => person.capacity === 'full' && !needsCapacityCheck(person)).length, light: people.filter((person) => person.capacity === 'light').length, care: people.filter((person) => person.capacity === 'care').length },
    children: people.filter((person) => person.age !== null && person.age < CHILD_AGE).length,
    skills: index(people, (person) => person.skills).map(({ label, who }) => ({ skill: label, who })),
    needs: index(people, (person) => person.needs).map(({ label, who }) => ({ need: label, who })),
  }
}

/** The group as the assistant is told about it: one line per person. */
export function peopleForModel(people: readonly Person[]): string {
  return people
    .map((person) =>
      [
        `- ${person.name}${person.age !== null ? `, ${person.age}` : ''}${person.role ? ` (${person.role})` : ''}: ${capacityLabel(person).toLowerCase()}`,
        person.skills.length > 0 ? `skills: ${person.skills.join(', ')}` : 'no skills recorded',
        ...(person.conditions.length > 0 ? [`conditions: ${person.conditions.join(', ')}`] : []),
        ...(person.needs.length > 0 ? [`needs: ${person.needs.join(', ')}`] : []),
        ...(person.notes ? [`notes: ${person.notes.replace(/\s+/g, ' ')}`] : []),
      ].join('; '),
    )
    .join('\n')
}

/** The recorded people a plan names for a task: names the model wrote that are not in the group are dropped. */
export function recordedNames(written: readonly string[] | undefined, people: readonly string[]): string[] {
  const known = new Map(people.map((name) => [key(name), name]))
  return [...new Set((written ?? []).flatMap((name) => known.get(key(name)) ?? []))]
}

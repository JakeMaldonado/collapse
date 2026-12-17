import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { Person } from '../shared/people'
import { peopleChange, personFields } from '../shared/peopleSchema'

export const MAX_PEOPLE = 200
const storedPerson = personFields.extend({ id: z.string(), addedAt: z.string() })
const fileSchema = z.object({ version: z.literal(1), people: z.array(storedPerson) })

export interface PeopleStore {
  list(): Promise<Person[]>
  /** Applies changes together: if one is invalid or names a person who is gone, none is applied. */
  apply(changes: readonly unknown[]): Promise<Person[]>
}

/**
 * The people in the group, kept in one JSON file in the data folder. It holds health details, and
 * can sync with trusted devices only when encrypted device sync is enabled.
 */
export function createPeopleStore(file: string, now: () => Date = () => new Date()): PeopleStore {
  const read = async (): Promise<Person[]> => {
    let text: string
    try {
      text = await fs.readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return fileSchema.parse(JSON.parse(text)).people
  }
  let counter = 0
  const newId = (): string => `person-${now().getTime().toString(36)}-${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
  /** One change set at a time, so two never read the same file and overwrite each other. */
  let queue: Promise<unknown> = Promise.resolve()

  return {
    list: read,
    apply(rawChanges) {
      const result = queue.then(async () => {
        const changes = rawChanges.map((change) => peopleChange.parse(change))
        let people = await read()
        const stamp = now().toISOString()
        for (const change of changes) {
          if (change.op === 'add') people = [...people, { ...change.person, id: newId(), addedAt: stamp }]
          else {
            if (!people.some((person) => person.id === change.id)) throw new Error('That person is no longer in the list.')
            people = change.op === 'remove' ? people.filter((person) => person.id !== change.id) : people.map((person) => (person.id === change.id ? { ...person, ...(change.person as Partial<Person>) } : person))
          }
        }
        if (people.length > MAX_PEOPLE) throw new Error(`No more than ${MAX_PEOPLE} people can be recorded.`)
        await fs.mkdir(path.dirname(file), { recursive: true })
        const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
        await fs.writeFile(temp, `${JSON.stringify({ version: 1, people }, null, 2)}\n`)
        await fs.rename(temp, file)
        return people
      })
      queue = result.catch(() => {})
      return result
    },
  }
}

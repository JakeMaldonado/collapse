import { z } from 'zod'
import { CAPACITIES } from './people'

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\r\n]*$/, 'One line only.')
const list = z.array(line(120)).max(30)

/** The fields of a person, without defaults, so that an update touches only what it names. */
export const personFields = z.object({
  name: line(80),
  age: z.number().int().min(0).max(120).nullable(),
  role: z.string().trim().max(80),
  skills: list,
  conditions: list,
  needs: list,
  capacity: z.enum(CAPACITIES),
  notes: z.string().trim().max(2000),
})
/** A new person: only the name is required. */
export const personInput = personFields.extend({
  age: personFields.shape.age.default(null),
  role: personFields.shape.role.default(''),
  skills: list.default([]),
  conditions: list.default([]),
  needs: list.default([]),
  capacity: personFields.shape.capacity.default('full'),
  notes: personFields.shape.notes.default(''),
})

const addedPerson=personInput.refine(person=>
  person.age===null || person.age>=18 || person.capacity!=='full',
  'Confirm a limited role or care with a caregiver before adding a minor.')
export const peopleChange = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), person: addedPerson }),
  z.object({ op: z.literal('update'), id: z.string().min(1), person: personFields.partial() }),
  z.object({ op: z.literal('remove'), id: z.string().min(1) }),
])
export type PeopleChange = z.infer<typeof peopleChange>

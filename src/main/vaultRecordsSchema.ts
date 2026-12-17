import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { personFields } from '../shared/peopleSchema'
import { itemFields } from '../shared/inventorySchema'
import { storedPlan } from '../shared/planSchema'
import { storedBreakdown } from './inventory'
import { MAX_PEOPLE } from './people'
import { ID as NOTE_ID } from './notes'
import { pinInput, collectionSchema as pins, toPin, toFeature as pinFeature } from './pins'
import { routeInput, collectionSchema as routes, toRoute, toFeature as routeFeature } from './routes'

export type Records = Record<string, string>

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/)
const stamp = z.iso.datetime()
const addition = { id, addedAt: stamp }
const location = { id, createdAt: stamp }
const person = personFields.extend(addition)
const item = itemFields.extend(addition)
const object = z.object({
  id, addedAt: stamp, name: z.string().trim().min(1).max(120), location: z.string().max(120),
  removed: z.array(z.string().min(1).max(120)).max(1000), breakdown: storedBreakdown.optional(),
})
const pin = pinInput.extend(location)
const route = routeInput.extend(location)
const note = z.strictObject({ id: z.string().regex(NOTE_ID), markdown: z.string().max(201_000).refine(text => Buffer.from(text, 'utf8').toString('utf8') === text && !text.includes('\0')) })

// Neither the folder-sharing authority nor local thumbnail URLs and device labels are portable.
export const portablePlan = storedPlan.transform(({ shared, shareId, unshared, changedBy, revision, ...rest }) => ({
  ...rest,
  phases: rest.phases.map(phase => ({
    ...phase, tasks: phase.tasks.map(({ doneBy, ...task }) => task),
  })),
  sources: rest.sources.map(({ thumbnail, ...source }) => source),
}))

const schemas = { note, plan: portablePlan, item, object, person, pin, route }
export type Kind = keyof typeof schemas
type Values = { [K in Kind]: z.output<typeof schemas[K]> }
type Entry = { [K in Kind]: { kind: K; data: Values[K] } }[Kind]

export function matching<K extends Kind>(entries: readonly Entry[], kind: K): Values[K][] {
  return entries.filter(entry => entry.kind === kind).map(entry => entry.data as Values[K])
}

export function encode(kind: Kind, raw: unknown): [string, string] {
  const value = schemas[kind].parse(raw)
  return [kind + '/' + value.id, JSON.stringify(value)]
}

function decode([key, text]: [string, string]): Entry {
  const kind = key.split('/')[0] as Kind
  if (!Object.hasOwn(schemas, kind) || typeof text !== 'string') throw new Error('Unsupported device record.')
  const data = schemas[kind].parse(JSON.parse(text))
  if (key !== kind + '/' + data.id || text !== JSON.stringify(data)) throw new Error('Invalid device record.')
  return { kind, data } as Entry
}

export function entries(records: Records): Entry[] {
  if (!records || typeof records !== 'object' || Array.isArray(records)) throw new Error('Invalid device snapshot.')
  const parsed = Object.entries(records).map(decode)
  if (matching(parsed, 'person').length > MAX_PEOPLE) throw new Error('Too many people for this profile.')
  return parsed
}

export function validateRecords(records: Records): void {
  entries(records)
}

const peopleFile = z.object({ version: z.literal(1), people: z.array(person).max(MAX_PEOPLE) })
const inventoryFile = z.object({ version: z.literal(1), items: z.array(item), objects: z.array(object).optional() })

/** Local data must be losslessly readable. Never silently drop malformed components or unknown fields. */
export function lossless<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.parse(raw)
  if (!isDeepStrictEqual(raw, parsed)) throw new Error('Unrecognized data in local record.')
  return parsed
}

const geo = <T>(features: T[]) => ({ type: 'FeatureCollection', features })
export const collections = {
  people: {
    read: (raw: unknown) => lossless(peopleFile, raw).people.map(p => encode('person', p)),
    write: (list: Entry[]) => ({ version: 1, people: matching(list, 'person') }),
  },
  inventory: {
    read: (raw: unknown) => {
      const inventory = lossless(inventoryFile, raw)
      return [...inventory.items.map(i => encode('item', i)), ...(inventory.objects ?? []).map(o => encode('object', o))]
    },
    write: (list: Entry[]) => ({ version: 1, items: matching(list, 'item'), objects: matching(list, 'object') }),
  },
  pins: {
    read: (raw: unknown) => lossless(pins, raw).features.map(f => encode('pin', toPin(f))),
    write: (list: Entry[]) => geo(matching(list, 'pin').map(pinFeature)),
  },
  routes: {
    read: (raw: unknown) => lossless(routes, raw).features.map(f => encode('route', toRoute(f))),
    write: (list: Entry[]) => geo(matching(list, 'route').map(routeFeature)),
  },
}

import { DEVICE_NAME_MAX, NO_CONTROL, NO_FORMAT } from './deviceName'
import { z } from 'zod'

const text = (max: number) => z.string().trim().min(1).max(max)
const latitude = z.number().min(-90).max(90)
const longitude = z.number().min(-180).max(180)
const path = z.object({ points: z.array(z.tuple([latitude, longitude])).min(2).max(200), label: z.string().max(120).optional() })

/** A plan as the model writes it. The app adds ids, progress, sources and timestamps. */
export const planInput = z.object({
  title: text(160),
  situation: z.object({
    place: z.string().trim().max(200).default(''),
    lat: latitude.optional(),
    lon: longitude.optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    duration_days: z.number().positive().max(3650).optional(),
    people: z.number().int().positive().max(10_000).optional(),
    constraints: z.array(text(300)).max(20).optional(),
  }),
  objectives: z.array(text(300)).min(1).max(12),
  phases: z
    .array(
      z.object({
        title: text(160),
        tasks: z
          .array(
            z.object({
              title: text(200),
              why: z.string().trim().max(500).optional(),
              minutes: z.number().positive().max(100_000).optional(),
              supplies: z.array(text(120)).max(20).optional(),
              hazards: z.array(text(300)).max(10).optional(),
              cite: z.array(z.number().int().positive()).max(12).optional(),
              // Names of the people who do the task. Only names of recorded people are kept.
              who: z.array(text(80)).max(10).optional(),
            }),
          )
          .min(1)
          .max(40),
      }),
    )
    .min(1)
    .max(12),
  supplies: z
    .array(
      z.object({
        name: text(120),
        quantity: z.number().positive().max(1_000_000).optional(),
        unit: z.string().max(30).optional(),
        priority: z.enum(['critical', 'important', 'useful']).optional(),
        why: z.string().max(400).optional(),
        substitutes: z.array(text(120)).max(6).optional(),
      }),
    )
    .max(80)
    .optional(),
  risks: z.array(z.object({ risk: text(300), mitigation: z.string().trim().max(500).optional() })).max(20).optional(),
  map: z
    .object({
      markers: z.array(z.object({ lat: latitude, lon: longitude, label: text(120) })).max(40).optional(),
      lines: z.array(path).max(20).optional(),
      areas: z.array(path.extend({ points: z.array(z.tuple([latitude, longitude])).min(3).max(200) })).max(20).optional(),
    })
    .optional(),
})
export type PlanInput = z.infer<typeof planInput>

/** Plan ids are file names, so only these are safe. */
export const PLAN_ID = /^plan-[a-z0-9-]{1,75}$/
const isoTime = z.iso.datetime()
const pathPoints = z.array(z.tuple([latitude, longitude])).min(2).max(200)
/** A computer's name, as shown on shared plans and ticks. */
export { DEVICE_NAME_MAX }
export const deviceNameSchema = z.string().trim().min(1).max(DEVICE_NAME_MAX).regex(NO_CONTROL).regex(NO_FORMAT)
/** The default name: the computer's name without the ".local" that macOS adds. */
export const defaultDeviceName = (hostname: string): string => {
  const name = hostname.replace(/\.local$/, '').trim().slice(0, DEVICE_NAME_MAX)
  return name || 'This computer'
}
const storedTask = z.object({
  id: z.string().min(1).max(40),
  title: text(200),
  why: z.string().max(500),
  minutes: z.number().positive().max(100_000).nullable(),
  supplies: z.array(z.string().max(120)).max(20),
  hazards: z.array(z.string().max(300)).max(10),
  cite: z.array(z.number().int().positive()).max(12),
  who: z.array(z.string().max(80)).max(10),
  done: z.boolean(),
  doneAt: isoTime.nullish(),
  doneBy: deviceNameSchema.optional(),
  tickVersion: z.number().int().positive().optional(),
})
const storedSource = z.object({
  ref: z.number().int().positive(),
  book: z.string().max(300),
  bookTitle: z.string().max(300),
  topic: z.string().max(300),
  path: z.string().max(500),
  title: z.string().max(300),
  passage: z.string().max(4000),
  thumbnail: z.string().max(2000).optional(),
  page: z.number().int().positive().optional(),
})

/** A saved plan as it is stored, and as a plan file carries it. Every field the app writes must be here. */
export const storedPlan = z.object({
  id: z.string().regex(PLAN_ID),
  title: text(160).regex(NO_CONTROL),
  createdAt: isoTime,
  updatedAt: isoTime,
  situation: z.object({
    place: z.string().max(200),
    lat: latitude.nullable(),
    lon: longitude.nullable(),
    date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
    durationDays: z.number().positive().max(3650).nullable(),
    people: z.number().int().positive().max(10_000).nullable(),
    constraints: z.array(z.string().max(300)).max(20),
  }),
  objectives: z.array(z.string().max(300)).max(12),
  phases: z.array(z.object({ id: z.uuid().optional(), title: text(160), tasks: z.array(storedTask).min(1).max(40) })).min(1).max(12),
  supplies: z
    .array(
      z.object({
        name: text(120),
        quantity: z.number().positive().max(1_000_000).nullable(),
        unit: z.string().max(30),
        priority: z.enum(['critical', 'important', 'useful']),
        why: z.string().max(400),
        substitutes: z.array(z.string().max(120)).max(6),
      }),
    )
    .max(80),
  risks: z.array(z.object({ risk: z.string().max(300), mitigation: z.string().max(500) })).max(20),
  map: z.object({
    markers: z.array(z.object({ lat: latitude, lon: longitude, label: z.string().max(120) })).max(40),
    lines: z.array(z.object({ points: pathPoints, label: z.string().max(120) })).max(20),
    areas: z.array(z.object({ points: pathPoints, label: z.string().max(120) })).max(20),
  }),
  sources: z.array(storedSource).max(40),
  shareId: z.uuid().optional(),
  revision: z.record(z.uuid(), z.number().int().positive()).optional(),
  shared: z.boolean().optional(),
  changedBy: deviceNameSchema.optional(),
  unshared: z.boolean().optional(),
}).refine((plan) => {
  // A tick is matched by task id and sources by number, so neither may repeat.
  const tasks = plan.phases.flatMap((phase) => phase.tasks.map((task) => task.id))
  const refs = plan.sources.map((source) => source.ref)
  const phases = plan.phases.flatMap(phase => phase.id ? [phase.id] : [])
  return new Set(phases).size === phases.length && new Set(tasks).size === tasks.length && new Set(refs).size === refs.length
}, 'repeated task ids or source numbers')

/**
 * JSON Schema of a plan, for asking the model for output constrained to that shape. With
 * `assign`, every task must say who does it.
 */
export function planJsonSchema(assign = false): Record<string, unknown> {
  const schema = z.toJSONSchema(planInput, { target: 'draft-7', io: 'input' }) as unknown as { properties: { phases: { items: { properties: { tasks: { items: { required?: string[] } } } } } } }
  if (assign) {
    const task = schema.properties.phases.items.properties.tasks.items
    task.required = [...new Set([...(task.required ?? []), 'who'])]
  }
  return schema as unknown as Record<string, unknown>
}

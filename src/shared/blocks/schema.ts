import { z } from 'zod'
import type { ModelBlockKind } from './types'

const MAX_STEPS = 30
const refs = z.array(z.number().int().positive()).max(12)

/** What the model writes inside a ```steps fence. `image` is an image id given by read_article. */
export const stepsInput = z.object({
  title: z.string().max(200).optional(),
  steps: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        instruction: z.string().min(1).max(2000),
        warning: z.string().max(600).optional(),
        time: z.string().max(60).optional(),
        image: z.number().int().positive().optional(),
        cite: refs.optional(),
      }),
    )
    .min(1)
    .max(MAX_STEPS),
})

export const warningInput = z.object({
  title: z.string().max(120).optional(),
  text: z.string().min(1).max(1200),
})

export const imageInput = z.object({
  image: z.number().int().positive(),
  caption: z.string().max(400).optional(),
})

const latitude = z.number().min(-90).max(90)
const longitude = z.number().min(-180).max(180)
const pathInput = z.object({ points: z.array(z.tuple([latitude, longitude])).min(2).max(200), label: z.string().max(120).optional() })

/** What the model writes inside a ```map fence. Coordinates are latitude then longitude. */
export const mapInput = z
  .object({
    title: z.string().max(200).optional(),
    markers: z.array(z.object({ lat: latitude, lon: longitude, label: z.string().min(1).max(120) })).max(40).optional(),
    lines: z.array(pathInput).max(20).optional(),
    areas: z.array(pathInput.extend({ points: z.array(z.tuple([latitude, longitude])).min(3).max(200) })).max(20).optional(),
  })
  .refine((map) => (map.markers?.length ?? 0) + (map.lines?.length ?? 0) + (map.areas?.length ?? 0) > 0, 'needs at least one marker, line or area')
export type MapInput = z.infer<typeof mapInput>

/** What the model writes inside a ```supplies fence: what is needed. Whether it is on hand is worked out by the app. */
export const suppliesInput = z.object({
  title: z.string().max(200).optional(),
  items: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        quantity: z.number().positive().max(1_000_000).optional(),
        unit: z.string().max(30).optional(),
        priority: z.enum(['critical', 'important', 'useful']).optional(),
        why: z.string().max(400).optional(),
        substitutes: z.array(z.string().min(1).max(120)).max(6).optional(),
      }),
    )
    .min(1)
    .max(60),
})
export type SuppliesInput = z.infer<typeof suppliesInput>

/** What the model writes inside a ```search_plan fence, for a kind of place that has no catalogue profile. */
export const searchPlanInput = z.object({
  location: z.string().min(1).max(80),
  hazards: z.array(z.string().min(1).max(400)).max(10).optional(),
  zones: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        where: z.string().max(300).optional(),
        items: z
          .array(
            z.object({
              name: z.string().min(1).max(120),
              use: z.string().min(1).max(300),
              priority: z.enum(['critical', 'important', 'useful']).optional(),
              category: z.string().max(40).optional(),
              shelf_life: z.string().max(300).optional(),
              hazards: z.string().max(300).optional(),
            }),
          )
          .min(1)
          .max(30),
      }),
    )
    .min(1)
    .max(12),
})
export type SearchPlanInput = z.infer<typeof searchPlanInput>

/** What the model writes inside a ```salvage fence, for an object that has no catalogue class. */
export const salvageInput = z.object({
  object: z.string().min(1).max(120),
  hazards: z.array(z.string().min(1).max(400)).max(10).optional(),
  components: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        material: z.string().max(200).optional(),
        quantity: z.number().positive().max(100_000).optional(),
        uses: z.array(z.string().min(1).max(300)).min(1).max(8),
        tools: z.array(z.string().min(1).max(120)).max(8).optional(),
        difficulty: z.enum(['easy', 'moderate', 'hard']).optional(),
        hazards: z.string().max(400).optional(),
        category: z.string().max(40).optional(),
      }),
    )
    .min(1)
    .max(40),
})
export type SalvageInput = z.infer<typeof salvageInput>

/** A whole how-to answer in a fixed shape: a short summary, overall dangers, then the steps. */
export const howToInput = z.object({
  summary: z.string().min(1).max(800),
  warnings: z.array(z.string().min(1).max(600)).max(5).optional(),
  steps: stepsInput.shape.steps,
})
export type HowToInput = z.infer<typeof howToInput>
export const howToJsonSchema = (): Record<string, unknown> => z.toJSONSchema(howToInput, { target: 'draft-7' }) as Record<string, unknown>

export const BLOCK_INPUTS = { steps: stepsInput, warning: warningInput, image: imageInput, map: mapInput, supplies: suppliesInput, search_plan: searchPlanInput, salvage: salvageInput } satisfies Record<ModelBlockKind, z.ZodType>

export type StepsInput = z.infer<typeof stepsInput>
export type WarningInput = z.infer<typeof warningInput>
export type ImageInput = z.infer<typeof imageInput>

/** JSON Schema for a block, for asking the model for output constrained to that shape. */
export const blockJsonSchema = (kind: ModelBlockKind): Record<string, unknown> =>
  z.toJSONSchema(BLOCK_INPUTS[kind], { target: 'draft-7' }) as Record<string, unknown>

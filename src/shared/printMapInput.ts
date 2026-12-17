import { z } from 'zod'
import type { PrintedMap } from './printMapGeometry'

const MAX_IMAGE_BYTES = 25 * 1024 * 1024
const MAX_SIDE_PX = 4000
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+\/=]+$/

const latitude = z.number().min(-90).max(90)
const longitude = z.number().min(-180).max(180)
const boundsSchema = z
  .object({ west: longitude, south: latitude, east: longitude, north: latitude })
  .refine((bounds) => bounds.west < bounds.east && bounds.south < bounds.north)
const sideSchema = z.number().int().min(1).max(MAX_SIDE_PX)
const printedMapSchema = z.object({
  image: z.string().max(MAX_IMAGE_BYTES).regex(PNG_DATA_URL),
  bounds: boundsSchema,
  width: sideSchema,
  height: sideSchema,
})

/** Checks a map sent over IPC: a PNG data URL only, sane bounds and size. Nothing sent means no map. */
export function parsePrintedMap(input: unknown): PrintedMap | 'missing' | null {
  if (input === undefined || input === null) return null
  if (input === 'missing') return 'missing'
  const result = printedMapSchema.safeParse(input)
  if (!result.success) throw new Error('The map could not be printed: its picture or position was not valid.')
  return result.data
}

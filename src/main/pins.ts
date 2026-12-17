import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { PIN_KINDS, type Pin } from '../shared/types'

export const pinInput = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(PIN_KINDS),
  note: z.string().max(2000).default(''),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
})
export type PinInput = z.input<typeof pinInput>

const featureSchema = z.object({
  type: z.literal('Feature'),
  id: z.string(),
  geometry: z.object({ type: z.literal('Point'), coordinates: z.tuple([z.number(), z.number()]) }),
  properties: z.object({ name: z.string(), kind: z.enum(PIN_KINDS), note: z.string(), createdAt: z.string() }),
})
export const collectionSchema = z.object({ type: z.literal('FeatureCollection'), features: z.array(featureSchema) })

export const toPin = (feature: z.infer<typeof featureSchema>): Pin => ({ id: feature.id, lon: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1], ...feature.properties })
export const toFeature = (pin: Pin): z.infer<typeof featureSchema> => ({
  type: 'Feature',
  id: pin.id,
  geometry: { type: 'Point', coordinates: [pin.lon, pin.lat] },
  properties: { name: pin.name, kind: pin.kind, note: pin.note, createdAt: pin.createdAt },
})

export interface PinStore {
  list(): Promise<Pin[]>
  add(input: unknown): Promise<Pin>
  update(id: unknown, input: unknown): Promise<Pin>
  remove(id: unknown): Promise<void>
}

/** Map pins, kept as a GeoJSON file so any map program can open it. */
export function createPinStore(file: string, now: () => Date = () => new Date()): PinStore {
  const read = async (): Promise<Pin[]> => {
    let text: string
    try {
      text = await fs.readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return collectionSchema.parse(JSON.parse(text)).features.map(toPin)
  }
  const write = async (pins: readonly Pin[]): Promise<void> => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    await fs.writeFile(temp, `${JSON.stringify({ type: 'FeatureCollection', features: pins.map(toFeature) }, null, 2)}\n`)
    await fs.rename(temp, file)
  }
  const newId = (): string => `pin-${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  return {
    list: read,
    async add(input) {
      const parsed = pinInput.parse(input)
      const pin: Pin = { id: newId(), ...parsed, createdAt: now().toISOString() }
      await write([...(await read()), pin])
      return pin
    },
    async update(id, input) {
      const parsed = pinInput.parse(input)
      const pins = await read()
      const existing = pins.find((pin) => pin.id === id)
      if (!existing) throw new Error('That pin no longer exists.')
      const updated: Pin = { ...existing, ...parsed }
      await write(pins.map((pin) => (pin.id === id ? updated : pin)))
      return updated
    },
    async remove(id) {
      await write((await read()).filter((pin) => pin.id !== id))
    },
  }
}

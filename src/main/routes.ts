import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { Waypoint } from '../shared/routes'
import type { Route } from '../shared/types'

const MAX_WAYPOINTS = 500
const MAX_NOTE_CHARS = 2000
const MAX_NAME_CHARS = 120

export const routeInput = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_CHARS),
  note: z.string().max(MAX_NOTE_CHARS).default(''),
  waypoints: z.array(z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })).min(2).max(MAX_WAYPOINTS),
})
export type RouteInput = z.input<typeof routeInput>

const featureSchema = z.object({
  type: z.literal('Feature'),
  id: z.string(),
  geometry: z.object({ type: z.literal('LineString'), coordinates: z.array(z.tuple([z.number(), z.number()])).min(2) }),
  properties: z.object({ name: z.string(), note: z.string(), createdAt: z.string() }),
})
export const collectionSchema = z.object({ type: z.literal('FeatureCollection'), features: z.array(featureSchema) })

export const toRoute = (feature: z.infer<typeof featureSchema>): Route => ({
  id: feature.id,
  name: feature.properties.name,
  note: feature.properties.note,
  createdAt: feature.properties.createdAt,
  waypoints: feature.geometry.coordinates.map(([lon, lat]): Waypoint => ({ lat, lon })),
})
export const toFeature = (route: Route): z.infer<typeof featureSchema> => ({
  type: 'Feature',
  id: route.id,
  geometry: { type: 'LineString', coordinates: route.waypoints.map((point) => [point.lon, point.lat]) },
  properties: { name: route.name, note: route.note, createdAt: route.createdAt },
})

export interface RouteStore {
  list(): Promise<Route[]>
  add(input: unknown): Promise<Route>
  update(id: unknown, input: unknown): Promise<Route>
  remove(id: unknown): Promise<void>
}

/** Routes the person drew on the map, kept as a GeoJSON file so any map program can open it. */
export function createRouteStore(file: string, now: () => Date = () => new Date()): RouteStore {
  const read = async (): Promise<Route[]> => {
    let text: string
    try {
      text = await fs.readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return collectionSchema.parse(JSON.parse(text)).features.map(toRoute)
  }
  const write = async (routes: readonly Route[]): Promise<void> => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    await fs.writeFile(temp, `${JSON.stringify({ type: 'FeatureCollection', features: routes.map(toFeature) }, null, 2)}\n`)
    await fs.rename(temp, file)
  }
  const newId = (): string => `route-${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  /** One change at a time, so two never read the same file and overwrite each other. */
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task)
    queue = run.catch(() => {})
    return run
  }

  return {
    list: read,
    add: (input) =>
      serial(async () => {
        const parsed = routeInput.parse(input)
        const route: Route = { id: newId(), ...parsed, createdAt: now().toISOString() }
        await write([...(await read()), route])
        return route
      }),
    update: (id, input) =>
      serial(async () => {
        const parsed = routeInput.parse(input)
        const routes = await read()
        const existing = routes.find((route) => route.id === id)
        if (!existing) throw new Error('That route no longer exists.')
        const updated: Route = { ...existing, ...parsed }
        await write(routes.map((route) => (route.id === id ? updated : route)))
        return updated
      }),
    remove: (id) => serial(async () => write((await read()).filter((route) => route.id !== id))),
  }
}

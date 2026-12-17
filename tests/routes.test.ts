import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findTool, type ToolContext } from '../src/main/agent/tools'
import { createRouteStore } from '../src/main/routes'
import { insertWaypoint, legLengthsKm, moveWaypoint, removeWaypoint, totalKm } from '../src/shared/routes'
import { createHarness, type Harness } from './helpers'

const TORONTO = { lat: 43.6532, lon: -79.3832 }
const OTTAWA = { lat: 45.4215, lon: -75.6972 }
const KINGSTON = { lat: 44.2312, lon: -76.486 }

describe('route geometry', () => {
  it('REQ-ROUTE-3 measures each leg and the total in km (haversine)', () => {
    const [leg] = legLengthsKm([TORONTO, OTTAWA])
    expect(leg).toBeGreaterThan(350)
    expect(leg).toBeLessThan(354)
    const legs = legLengthsKm([TORONTO, KINGSTON, OTTAWA])
    expect(legs).toHaveLength(2)
    expect(totalKm([TORONTO, KINGSTON, OTTAWA])).toBeCloseTo(legs[0]! + legs[1]!, 6)
    expect(legLengthsKm([TORONTO])).toEqual([])
    expect(totalKm([TORONTO])).toBe(0)
  })

  it('REQ-ROUTE-4 inserts, moves and removes waypoints without changing the input', () => {
    const points = [TORONTO, OTTAWA]
    const copy = JSON.parse(JSON.stringify(points))
    expect(insertWaypoint(points, 1, KINGSTON)).toEqual([TORONTO, KINGSTON, OTTAWA])
    expect(moveWaypoint(points, 1, KINGSTON)).toEqual([TORONTO, KINGSTON])
    expect(removeWaypoint([TORONTO, KINGSTON, OTTAWA], 1)).toEqual([TORONTO, OTTAWA])
    expect(points).toEqual(copy)
    // The lengths follow the moved point.
    expect(totalKm(moveWaypoint(points, 1, KINGSTON))).toBeLessThan(totalKm(points))
  })
})

describe('route store', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())

  it('REQ-ROUTE-2 stores name, note and waypoints in a GeoJSON LineString file', async () => {
    const file = path.join(h.dataDir, 'routes.geojson')
    const routes = createRouteStore(file, () => new Date('2026-11-18T12:00:00Z'))
    expect(await routes.list()).toEqual([])
    const route = await routes.add({ name: ' North route ', note: 'Avoid the bridge', waypoints: [TORONTO, OTTAWA] })
    expect(route).toMatchObject({ name: 'North route', note: 'Avoid the bridge', waypoints: [TORONTO, OTTAWA], createdAt: '2026-11-18T12:00:00.000Z' })
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: route.id, geometry: { type: 'LineString', coordinates: [[TORONTO.lon, TORONTO.lat], [OTTAWA.lon, OTTAWA.lat]] }, properties: { name: 'North route', note: 'Avoid the bridge', createdAt: '2026-11-18T12:00:00.000Z' } }],
    })
    const updated = await routes.update(route.id, { name: 'South route', note: '', waypoints: [TORONTO, KINGSTON, OTTAWA] })
    expect(updated).toMatchObject({ id: route.id, name: 'South route', waypoints: [TORONTO, KINGSTON, OTTAWA] })
    await routes.remove(route.id)
    expect(await routes.list()).toEqual([])
  })

  it('REQ-ROUTE-2 rejects a route with one waypoint, no name or a latitude out of range', async () => {
    const routes = createRouteStore(path.join(h.dataDir, 'routes.geojson'))
    await expect(routes.add({ name: 'Short', note: '', waypoints: [TORONTO] })).rejects.toThrow()
    await expect(routes.add({ name: '  ', note: '', waypoints: [TORONTO, OTTAWA] })).rejects.toThrow()
    await expect(routes.add({ name: 'Off', note: '', waypoints: [TORONTO, { lat: 91, lon: 0 }] })).rejects.toThrow()
    expect(await routes.list()).toEqual([])
  })
})

describe('get_route tool', () => {
  const route = { id: 'route-1', name: 'North route', note: '', waypoints: [TORONTO, KINGSTON, OTTAWA], createdAt: '2026-11-18T12:00:00.000Z' }
  const run = async (args: unknown, routes: ToolContext['routes']) => {
    const tool = findTool('get_route')
    expect(tool).toBeDefined()
    return tool!.run(args, { routes } as unknown as ToolContext)
  }

  it('REQ-ROUTE-6 finds a saved route by name, ignoring case and partial names, and lists waypoints and lengths', async () => {
    const { content } = await run({ name: 'the NORTH' }, { list: async () => [route] })
    const exact = await run({ name: 'north route' }, { list: async () => [route] })
    expect(exact.content).toBe(content)
    expect(content).toContain('North route')
    expect(content.indexOf('43.6532')).toBeLessThan(content.indexOf('44.2312'))
    expect(content.indexOf('44.2312')).toBeLessThan(content.indexOf('45.4215'))
    expect(content).toContain('-75.6972')
    expect(content).toMatch(/total[^\n]*\d+(\.\d+)? km/i)
    expect(content).toMatch(/\d+(\.\d+)? km/)
  })

  it('REQ-ROUTE-6 for an unknown name says so and lists the saved names', async () => {
    const { content } = await run({ name: 'west' }, { list: async () => [route] })
    expect(content).toMatch(/no route/i)
    expect(content).toContain('North route')
    expect(content).not.toContain('43.6532')
  })
})

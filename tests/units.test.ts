import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findTool, type ToolContext } from '../src/main/agent/tools'
import { systemPrompt } from '../src/main/agent/prompt'
import { describeNearby, type NearbyResult } from '../src/main/map/nearby'
import { createRouteStore } from '../src/main/routes'
import { createSettingsStore } from '../src/main/settings'
import { createClimate, describeConditions } from '../src/shared/climate/conditions'
import type { Station } from '../src/shared/climate/normals'
import { createHarness, type Harness } from './helpers'

// Imported inside each test so a missing module fails that test alone.
const units = () => import('../src/shared/units')
// Typed loosely: the units parameter does not exist yet.
const prompt = systemPrompt as (...args: unknown[]) => string
const conditionsText = describeConditions as (conditions: ReturnType<ReturnType<typeof createClimate>['conditions']>, units?: string) => string
const nearbyText = describeNearby as (result: NearbyResult, units?: string) => string

const TORONTO = { lat: 43.6532, lon: -79.3832 }
const OTTAWA = { lat: 45.4215, lon: -75.6972 }
const KINGSTON = { lat: 44.2312, lon: -76.486 }
const NOW = new Date('2027-01-15T12:00:00Z')
const twelve = (value: number): number[] => Array(12).fill(value)
// Spokane January, as the US normals import stores it (metric).
const spokane: Station = {
  name: 'SPOKANE INTL AP', province: 'WA', country: 'us', lat: 47.6, lon: -117.5, elevation: 717.2, yearly: {},
  monthly: { meanTemp: twelve(-1.3), maxTemp: twelve(1.4), minTemp: twelve(-4.1), precipitation: twelve(50), rain: twelve(50), snowfall: twelve(31.2), snowDepth: twelve(10), windSpeed: twelve(14), daysBelowMinus20: twelve(2) },
}
const conditions = () => createClimate([spokane], []).conditions(47.66, -117.43, NOW)

describe('REQ-UNITS-1 setting', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())
  const file = () => path.join(h.dataDir, 'settings.json')

  it('REQ-UNITS-1 metric is the default', async () => {
    expect((await createSettingsStore(file()).read()).units).toBe('metric')
  })

  it('REQ-UNITS-1 the choice is saved and a new store reads it back', async () => {
    const store = createSettingsStore(file())
    expect((await (store as unknown as { setUnits(u: unknown): Promise<{ units: string }> }).setUnits('imperial')).units).toBe('imperial')
    expect((await createSettingsStore(file()).read()).units).toBe('imperial')
  })

  it('REQ-UNITS-1 anything but metric or imperial is refused and the saved choice stays', async () => {
    const store = createSettingsStore(file()) as unknown as { setUnits(u: unknown): Promise<unknown>; read(): Promise<{ units: string }> }
    await store.setUnits('imperial')
    await expect(store.setUnits('furlongs')).rejects.toThrow()
    expect((await store.read()).units).toBe('imperial')
  })
})

describe('REQ-UNITS-2 prompt', () => {
  const args = (u?: string): unknown[] => [[], NOW, null, null, null, null, false, 'Canada', u]

  it('REQ-UNITS-2 imperial tells the assistant to use imperial units but keep medicine doses in mg and mL', () => {
    const text = prompt(...args('imperial'))
    expect(text).toContain('Use imperial units (°F, miles, feet, inches, pounds, US gallons)')
    expect(text).toMatch(/medicine doses in mg and mL/)
    expect(text).not.toContain('Use metric units.')
  })

  it('REQ-UNITS-2 metric, and no choice, keep the existing metric line', () => {
    expect(prompt(...args('metric'))).toContain('Use metric units.')
    expect(prompt(...args())).toContain('Use metric units.')
    expect(prompt(...args('metric'))).not.toContain('imperial')
  })
})

describe('REQ-UNITS-3 conditions text', () => {
  it('REQ-UNITS-3 the formatters convert each figure and keep metric as printed today', async () => {
    const u = await units()
    expect(u.UNITS).toEqual(['metric', 'imperial'])
    expect(u.temperature(-4.1, 'metric')).toBe('-4.1 °C')
    expect(u.temperature(-4.1, 'imperial')).toBe('25 °F')
    expect(u.rainfall(50, 'metric')).toBe('50 mm')
    expect(u.rainfall(50, 'imperial')).toBe('2.0 in')
    expect(u.snow(31.2, 'metric')).toBe('31.2 cm')
    expect(u.snow(31.2, 'imperial')).toBe('12.3 in')
    expect(u.speed(14, 'metric')).toBe('14 km/h')
    expect(u.speed(14, 'imperial')).toBe('9 mph')
    expect(u.elevation(717.2, 'metric')).toBe('717.2 m')
    expect(u.elevation(717.2, 'imperial')).toBe('2353 ft')
  })

  it('REQ-UNITS-3 Spokane in January reads in °F, inches, mph and feet, with no metric figures left', () => {
    const text = conditionsText(conditions(), 'imperial')
    for (const figure of ['30 °F', '35 °F', '25 °F', '2.0 in', '12.3 in', '2353 ft', '9 mph', 'days below -4 °F']) expect(text).toContain(figure)
    expect(text).toMatch(/\d+(\.\d)? mi\b/) // distance to the station
    expect(text).not.toMatch(/°C|\bmm\b|\bcm\b|km\/h|\bkm\b/)
  })
})

describe('REQ-UNITS-4 distances', () => {
  it('REQ-UNITS-4 distance gives miles with one decimal, and feet under a tenth of a mile', async () => {
    const { distance } = await units()
    expect(distance(12.3, 'metric')).toBe('12.3 km')
    expect(distance(12.3, 'imperial')).toBe('7.6 mi')
    expect(distance(0.1, 'imperial')).toBe('330 ft')
  })

  it('REQ-UNITS-4 the nearby map text gives each distance and the radius in miles', () => {
    const result: NearbyResult = {
      lat: 44.5, lon: -76.5, radiusKm: 5, source: 'Ontario', detailed: true, buildingCount: 0,
      features: [{ kind: 'water', type: 'lake', name: 'Loon Lake', distanceKm: 12.3, direction: 'north' }, { kind: 'roads', type: 'major_road', name: '', distanceKm: 0.1, direction: 'east' }],
    }
    const imperial = nearbyText(result, 'imperial')
    expect(imperial).toContain('Within 3.1 mi of')
    expect(imperial).toContain('Loon Lake (lake): 7.6 mi north')
    expect(imperial).toContain('major_road: 330 ft east')
    expect(imperial).not.toMatch(/\bkm\b/)
    expect(nearbyText(result, 'metric')).toContain('Within 5 km of')
  })

  it('REQ-UNITS-4 the route tool gives the total and each leg in miles', async () => {
    const route = { id: 'route-1', name: 'North route', note: '', waypoints: [TORONTO, KINGSTON, OTTAWA], createdAt: '2026-11-18T12:00:00.000Z' }
    const ctx = { routes: { list: async () => [route] }, units: 'imperial' } as unknown as ToolContext
    const { content } = await findTool('get_route')!.run({ name: 'north' }, ctx)
    expect(content).toMatch(/total[^\n]*\d+\.\d mi/i)
    expect(content).not.toMatch(/\d km\b/)
  })
})

describe('REQ-UNITS-5 storage stays metric', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())

  it('REQ-UNITS-5 a route saved while Imperial is chosen reads back with the same coordinates and the file holds no miles', async () => {
    const settings = createSettingsStore(path.join(h.dataDir, 'settings.json')) as unknown as { setUnits(u: unknown): Promise<unknown> }
    await settings.setUnits('imperial')
    const file = path.join(h.dataDir, 'routes.geojson')
    const routes = createRouteStore(file)
    const saved = await routes.add({ name: 'North route', note: '', waypoints: [TORONTO, OTTAWA] })
    expect((await createRouteStore(file).list())[0]!.waypoints).toEqual([TORONTO, OTTAWA])
    expect(saved.waypoints).toEqual([TORONTO, OTTAWA])
    expect(await fs.readFile(file, 'utf8')).not.toMatch(/\bmiles?\b|\bmi\b|\bft\b/)
  })

  it('REQ-UNITS-5 metric text after a switch to Imperial and back matches the text before, and the station data is untouched', () => {
    const before = conditionsText(conditions(), 'metric')
    const copy = JSON.parse(JSON.stringify(spokane))
    expect(conditionsText(conditions(), 'imperial')).not.toBe(before)
    expect(conditionsText(conditions(), 'metric')).toBe(before)
    expect(spokane).toEqual(copy)
  })
})

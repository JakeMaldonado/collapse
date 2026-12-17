import { describe, expect, it } from 'vitest'
import type { MapRegionStatus } from '../src/shared/types'
import { formatGridLabel, frameBounds, gridLines, isCovered, mapSheetHtml, parsePrintedMap, planMapPoints, projectX, projectY, routeTable, scaleBar } from '../src/shared/printMap'
import { MAP, PLAN, PNG } from './fixtures/printMapFixtures'

const KM_LAT = 111.19
const region = (over: Partial<MapRegionStatus>): MapRegionStatus => ({ id: 'r', name: 'R', bbox: [-90, 46, -80, 52], maxzoom: 14, overview: false, installed: true, bytes: null, ...over })
const ROUTE = { id: 'r1', name: 'Out', note: '', createdAt: '2027-01-15T12:00:00.000Z', waypoints: [{ lat: 49.8, lon: -86.5 }, { lat: 49.9, lon: -86.5 }, { lat: 50.0, lon: -86.5 }] }
const EQUATOR = { west: -0.5, south: -0.5, east: 0.5, north: 0.5 }

describe('REQ-PRINTMAP-1 framing the plan', () => {
  it('REQ-PRINTMAP-1 planMapPoints lists the situation, markers, line points and area points as [lat, lon]', () => {
    const points = planMapPoints(PLAN)
    expect(points).toHaveLength(1 + 1 + 2 + 3)
    expect(points).toEqual(expect.arrayContaining([[49.8, -86.5], [49.81, -86.45], [49.82, -86.48], [49.77, -86.52]]))
  })

  it('REQ-PRINTMAP-1 planMapPoints leaves out a situation without both coordinates, and is empty for a plan with nothing to map', () => {
    const noCoords = { ...PLAN, situation: { ...PLAN.situation, lat: 49.8, lon: null } }
    expect(planMapPoints(noCoords)).toHaveLength(6)
    const nothing = { ...PLAN, situation: { ...PLAN.situation, lat: null, lon: null }, map: { markers: [], lines: [], areas: [] } }
    expect(planMapPoints(nothing)).toEqual([])
  })

  it('REQ-PRINTMAP-1 frameBounds is null for no points', () => {
    expect(frameBounds([])).toBeNull()
  })

  it('REQ-PRINTMAP-1 frameBounds pads the points by 15% on each side', () => {
    const b = frameBounds([[49, -87], [50, -86]])!
    expect(b.south).toBeCloseTo(48.85, 6)
    expect(b.north).toBeCloseTo(50.15, 6)
    expect(b.west).toBeCloseTo(-87.15, 6)
    expect(b.east).toBeCloseTo(-85.85, 6)
  })

  it('REQ-PRINTMAP-1 frameBounds widens a single point to at least 2 km each way, around that point, and honours a larger minimum', () => {
    const b = frameBounds([[49.8, -86.5]])!
    expect((b.north - b.south) * KM_LAT).toBeGreaterThanOrEqual(1.99)
    expect((b.east - b.west) * KM_LAT * Math.cos((49.8 * Math.PI) / 180)).toBeGreaterThanOrEqual(1.99)
    expect((b.north + b.south) / 2).toBeCloseTo(49.8, 6)
    expect((b.east + b.west) / 2).toBeCloseTo(-86.5, 6)
    const wide = frameBounds([[49.8, -86.5]], 10)!
    expect((wide.north - wide.south) * KM_LAT).toBeGreaterThanOrEqual(9.95)
  })
})

describe('REQ-PRINTMAP-5 coverage', () => {
  it('REQ-PRINTMAP-5 isCovered is true when an installed region contains the centre of the bounds, the overview included', () => {
    expect(isCovered(MAP.bounds, [region({})])).toBe(true)
    expect(isCovered(MAP.bounds, [region({ id: 'o', overview: true, bbox: [-180, -90, 180, 90] })])).toBe(true)
  })

  it('REQ-PRINTMAP-5 isCovered is false for a region that is not installed, one that misses the centre, or no regions', () => {
    expect(isCovered(MAP.bounds, [region({ installed: false })])).toBe(false)
    expect(isCovered(MAP.bounds, [region({ bbox: [-86.45, 46, -80, 52] })])).toBe(false)
    expect(isCovered(MAP.bounds, [])).toBe(false)
  })
})

describe('REQ-PRINTMAP-2 grid, scale bar and labels', () => {
  it('REQ-PRINTMAP-2 gridLines picks the nice step that gives 3 to 7 lines strictly inside the bounds', () => {
    const { lats, lons } = gridLines({ west: -87, south: 49, east: -86, north: 50 })
    expect(lats.map((v) => +v.toFixed(6))).toEqual([49.2, 49.4, 49.6, 49.8])
    expect(lons.map((v) => +v.toFixed(6))).toEqual([-86.8, -86.6, -86.4, -86.2])
  })

  it('REQ-PRINTMAP-2 gridLines stays at 3 to 7 evenly spaced lines inside the bounds for a small and a large area', () => {
    for (const b of [{ west: -86.512, south: 49.791, east: -86.488, north: 49.809 }, { west: -95, south: 42, east: -75, north: 55 }]) {
      const { lats, lons } = gridLines(b)
      for (const [values, lo, hi] of [[lats, b.south, b.north], [lons, b.west, b.east]] as const) {
        expect(values.length).toBeGreaterThanOrEqual(3)
        expect(values.length).toBeLessThanOrEqual(7)
        expect(values.every((v) => v > lo && v < hi)).toBe(true)
        const step = values[1]! - values[0]!
        values.slice(1).forEach((v, i) => expect(v - values[i]!).toBeCloseTo(step, 9))
      }
    }
  })

  it('REQ-PRINTMAP-2 formatGridLabel writes degrees with N/S/E/W and decimals to suit the step', () => {
    expect(formatGridLabel(49.8, 'lat', 0.01)).toBe('49.80° N')
    expect(formatGridLabel(-86.5, 'lon', 0.01)).toBe('86.50° W')
    expect(formatGridLabel(-33.25, 'lat', 0.01)).toBe('33.25° S')
    expect(formatGridLabel(12.5, 'lon', 0.01)).toBe('12.50° E')
    expect(formatGridLabel(49.5, 'lat', 0.5)).toMatch(/^49\.5° N$/)
    expect(formatGridLabel(50, 'lat', 1)).toMatch(/^50(\.0)?° N$/)
  })

  it('REQ-PRINTMAP-2 scaleBar picks the longest 1/2/5 length within 25% of the width, in metric', () => {
    const km = scaleBar(EQUATOR, 1000, 'metric')
    expect(km.label).toBe('20 km')
    expect(km.px).toBeCloseTo(179.7, -1)
    const m = scaleBar({ west: -0.01, south: -0.01, east: 0.01, north: 0.01 }, 1000, 'metric')
    expect(m.label).toBe('500 m')
    expect(m.px).toBeCloseTo(224.6, -1)
  })

  it('REQ-PRINTMAP-2 scaleBar uses feet and miles in imperial', () => {
    const mi = scaleBar(EQUATOR, 1000, 'imperial')
    expect(mi.label).toBe('10 mi')
    expect(mi.px).toBeCloseTo(144.6, -1)
    const ft = scaleBar({ west: -0.01, south: -0.01, east: 0.01, north: 0.01 }, 1000, 'imperial')
    expect(ft.label).toBe('1000 ft')
    expect(ft.px).toBeCloseTo(136.9, -1)
  })

  it('REQ-PRINTMAP-2 scaleBar shrinks the metres per pixel scale with latitude (same degrees, shorter ground at 60 N)', () => {
    const north = scaleBar({ west: -0.5, south: 59.5, east: 0.5, north: 60.5 }, 1000, 'metric')
    expect(north.label).toBe('10 km')
    expect(north.px).toBeCloseTo(179.7, -1)
  })

  it('REQ-PRINTMAP-2 projectX is linear and projectY is Web Mercator, both from the top left', () => {
    const b = { west: -87, south: 40, east: -86, north: 60 }
    expect(projectX(-87, b, 800)).toBeCloseTo(0, 6)
    expect(projectX(-86.5, b, 800)).toBeCloseTo(400, 6)
    expect(projectX(-86, b, 800)).toBeCloseTo(800, 6)
    expect(projectY(60, b, 1000)).toBeCloseTo(0, 6)
    expect(projectY(40, b, 1000)).toBeCloseTo(1000, 6)
    expect(projectY(50, b, 1000)).toBeCloseTo(552.79, 1)
  })
})

describe('REQ-PRINTMAP-4 route table', () => {
  it('REQ-PRINTMAP-4 routeTable has a row per waypoint with coordinates, leg distances and a Total row (metric)', () => {
    const rows = routeTable(ROUTE, 'metric')
    expect(rows).toHaveLength(4)
    expect(rows[0]).toBe('1. 49.80000, -86.50000')
    expect(rows[1]).toContain('2. 49.90000, -86.50000')
    expect(rows[1]).toContain('11.1 km')
    expect(rows[2]).toContain('3. 50.00000, -86.50000')
    expect(rows[2]).toContain('11.1 km')
    expect(rows[3]).toMatch(/^Total/)
    expect(rows[3]).toContain('22.2 km')
  })

  it('REQ-PRINTMAP-4 routeTable uses miles in imperial', () => {
    const rows = routeTable(ROUTE, 'imperial')
    expect(rows[1]).toContain('6.9 mi')
    expect(rows[3]).toContain('13.8 mi')
  })
})

describe('REQ-PRINTMAP-2/4/5 the map sheet', () => {
  const options = { units: 'metric' as const, date: '2027-01-20', greyscale: false }

  it('REQ-PRINTMAP-2 mapSheetHtml shows the image, a grid with labels, north arrow, scale bar, date and attribution', () => {
    const html = mapSheetHtml(MAP, options)
    expect(html).toContain(`<img`)
    expect(html).toContain(`src="${PNG}"`)
    expect(html).toContain('<svg')
    expect(html).toMatch(/\d+\.\d+° N/)
    expect(html).toMatch(/\d+\.\d+° W/)
    expect(html).toContain(scaleBar(MAP.bounds, MAP.width, 'metric').label)
    expect(html).toMatch(/north|>N</i)
    expect(html).toContain('2027-01-20')
    expect(html).toContain('Map from the offline map files. © OpenStreetMap contributors.')
  })

  it('REQ-PRINTMAP-2 mapSheetHtml draws the scale bar in the chosen units', () => {
    expect(mapSheetHtml(MAP, { ...options, units: 'imperial' })).toMatch(/\d+ (ft|mi)/)
  })

  it('REQ-PRINTMAP-1 mapSheetHtml makes the image greyscale only when asked', () => {
    expect(mapSheetHtml(MAP, { ...options, greyscale: true })).toContain('grayscale(1)')
    expect(mapSheetHtml(MAP, options)).not.toContain('grayscale')
  })

  it('REQ-PRINTMAP-2 mapSheetHtml escapes the title and loads nothing remote', () => {
    const html = mapSheetHtml(MAP, { ...options, title: '<script>alert(1)</script>' })
    expect(html).not.toContain('<script>')
    expect(html).not.toMatch(/(src|href)="https?:/)
  })

  it('REQ-PRINTMAP-4 mapSheetHtml lists the route waypoints and total under the map, and nothing when there is no route', () => {
    const withRoute = mapSheetHtml(MAP, { ...options, route: ROUTE })
    for (const row of routeTable(ROUTE, 'metric')) expect(withRoute).toContain(row)
    expect(mapSheetHtml(MAP, options)).not.toContain('Total')
  })

  it('REQ-PRINTMAP-5 mapSheetHtml for "missing" is the one line and no image', () => {
    const html = mapSheetHtml('missing', options)
    expect(html).toContain('No installed map covers this area, so the map is left out.')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<svg')
  })
})

describe('REQ-PRINTMAP-2/3 parsePrintedMap at the IPC boundary', () => {
  it('REQ-PRINTMAP-3 accepts a valid map, passes "missing" through and treats undefined/null as no map', () => {
    expect(parsePrintedMap(MAP)).toEqual(MAP)
    expect(parsePrintedMap('missing')).toBe('missing')
    expect(parsePrintedMap(undefined)).toBeNull()
    expect(parsePrintedMap(null)).toBeNull()
  })

  it('REQ-PRINTMAP-3 refuses an image that is not a base64 PNG data URL', () => {
    for (const image of ['https://example.com/a.png', 'http://127.0.0.1/a.png', 'data:image/jpeg;base64,AAAA', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,AA"onerror="x', 'data:image/png;base64,', 'file:///etc/passwd']) {
      expect(() => parsePrintedMap({ ...MAP, image }), image).toThrow()
    }
  })

  it('REQ-PRINTMAP-3 refuses an image over 25 MB', () => {
    expect(() => parsePrintedMap({ ...MAP, image: `data:image/png;base64,${'A'.repeat(25 * 1024 * 1024 + 1)}` })).toThrow()
  })

  it('REQ-PRINTMAP-3 refuses bad bounds', () => {
    for (const bounds of [
      { ...MAP.bounds, west: -86.4 },
      { ...MAP.bounds, south: 49.85 },
      { ...MAP.bounds, north: 91 },
      { ...MAP.bounds, south: -91 },
      { ...MAP.bounds, east: 181 },
      { ...MAP.bounds, west: -181 },
      { ...MAP.bounds, west: Number.NaN },
      { ...MAP.bounds, east: Infinity },
    ]) expect(() => parsePrintedMap({ ...MAP, bounds }), JSON.stringify(bounds)).toThrow()
  })

  it('REQ-PRINTMAP-3 refuses a width or height that is not a positive integer up to 4000', () => {
    for (const size of [{ width: 0 }, { width: -5 }, { width: 4001 }, { width: 10.5 }, { height: 0 }, { height: 4001 }, { height: 1.5 }]) {
      expect(() => parsePrintedMap({ ...MAP, ...size }), JSON.stringify(size)).toThrow()
    }
    expect(parsePrintedMap({ ...MAP, width: 4000, height: 1 })).toMatchObject({ width: 4000, height: 1 })
  })

  it('REQ-PRINTMAP-3 refuses input that is not a map object', () => {
    for (const input of [42, 'nope', [], {}, { image: PNG }]) expect(() => parsePrintedMap(input)).toThrow()
  })
})

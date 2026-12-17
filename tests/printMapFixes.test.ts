import { describe, expect, it } from 'vitest'
import type { MapRegionStatus } from '../src/shared/types'
import { isWithinMetres, printCovered, printTitle, type Bounds } from '../src/shared/printMapGeometry'
import { visibleGrid, GRID_EDGE_PX } from '../src/shared/printMapSheet'
import { MAP } from './fixtures/printMapFixtures'

const region = (over: Partial<MapRegionStatus>): MapRegionStatus => ({ id: 'r', name: 'R', bbox: [-90, 46, -80, 52], maxzoom: 14, overview: false, installed: true, bytes: null, ...over })
const SMALL: Bounds = { west: -86.6, south: 49.75, east: -86.4, north: 49.85 }
const WIDE: Bounds = { west: -95, south: 42, east: -75, north: 55 }
const OVERVIEW = region({ id: 'overview', overview: true, bbox: [-180, -90, 180, 90] })

describe('REQ-PRINTMAP-5 a detail map must cover a small printout', () => {
  it('REQ-PRINTMAP-5 an overview alone does not give a small area a map', () => {
    expect(printCovered(SMALL, [OVERVIEW])).toBe(false)
  })

  it('REQ-PRINTMAP-5 an installed detail map that contains the centre gives the map', () => {
    expect(printCovered(SMALL, [region({})])).toBe(true)
  })

  it('REQ-PRINTMAP-5 a detail map that misses the centre does not, and an uninstalled one does not', () => {
    expect(printCovered(SMALL, [region({ bbox: [-86.45, 46, -80, 52] })])).toBe(false)
    expect(printCovered(SMALL, [region({ installed: false })])).toBe(false)
  })

  it('REQ-PRINTMAP-5 for a wide area the overview counts', () => {
    expect(printCovered(WIDE, [OVERVIEW])).toBe(true)
  })
})

describe('REQ-PRINTMAP-1 a situation point beside a plan marker is the same place', () => {
  it('REQ-PRINTMAP-1 points about 44 m apart are near, points about 55 m apart are not', () => {
    expect(isWithinMetres([49.8, -86.5], [49.8004, -86.5], 50)).toBe(true)
    expect(isWithinMetres([49.8, -86.5], [49.8005, -86.5], 50)).toBe(false)
  })
})

describe('REQ-PRINTMAP-2 the print title', () => {
  it('REQ-PRINTMAP-2 trims the title, clamps it to 120 characters and falls back to "Map"', () => {
    expect(printTitle('  North loop  ')).toBe('North loop')
    expect(printTitle('x'.repeat(200))).toHaveLength(120)
    expect(printTitle('   ')).toBe('Map')
    expect(printTitle(undefined)).toBe('Map')
  })
})

describe('REQ-PRINTMAP-2 grid lines keep clear of the picture edges', () => {
  it('REQ-PRINTMAP-2 no drawn or labelled grid line lies within the edge clearance', () => {
    const grid = visibleGrid(MAP)
    for (const line of grid.lats) expect(line.at).toBeGreaterThanOrEqual(GRID_EDGE_PX)
    for (const line of grid.lats) expect(line.at).toBeLessThanOrEqual(MAP.height - GRID_EDGE_PX)
    for (const line of grid.lons) expect(line.at).toBeGreaterThanOrEqual(GRID_EDGE_PX)
    for (const line of grid.lons) expect(line.at).toBeLessThanOrEqual(MAP.width - GRID_EDGE_PX)
  })

  it('REQ-PRINTMAP-2 a picture too short for any clear latitude line draws none', () => {
    expect(visibleGrid({ ...MAP, height: 30 }).lats).toEqual([])
  })
})

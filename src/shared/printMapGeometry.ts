import type { Plan } from './plan'
import { legLengthsKm, type Waypoint } from './routes'
import type { MapRegionStatus } from './types'
import type { Units } from './units'

export interface Bounds {
  readonly west: number
  readonly south: number
  readonly east: number
  readonly north: number
}

/** A PNG of the map, the bounds it really shows, and its size in CSS pixels. */
export interface PrintedMap {
  readonly image: string
  readonly bounds: Bounds
  readonly width: number
  readonly height: number
}

export interface PrintRoute {
  readonly name: string
  readonly waypoints: readonly Waypoint[]
}

export interface MapPrintRequest {
  readonly map: PrintedMap | 'missing'
  readonly title?: string
  readonly route?: PrintRoute | null
  readonly landscape: boolean
}

export type LatLon = [number, number]

const METRES_PER_DEGREE = 111_320
const METRES_PER_KM = 1000
const METRES_PER_FOOT = 0.3048
const METRES_PER_MILE = 1609.344
const FEET_PER_MILE = 5280
const FRAME_PADDING = 0.15
const DEFAULT_MIN_SPAN_KM = 2
const MERCATOR_LIMIT = 85.0511
const LAT_LIMIT = 90
const LON_LIMIT = 180
const GRID_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5]
const MIN_GRID_LINES = 3
const MAX_GRID_LINES = 7
const GRID_ROUNDING_DIGITS = 10
const GRID_DECIMAL_SLACK = 1e-9
const NICE_MULTIPLES = [5, 2, 1]
const SCALE_SHARE = 0.25
const WIDE_SPAN_DEGREES = 3
const MAX_TITLE_CHARS = 120
const DEFAULT_TITLE = 'Map'
const METRES_PER_KM_FOR_NEAR = 1000

const clamp = (value: number, limit: number): number => Math.min(limit, Math.max(-limit, value))
const radians = (degrees: number): number => (degrees * Math.PI) / 180

/** The plan's situation (when it has both coordinates), every marker, and every line and area point, as [lat, lon]. */
export function planMapPoints(plan: Plan): LatLon[] {
  const { lat, lon } = plan.situation
  const situation: LatLon[] = lat !== null && lon !== null ? [[lat, lon]] : []
  const shapes = [...plan.map.lines, ...plan.map.areas].flatMap((shape) => shape.points.map(([pointLat, pointLon]): LatLon => [pointLat, pointLon]))
  return [...situation, ...plan.map.markers.map((marker): LatLon => [marker.lat, marker.lon]), ...shapes]
}

const padded = (low: number, high: number): number => ((high - low) / 2) * (1 + 2 * FRAME_PADDING)

/** The box around the points, padded by 15% on each side, and at least `minSpanKm` across in each direction. */
export function frameBounds(points: readonly LatLon[], minSpanKm = DEFAULT_MIN_SPAN_KM): Bounds | null {
  if (points.length === 0) return null
  const lats = points.map(([lat]) => lat)
  const lons = points.map(([, lon]) => lon)
  const south = Math.min(...lats)
  const north = Math.max(...lats)
  const west = Math.min(...lons)
  const east = Math.max(...lons)
  const centreLat = (south + north) / 2
  const centreLon = (west + east) / 2
  const minHalfLat = minSpanKm / 2 / (METRES_PER_DEGREE / METRES_PER_KM)
  const minHalfLon = minHalfLat / Math.cos(radians(centreLat))
  const halfLat = Math.max(padded(south, north), minHalfLat)
  const halfLon = Math.max(padded(west, east), minHalfLon)
  return {
    west: clamp(centreLon - halfLon, LON_LIMIT),
    south: clamp(centreLat - halfLat, LAT_LIMIT),
    east: clamp(centreLon + halfLon, LON_LIMIT),
    north: clamp(centreLat + halfLat, LAT_LIMIT),
  }
}

const centreIn = (bounds: Bounds, region: MapRegionStatus): boolean => {
  const lon = (bounds.west + bounds.east) / 2
  const lat = (bounds.south + bounds.north) / 2
  return region.installed && lon >= region.bbox[0] && lat >= region.bbox[1] && lon <= region.bbox[2] && lat <= region.bbox[3]
}

/** True when an installed region (the overview included) contains the centre of the bounds. */
export function isCovered(bounds: Bounds, regions: readonly MapRegionStatus[]): boolean {
  return regions.some((region) => centreIn(bounds, region))
}

/** Require the full viewport to fit the union of installed extents. For each
 * vertical strip, check that the available latitude intervals have no gaps. */
export function printCovered(b: Bounds, regions: readonly MapRegionStatus[]): boolean {
  if (!(b.west < b.east && b.south < b.north)) return false
  const wide = b.east-b.west > WIDE_SPAN_DEGREES || b.north-b.south > WIDE_SPAN_DEGREES
  const boxes=regions.filter(r=>r.installed&&(wide||!r.overview)).map(r=>r.bbox).sort((a,c)=>a[1]-c[1])
  const inside=boxes.flatMap(([west,,east])=>[west,east]).filter(x=>x>b.west&&x<b.east)
  const cuts=[b.west,...new Set(inside.sort((a,c)=>a-c)),b.east]
  return cuts.slice(1).every((right,i)=>{
    const left=cuts[i]!
    const top=boxes.reduce((y,[west,south,east,north])=>
      west<=left && east>=right && south<=y ? Math.max(y,north) : y,b.south)
    return top>=b.north
  })
}

/** Two points closer than the given distance, in metres. */
export function isWithinMetres(a: LatLon, b: LatLon, metres: number): boolean {
  const [km] = legLengthsKm([
    { lat: a[0], lon: a[1] },
    { lat: b[0], lon: b[1] },
  ])
  return km! * METRES_PER_KM_FOR_NEAR <= metres
}

/** The title sent with a print: trimmed, at most 120 characters, and "Map" when there is nothing to show. */
export function printTitle(name: string | null | undefined): string {
  return (name ?? '').trim().slice(0, MAX_TITLE_CHARS) || DEFAULT_TITLE
}

/** Multiples of the step that lie strictly inside the range, rounded so that the spacing is exact. */
function linesWithin(low: number, high: number, step: number): number[] {
  const first = Math.floor(low / step) - 1
  const last = Math.ceil(high / step) + 1
  const values: number[] = []
  for (let n = first; n <= last; n += 1) {
    const value = Number((n * step).toFixed(GRID_ROUNDING_DIGITS))
    if (value > low && value < high) values.push(value)
  }
  return values
}

/** The first nice step that gives between 3 and 7 lines on this axis; none when no step does. */
function gridAxis(low: number, high: number): { step: number; values: number[] } {
  for (const step of GRID_STEPS) {
    const values = linesWithin(low, high, step)
    if (values.length >= MIN_GRID_LINES && values.length <= MAX_GRID_LINES) return { step, values }
  }
  return { step: 0, values: [] }
}

export function gridLines(bounds: Bounds): { lats: number[]; lons: number[]; latStep: number; lonStep: number } {
  const lat = gridAxis(bounds.south, bounds.north)
  const lon = gridAxis(bounds.west, bounds.east)
  return { lats: lat.values, lons: lon.values, latStep: lat.step, lonStep: lon.step }
}

/** Degrees with N, S, E or W, with as many decimals as the grid step needs. */
export function formatGridLabel(value: number, axis: 'lat' | 'lon', step: number): string {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - GRID_DECIMAL_SLACK))
  const hemisphere = axis === 'lat' ? (value < 0 ? 'S' : 'N') : value < 0 ? 'W' : 'E'
  return `${Math.abs(value).toFixed(decimals)}° ${hemisphere}`
}

/** The largest 1, 2 or 5 times a power of ten that is not longer than the limit. */
function niceLength(limit: number): number {
  const power = 10 ** Math.floor(Math.log10(limit))
  return NICE_MULTIPLES.map((multiple) => multiple * power).find((length) => length <= limit) ?? power
}

function metricBar(maxMetres: number): { length: number; label: string } {
  if (maxMetres >= METRES_PER_KM) {
    const km = niceLength(maxMetres / METRES_PER_KM)
    return { length: km * METRES_PER_KM, label: `${km} km` }
  }
  const metres = niceLength(maxMetres)
  return { length: metres, label: `${metres} m` }
}

function imperialBar(maxMetres: number): { length: number; label: string } {
  const maxFeet = maxMetres / METRES_PER_FOOT
  if (maxFeet >= FEET_PER_MILE) {
    const miles = niceLength(maxFeet / FEET_PER_MILE)
    return { length: miles * METRES_PER_MILE, label: `${miles} mi` }
  }
  const feet = niceLength(maxFeet)
  return { length: feet * METRES_PER_FOOT, label: `${feet} ft` }
}

/** A bar no longer than a quarter of the width, at the scale of the centre latitude. */
export function scaleBar(bounds: Bounds, widthPx: number, units: Units): { px: number; label: string } {
  const centreLat = (bounds.south + bounds.north) / 2
  const metresAcross = (bounds.east - bounds.west) * METRES_PER_DEGREE * Math.cos(radians(centreLat))
  const metresPerPixel = metresAcross / widthPx
  const bar = units === 'metric' ? metricBar(metresAcross * SCALE_SHARE) : imperialBar(metresAcross * SCALE_SHARE)
  return { px: bar.length / metresPerPixel, label: bar.label }
}

const mercatorY = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + radians(clamp(lat, MERCATOR_LIMIT)) / 2))

export function projectX(lon: number, bounds: Bounds, widthPx: number): number {
  return ((lon - bounds.west) / (bounds.east - bounds.west)) * widthPx
}

/** Web Mercator, so that grid lines of latitude sit where the map tiles put them. */
export function projectY(lat: number, bounds: Bounds, heightPx: number): number {
  const top = mercatorY(bounds.north)
  const bottom = mercatorY(bounds.south)
  return ((top - mercatorY(lat)) / (top - bottom)) * heightPx
}

export type Ring = readonly (readonly [number, number])[]
export type Polygon = readonly Ring[]

const EARTH_RADIUS_KM = 6371
const RAD = Math.PI / 180

/** Great-circle distance in kilometres. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a))
}

/** Ray casting: is the point inside the ring? Coordinates are [lon, lat]. */
function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!
    const [xj, yj] = ring[j]!
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Inside the outer ring and outside every hole. */
export const inPolygon = (lon: number, lat: number, polygon: Polygon): boolean =>
  polygon.length > 0 && inRing(lon, lat, polygon[0]!) && !polygon.slice(1).some((hole) => inRing(lon, lat, hole))

/** Distance from a point to a segment, in the units of the coordinates. */
function offLine(point: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length))
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy))
}

/** Douglas–Peucker: drops points that lie within `tolerance` of the line between their neighbours. */
export function simplifyRing(ring: Ring, tolerance: number): [number, number][] {
  if (ring.length <= 4) return ring.map(([x, y]) => [x, y])
  const keep = new Uint8Array(ring.length)
  keep[0] = 1
  keep[ring.length - 1] = 1
  const stack: [number, number][] = [[0, ring.length - 1]]
  while (stack.length > 0) {
    const [first, last] = stack.pop()!
    let farthest = -1
    let worst = tolerance
    for (let index = first + 1; index < last; index += 1) {
      const distance = offLine(ring[index]!, ring[first]!, ring[last]!)
      if (distance > worst) {
        worst = distance
        farthest = index
      }
    }
    if (farthest >= 0) {
      keep[farthest] = 1
      stack.push([first, farthest], [farthest, last])
    }
  }
  const kept = ring.filter((_, index) => keep[index] === 1).map(([x, y]): [number, number] => [x, y])
  // A ring needs four points to enclose anything; a sliver that collapses is kept as it was.
  return kept.length >= 4 ? kept : ring.map(([x, y]) => [x, y])
}

export interface Box {
  readonly west: number
  readonly south: number
  readonly east: number
  readonly north: number
}

export function boxOf(polygons: readonly Polygon[]): Box {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const polygon of polygons) {
    for (const [lon, lat] of polygon[0] ?? []) {
      if (lon < west) west = lon
      if (lon > east) east = lon
      if (lat < south) south = lat
      if (lat > north) north = lat
    }
  }
  return { west, south, east, north }
}

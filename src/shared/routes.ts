export interface Waypoint {
  readonly lat: number
  readonly lon: number
}

/** A route as the Map screen edits it: a new one has no id yet. */
export interface RouteDraft {
  readonly id: string | null
  readonly name: string
  readonly note: string
  readonly waypoints: readonly Waypoint[]
}

const EARTH_RADIUS_KM = 6371
const toRadians = (degrees: number): number => (degrees * Math.PI) / 180

/** Great-circle distance between two points, in km (haversine). */
function distanceKm(from: Waypoint, to: Waypoint): number {
  const dLat = toRadians(to.lat - from.lat)
  const dLon = toRadians(to.lon - from.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The length of each leg between consecutive waypoints, in km. */
export const legLengthsKm = (points: readonly Waypoint[]): number[] => points.slice(1).map((point, index) => distanceKm(points[index]!, point))

export const totalKm = (points: readonly Waypoint[]): number => legLengthsKm(points).reduce((sum, leg) => sum + leg, 0)

/** Inserts a waypoint so that it sits at `index`; the others move along. */
export const insertWaypoint = (points: readonly Waypoint[], index: number, point: Waypoint): Waypoint[] => [...points.slice(0, index), point, ...points.slice(index)]

export const moveWaypoint = (points: readonly Waypoint[], index: number, point: Waypoint): Waypoint[] => points.map((existing, at) => (at === index ? point : existing))

export const removeWaypoint = (points: readonly Waypoint[], index: number): Waypoint[] => points.filter((_, at) => at !== index)

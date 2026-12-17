import type { MapRegionStatus } from '../../../shared/types'

/** Something to draw on top of the map. */
export interface MapMarker {
  readonly lat: number
  readonly lon: number
  readonly label: string
  /** Picks the marker colour: a pin kind, or "result" for a search result or answer marker. */
  readonly kind?: string
  readonly id?: string
}

export interface MapShape {
  /** Latitude, longitude pairs. */
  readonly points: readonly (readonly [number, number])[]
  readonly label?: string
}

export interface MapFeatures {
  readonly markers: readonly MapMarker[]
  readonly lines: readonly MapShape[]
  readonly areas: readonly MapShape[]
}

export const NO_FEATURES: MapFeatures = { markers: [], lines: [], areas: [] }

export const MARKER_COLOURS: Record<string, string> = {
  home: '#2f7d4f',
  cache: '#9a6a00',
  water: '#2b6cb0',
  hazard: '#a8321f',
  searched: '#6b5b95',
  other: '#4a5568',
  result: '#b3402e',
  plan: '#1f2a24',
}

const inside = (lat: number, lon: number, bbox: readonly [number, number, number, number]): boolean => lon >= bbox[0] && lat >= bbox[1] && lon <= bbox[2] && lat <= bbox[3]

/** True when a detailed (province) map covering the point is installed. */
export const hasDetailAt = (lat: number, lon: number, regions: readonly MapRegionStatus[]): boolean =>
  regions.some((region) => region.installed && !region.overview && inside(lat, lon, region.bbox))

/** The provinces that would give detail at a point but are not installed. */
export const missingDetailAt = (lat: number, lon: number, regions: readonly MapRegionStatus[]): MapRegionStatus[] =>
  hasDetailAt(lat, lon, regions) ? [] : regions.filter((region) => !region.installed && !region.overview && inside(lat, lon, region.bbox))

/** Every coordinate of a set of features, as [lat, lon]. */
export const allPoints = (features: MapFeatures): [number, number][] => [
  ...features.markers.map((marker): [number, number] => [marker.lat, marker.lon]),
  ...[...features.lines, ...features.areas].flatMap((shape) => shape.points.map((point): [number, number] => [point[0], point[1]])),
]

/** Lines and areas as GeoJSON, with their coordinates turned from [lat, lon] to [lon, lat]. */
export const shapesGeoJson = (features: MapFeatures) => ({
  type: 'FeatureCollection' as const,
  features: [
    ...features.lines.map((line) => ({ type: 'Feature' as const, properties: { label: line.label ?? '' }, geometry: { type: 'LineString' as const, coordinates: line.points.map(([lat, lon]) => [lon, lat]) } })),
    ...features.areas.map((area) => ({ type: 'Feature' as const, properties: { label: area.label ?? '' }, geometry: { type: 'Polygon' as const, coordinates: [[...area.points, area.points[0]!].map(([lat, lon]) => [lon, lat])] } })),
  ],
})

import { FileSource } from '../../shared/mapArchive'
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { PMTiles } from 'pmtiles'
import { distanceKm } from '../../shared/climate/geometry'
import { distance, type Units } from '../../shared/units'
import type { Manifest, MapRegion } from '../../shared/manifest'
import { installedMaps, mapFile } from '../../shared/mapPacks'

export const NEARBY_KINDS = ['water', 'forest', 'buildings', 'roads', 'places'] as const
export type NearbyKind = (typeof NEARBY_KINDS)[number]

export interface NearbyFeature {
  readonly kind: NearbyKind
  /** What it is, in the map's words: lake, river, wood, building, major_road, school… */
  readonly type: string
  readonly name: string
  readonly distanceKm: number
  /** Compass direction from the point, or "here" when the point is inside it. */
  readonly direction: string
}

export interface NearbyResult {
  readonly lat: number
  readonly lon: number
  readonly radiusKm: number
  /** The map pack the features came from, and whether it has street-level detail. */
  readonly source: string
  readonly detailed: boolean
  readonly features: readonly NearbyFeature[]
  /** Buildings within the radius; individual buildings are not listed. */
  readonly buildingCount: number
}

const MAX_RADIUS_KM = 10
const MAX_TILES = 36
const PER_KIND = 6
const FOREST = new Set(['forest', 'wood', 'scrub'])
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']
const RAD = Math.PI / 180

const tileX = (lon: number, zoom: number): number => ((lon + 180) / 360) * 2 ** zoom
const tileY = (lat: number, zoom: number): number => ((1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2) * 2 ** zoom

function bearing(lat: number, lon: number, toLat: number, toLon: number): string {
  const y = Math.sin((toLon - lon) * RAD) * Math.cos(toLat * RAD)
  const x = Math.cos(lat * RAD) * Math.sin(toLat * RAD) - Math.sin(lat * RAD) * Math.cos(toLat * RAD) * Math.cos((toLon - lon) * RAD)
  return COMPASS[Math.round((((Math.atan2(y, x) / RAD) + 360) % 360) / 45) % 8]!
}

/** Ray casting on [lon, lat] rings. */
function insideRing(lon: number, lat: number, ring: readonly [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!
    const [xj, yj] = ring[j]!
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Nearest point of a feature to the position: distance, and where it lies. */
function nearest(feature: VectorTileFeature, x: number, y: number, zoom: number, lat: number, lon: number): { km: number; lat: number; lon: number; inside: boolean } {
  const geometry = feature.toGeoJSON(x, y, zoom).geometry
  const rings: [number, number][][] =
    geometry.type === 'Point' ? [[geometry.coordinates as [number, number]]]
    : geometry.type === 'MultiPoint' || geometry.type === 'LineString' ? [geometry.coordinates as [number, number][]]
    : geometry.type === 'MultiLineString' || geometry.type === 'Polygon' ? (geometry.coordinates as [number, number][][])
    : geometry.type === 'MultiPolygon' ? (geometry.coordinates as [number, number][][][]).flat()
    : []
  const polygon = geometry.type === 'Polygon' || geometry.type === 'MultiPolygon'
  if (polygon && rings.some((ring) => insideRing(lon, lat, ring))) return { km: 0, lat, lon, inside: true }
  let best = { km: Infinity, lat, lon, inside: false }
  for (const ring of rings) {
    for (const [pointLon, pointLat] of ring) {
      const km = distanceKm(lat, lon, pointLat, pointLon)
      if (km < best.km) best = { km, lat: pointLat, lon: pointLon, inside: false }
    }
  }
  return best
}

const classify = (layer: string, kind: string): { kind: NearbyKind; type: string } | null =>
  layer === 'water' && !['swimming_pool', 'fountain'].includes(kind) ? { kind: 'water', type: kind === 'water' ? 'water body' : kind }
  : layer === 'landuse' && FOREST.has(kind) ? { kind: 'forest', type: kind }
  : layer === 'buildings' && kind === 'building' ? { kind: 'buildings', type: 'building' }
  : layer === 'roads' ? { kind: 'roads', type: kind.replace('_', ' ') }
  : layer === 'places' || layer === 'pois' ? { kind: 'places', type: kind.replace('_', ' ') }
  : null

/** The installed map with the most detail at a point: a province pack if one covers it, else the overview. */
export async function bestRegionAt(dataDir: string, manifest: Manifest, lat: number, lon: number): Promise<MapRegion | null> {
  const installed = (await installedMaps(dataDir, manifest)).map((entry) => entry.region)
  const covers = (region: MapRegion): boolean => lon >= region.bbox[0] && lat >= region.bbox[1] && lon <= region.bbox[2] && lat <= region.bbox[3]
  return installed.find((region) => !region.overview && covers(region)) ?? installed.find((region) => region.overview && covers(region)) ?? null
}

/**
 * Lists what the installed map shows near a point: water, forest, buildings, roads and named
 * places, each with its distance and direction. Read from the map tiles on disk; no network.
 */
export async function nearbyFeatures(dataDir: string, manifest: Manifest, lat: number, lon: number, radiusInput = 2, kinds: readonly NearbyKind[] = NEARBY_KINDS): Promise<NearbyResult | null> {
  const region = await bestRegionAt(dataDir, manifest, lat, lon)
  if (!region) return null
  const radiusKm = Math.min(Math.max(radiusInput, 0.2), MAX_RADIUS_KM)
  const archive = new PMTiles(new FileSource(mapFile(dataDir, region.id)))
  const latSpan = radiusKm / 111.2
  const lonSpan = radiusKm / (111.2 * Math.max(Math.cos(lat * RAD), 0.05))

  // The most detailed zoom whose tiles covering the circle stay within a sensible number.
  let zoom = Math.min(region.maxzoom, 15)
  let range = { x0: 0, x1: 0, y0: 0, y1: 0 }
  for (; zoom >= 0; zoom -= 1) {
    range = { x0: Math.floor(tileX(lon - lonSpan, zoom)), x1: Math.floor(tileX(lon + lonSpan, zoom)), y0: Math.floor(tileY(lat + latSpan, zoom)), y1: Math.floor(tileY(lat - latSpan, zoom)) }
    if ((range.x1 - range.x0 + 1) * (range.y1 - range.y0 + 1) <= MAX_TILES) break
  }

  const found = new Map<string, NearbyFeature>()
  let buildingCount = 0
  for (let x = range.x0; x <= range.x1; x += 1) {
    for (let y = range.y0; y <= range.y1; y += 1) {
      const tile = await archive.getZxy(zoom, x, y)
      if (!tile) continue
      const layers = new VectorTile(new PbfReader(new Uint8Array(tile.data))).layers
      for (const [layerName, layer] of Object.entries(layers)) {
        for (let index = 0; index < layer.length; index += 1) {
          const feature = layer.feature(index)
          const entry = classify(layerName, String(feature.properties.kind ?? ''))
          if (!entry || !kinds.includes(entry.kind)) continue
          const name = String(feature.properties.name ?? feature.properties.ref ?? '')
          // Unnamed roads and places say nothing useful; unnamed water and forest still matter.
          if ((entry.kind === 'places' || entry.kind === 'roads') && name === '') continue
          const point = nearest(feature, x, y, zoom, lat, lon)
          if (point.km > radiusKm) continue
          if (entry.kind === 'buildings') {
            buildingCount += 1
            const closest = found.get('building')
            if (!closest || point.km < closest.distanceKm) found.set('building', { kind: 'buildings', type: 'nearest building', name: '', distanceKm: point.km, direction: point.inside ? 'here' : bearing(lat, lon, point.lat, point.lon) })
            continue
          }
          // The same river or road appears in many tiles and pieces: keep its closest approach.
          // Unnamed pieces of the same kind (the sea, a wood) are reported once, at their nearest.
          const key = `${entry.kind}|${entry.type}|${name}`
          const existing = found.get(key)
          if (!existing || point.km < existing.distanceKm) found.set(key, { ...entry, name, distanceKm: point.km, direction: point.inside ? 'here' : bearing(lat, lon, point.lat, point.lon) })
        }
      }
    }
  }

  const features = NEARBY_KINDS.flatMap((kind) =>
    [...found.values()]
      .filter((feature) => feature.kind === kind)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, PER_KIND)
      .map((feature) => ({ ...feature, distanceKm: Math.round(feature.distanceKm * 100) / 100 })),
  )
  return { lat, lon, radiusKm, source: region.name, detailed: !region.overview, features, buildingCount }
}

/** The result as a few lines of plain text for the model. */
export function describeNearby(result: NearbyResult, units: Units = 'metric'): string {
  const measure = (km: number): string => (units === 'metric' ? `${km} km` : distance(km, units))
  const line = (feature: NearbyFeature): string =>
    `${feature.name ? `${feature.name} (${feature.type})` : feature.type}: ${feature.direction === 'here' ? 'you are in or on it' : `${measure(feature.distanceKm)} ${feature.direction}`}`
  const section = (title: string, kind: NearbyKind, none: string): string => {
    const items = result.features.filter((feature) => feature.kind === kind)
    return `${title}: ${items.length > 0 ? items.map(line).join('; ') : none}`
  }
  return [
    `Within ${measure(result.radiusKm)} of ${result.lat.toFixed(4)}, ${result.lon.toFixed(4)}, from the ${result.source} map${result.detailed ? '' : ' (overview only: small features, buildings and minor roads are not on it; the detailed province map is not installed)'}:`,
    section('Water', 'water', 'none mapped'),
    section('Forest', 'forest', 'none mapped'),
    `Buildings: ${result.buildingCount > 0 ? `${result.buildingCount} within range; ${line(result.features.find((feature) => feature.kind === 'buildings')!)}` : 'none mapped'}`,
    section('Roads', 'roads', 'none mapped'),
    section('Named places', 'places', 'none mapped'),
    'The map can be out of date or incomplete, especially in remote areas; treat "none mapped" as unknown, not as absent.',
  ].join('\n')
}

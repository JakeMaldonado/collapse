import { Map as MapLibreMap } from 'maplibre-gl'
import type { Bounds, LatLon, PrintedMap } from '../../../shared/printMapGeometry'
import type { MapConfig } from '../../../shared/types'
import { MARKER_COLOURS, shapesGeoJson, type MapFeatures, type MapMarker } from './features'
import { buildStyle } from './style'
import { registerPmtiles } from './pmtiles'

/** Page sizes in CSS pixels: 96 per inch, so 7.5 x 7 in portrait and 10 x 7 in landscape. */
export const PORTRAIT_PAGE = { widthPx: 720, heightPx: 672 } as const
export const LANDSCAPE_PAGE = { widthPx: 960, heightPx: 672 } as const

const PIXEL_RATIO = 2
const RENDER_TIMEOUT_MS = 20_000
const OFF_SCREEN_LEFT_PX = -10_000
const SHAPE_COLOUR = '#b3402e'
const PRINT_SHAPES = 'print-shapes'
const PRINT_POINTS = 'print-points'
const ROUTE_NUMBER_COLOUR = '#1f2a24'

export interface RenderOptions {
  readonly config: MapConfig
  readonly bounds: Bounds
  readonly features: MapFeatures
  /** A route's waypoints in order: each is drawn as a numbered dot, matching the route table. */
  readonly numbered?: readonly LatLon[]
  readonly widthPx: number
  readonly heightPx: number
}

interface LabelPoint {
  readonly lat: number
  readonly lon: number
  readonly label: string
  readonly colour: string
  readonly dot: boolean
}

const centre = (points: readonly (readonly [number, number])[]): [number, number] => {
  const lat = points.reduce((sum, point) => sum + point[0], 0) / points.length
  const lon = points.reduce((sum, point) => sum + point[1], 0) / points.length
  return [lat, lon]
}
/** Halfway along the middle leg, so the label does not sit on a numbered waypoint. */
const middleOfLine = (points: readonly (readonly [number, number])[]): [number, number] => {
  const leg = Math.max(0, Math.floor((points.length - 2) / 2))
  return centre(points.slice(leg, leg + 2))
}
const labelOf = (point: [number, number], label: string, colour: string, dot: boolean): LabelPoint => ({ lat: point[0], lon: point[1], label, colour, dot })

const markerPoint = (marker: MapMarker): LabelPoint => labelOf([marker.lat, marker.lon], marker.label, MARKER_COLOURS[marker.kind ?? 'result'] ?? SHAPE_COLOUR, true)

/** Markers are dots with their labels; lines are labelled at their middle, areas at their centre. */
function labelPoints(options: RenderOptions): LabelPoint[] {
  const { features } = options
  const lines = features.lines.filter((line) => line.label).map((line) => labelOf(middleOfLine(line.points), line.label!, SHAPE_COLOUR, false))
  const areas = features.areas.filter((area) => area.label).map((area) => labelOf(centre(area.points), area.label!, SHAPE_COLOUR, false))
  const numbers = (options.numbered ?? []).map(([lat, lon], index) => labelOf([lat, lon], String(index + 1), ROUTE_NUMBER_COLOUR, true))
  return [...features.markers.map(markerPoint), ...lines, ...areas, ...numbers]
}

function pointsGeoJson(options: RenderOptions) {
  return {
    type: 'FeatureCollection' as const,
    features: labelPoints(options).map((point) => ({
      type: 'Feature' as const,
      properties: { label: point.label, colour: point.colour, dot: point.dot },
      geometry: { type: 'Point' as const, coordinates: [point.lon, point.lat] },
    })),
  }
}

/** Drawn with plain layers, not DOM markers, so that the picture carries them. */
function addPrintLayers(map: MapLibreMap, options: RenderOptions): void {
  map.addSource(PRINT_SHAPES, { type: 'geojson', data: shapesGeoJson(options.features) })
  map.addLayer({ id: `${PRINT_SHAPES}-fill`, type: 'fill', source: PRINT_SHAPES, filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': SHAPE_COLOUR, 'fill-opacity': 0.18 } })
  map.addLayer({ id: `${PRINT_SHAPES}-line`, type: 'line', source: PRINT_SHAPES, paint: { 'line-color': SHAPE_COLOUR, 'line-width': 3 } })
  map.addSource(PRINT_POINTS, { type: 'geojson', data: pointsGeoJson(options) })
  map.addLayer({ id: 'print-dots', type: 'circle', source: PRINT_POINTS, filter: ['==', ['get', 'dot'], true], paint: { 'circle-radius': 7, 'circle-color': ['get', 'colour'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } })
  map.addLayer({
    id: 'print-labels',
    type: 'symbol',
    source: PRINT_POINTS,
    layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Medium'], 'text-size': 13, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-allow-overlap': true },
    paint: { 'text-color': '#1c211e', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  })
}

/** Resolves once the map has drawn its tiles and layers; null when it does not finish in time. */
function drawnWithin(map: MapLibreMap, options: RenderOptions): Promise<boolean> {
  const drawn = new Promise<boolean>((resolve) => {
    map.once('error', () => resolve(false))
    map.once('load', () => {
      addPrintLayers(map, options)
      map.once('idle', () => resolve(true))
    })
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), RENDER_TIMEOUT_MS)
  })
  return Promise.race([drawn, timeout]).finally(() => clearTimeout(timer))
}

function captureOf(map: MapLibreMap, options: RenderOptions): PrintedMap {
  const box = map.getBounds()
  return {
    image: map.getCanvas().toDataURL('image/png'),
    bounds: { west: box.getWest(), south: box.getSouth(), east: box.getEast(), north: box.getNorth() },
    width: options.widthPx,
    height: options.heightPx,
  }
}

/** Draws the map off screen at the page size and returns it as a PNG, or null when it cannot be drawn. */
export async function renderMapImage(options: RenderOptions): Promise<PrintedMap | null> {
  registerPmtiles()
  const container = document.createElement('div')
  container.style.cssText = `position:fixed;left:${OFF_SCREEN_LEFT_PX}px;top:0;width:${options.widthPx}px;height:${options.heightPx}px`
  document.body.append(container)
  let map: MapLibreMap | null = null
  try {
    map = new MapLibreMap({
      container,
      style: buildStyle(options.config, false),
      bounds: [
        [options.bounds.west, options.bounds.south],
        [options.bounds.east, options.bounds.north],
      ],
      fitBoundsOptions: { padding: 0 },
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      pixelRatio: PIXEL_RATIO,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    })
    const finished = await drawnWithin(map, options)
    return finished ? captureOf(map, options) : null
  } catch (error) {
    console.warn(`The map could not be drawn for printing: ${(error as Error).message}`)
    return null
  } finally {
    map?.remove()
    container.remove()
  }
}

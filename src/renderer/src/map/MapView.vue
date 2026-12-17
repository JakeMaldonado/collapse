<script setup lang="ts">
import { LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, ScaleControl, type GeoJSONSource } from 'maplibre-gl'
import { units } from '../units'
import 'maplibre-gl/dist/maplibre-gl.css'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Bounds } from '../../../shared/printMapGeometry'
import type { MapConfig } from '../../../shared/types'
import { allPoints, MARKER_COLOURS, shapesGeoJson, type MapFeatures, type MapMarker } from './features'
import { registerPmtiles } from './pmtiles'
import { buildStyle } from './style'

const CANADA_CENTRE: [number, number] = [-96, 60]
const CANADA_ZOOM = 2.6
const FOCUS_ZOOM = 12
const SHAPES = 'lbc-shapes'

// Vue makes a missing boolean prop false, so the default has to be set here, not with `??`.
const props = withDefaults(defineProps<{
  config: MapConfig
  features: MapFeatures
  /** Where to look: a point, or nothing to frame the features (or all of Canada). */
  focus?: { lat: number; lon: number; zoom?: number } | null
  interactive?: boolean
  /** Overlay layers to draw, by id, from the ones the config offers. */
  overlays?: readonly string[]
  /** Points to frame: one point is centred on, two or more are all shown. */
  fit?: readonly (readonly [number, number])[] | null
  /** A route's waypoints, [lat, lon] in order, drawn as numbered markers that can be dragged. */
  editableLine?: readonly (readonly [number, number])[] | null
}>(), { interactive: true })
const emit = defineEmits<{ pick: [lat: number, lon: number]; marker: [marker: MapMarker]; failed: [message: string]; 'waypoint-moved': [index: number, lat: number, lon: number] }>()

const container = ref<HTMLElement | null>(null)
let map: MapLibreMap | null = null
let markers: Marker[] = []
let waypointMarkers: Marker[] = []
let resizeObserver: ResizeObserver | null = null
let scale: ScaleControl | null = null

// One reader of PMTiles archives is shared by every map on screen.
registerPmtiles()

const isDark = (): boolean => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false

function addShapeLayers(): void {
  if (!map || map.getSource(SHAPES)) return
  map.addSource(SHAPES, { type: 'geojson', data: shapesGeoJson(props.features) })
  map.addLayer({ id: `${SHAPES}-fill`, type: 'fill', source: SHAPES, filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': '#b3402e', 'fill-opacity': 0.18 } })
  map.addLayer({ id: `${SHAPES}-line`, type: 'line', source: SHAPES, paint: { 'line-color': '#b3402e', 'line-width': 3 } })
}

const ZONE_COLOURS = ['#7fb069', '#e6aa68', '#5b8e7d', '#bc4b51', '#8cb369', '#f4a259', '#5e60ce', '#48bfe3', '#b5838d', '#6d597a', '#e9c46a', '#2a9d8f', '#e76f51', '#90be6d', '#577590']

/** Adds or removes the climate overlays so the map shows exactly the ones asked for. */
function drawOverlays(): void {
  if (!map) return
  const wanted = new Set(props.overlays ?? [])
  for (const overlay of props.config.overlays) {
    const source = `overlay-${overlay.id}`
    const layerIds = [`${source}-fill`, `${source}-line`, `${source}-point`, `${source}-label`]
    if (!wanted.has(overlay.id)) {
      for (const id of layerIds) if (map.getLayer(id)) map.removeLayer(id)
      if (map.getSource(source)) map.removeSource(source)
      continue
    }
    if (map.getSource(source)) continue
    map.addSource(source, { type: 'geojson', data: overlay.url })
    const label = { 'text-field': ['get', 'name'] as ['get', string], 'text-font': ['Noto Sans Medium'], 'text-size': 12 }
    const halo = { 'text-color': '#1c211e', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 }
    if (overlay.id === 'ecozones') {
      // Each zone gets a steady colour from its name, so the same zone looks the same every time.
      const colour = ['to-color', ['at', ['%', ['length', ['get', 'name']], ZONE_COLOURS.length], ['literal', ZONE_COLOURS]]]
      map.addLayer({ id: `${source}-fill`, type: 'fill', source, paint: { 'fill-color': colour as never, 'fill-opacity': 0.28 } }, SHAPES_ANCHOR())
      map.addLayer({ id: `${source}-line`, type: 'line', source, paint: { 'line-color': '#3d4a41', 'line-width': 1, 'line-opacity': 0.6 } })
      map.addLayer({ id: `${source}-label`, type: 'symbol', source, layout: { ...label, 'text-size': 13, 'symbol-placement': 'point' as const }, paint: halo })
    } else {
      map.addLayer({ id: `${source}-point`, type: 'circle', source, paint: { 'circle-radius': 4, 'circle-color': '#2b6cb0', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } })
      map.addLayer({ id: `${source}-label`, type: 'symbol', source, minzoom: 5, layout: { ...label, 'text-offset': [0, 1.1] as [number, number], 'text-anchor': 'top' as const }, paint: halo })
    }
  }
}
/** Overlay fills go beneath the drawn shapes when those exist. */
const SHAPES_ANCHOR = (): string | undefined => (map?.getLayer(`${SHAPES}-fill`) ? `${SHAPES}-fill` : undefined)

function drawFeatures(): void {
  if (!map) return
  for (const marker of markers) marker.remove()
  markers = props.features.markers.map((feature) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'lbc-marker'
    element.dataset.marker = feature.label
    element.style.setProperty('--marker', MARKER_COLOURS[feature.kind ?? 'result'] ?? MARKER_COLOURS.result!)
    const label = document.createElement('span')
    label.textContent = feature.label
    element.append(label)
    element.addEventListener('click', (event) => {
      event.stopPropagation()
      emit('marker', feature)
    })
    return new Marker({ element, anchor: 'bottom' }).setLngLat([feature.lon, feature.lat]).addTo(map!)
  })
  ;(map.getSource(SHAPES) as GeoJSONSource | undefined)?.setData(shapesGeoJson(props.features))
}

/** Shows the points: one is centred on, several are all framed. */
function fitPoints(points: readonly (readonly [number, number])[], animate: boolean): void {
  if (!map || points.length === 0) return
  if (points.length === 1) return void map.jumpTo({ center: [points[0]![1], points[0]![0]], zoom: FOCUS_ZOOM })
  const bounds = points.reduce((box, [lat, lon]) => box.extend([lon, lat]), new LngLatBounds())
  map.fitBounds(bounds, { padding: 60, maxZoom: 14, animate })
}

function frame(animate: boolean): void {
  if (!map) return
  if (props.focus) {
    map.jumpTo({ center: [props.focus.lon, props.focus.lat], zoom: props.focus.zoom ?? FOCUS_ZOOM })
    return
  }
  const points = allPoints(props.features)
  if (points.length === 0) return void map.jumpTo({ center: CANADA_CENTRE, zoom: CANADA_ZOOM })
  fitPoints(points, animate)
}

function drawEditable(): void {
  if (!map) return
  for (const marker of waypointMarkers) marker.remove()
  waypointMarkers = (props.editableLine ?? []).map(([lat, lon], index) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'lbc-waypoint'
    element.dataset.waypoint = String(index + 1)
    element.textContent = String(index + 1)
    // A click on a waypoint is not a click on the map: it must not start a new pin.
    element.addEventListener('click', (event) => event.stopPropagation())
    const marker = new Marker({ element, draggable: true }).setLngLat([lon, lat]).addTo(map!)
    marker.on('dragend', () => {
      const at = marker.getLngLat()
      emit('waypoint-moved', index, at.lat, at.lng)
    })
    return marker
  })
}

watch(units, (next) => scale?.setUnit(next))

onMounted(() => {
  if (!container.value) return
  try {
    map = new MapLibreMap({
      container: container.value,
      style: buildStyle(props.config, isDark()),
      center: CANADA_CENTRE,
      zoom: CANADA_ZOOM,
      maxZoom: 18,
      interactive: props.interactive,
      attributionControl: { compact: true },
    })
  } catch (error) {
    // Usually: this computer cannot draw the map (no WebGL).
    emit('failed', (error as Error).message)
    return
  }
  const created = map
  if (props.interactive) created.addControl(new NavigationControl({ showCompass: false }), 'bottom-right')
  scale = new ScaleControl({ unit: units.value })
  created.addControl(scale, 'bottom-left')
  created.on('load', () => {
    addShapeLayers()
    drawOverlays()
    drawFeatures()
    drawEditable()
    frame(false)
  })
  created.on('click', (event) => emit('pick', event.lngLat.lat, event.lngLat.lng))
  // The map measures its box once when created; follow the box when the layout settles or changes.
  resizeObserver = new ResizeObserver(() => map?.resize())
  resizeObserver.observe(container.value)
})

watch(() => props.features, drawFeatures, { deep: true })
watch(() => props.focus, () => frame(true), { deep: true })
watch(() => props.fit, (points) => fitPoints(points ?? [], true))
watch(() => props.editableLine, drawEditable, { deep: true })
watch(() => (props.overlays ?? []).join(','), drawOverlays)
/** Rebuilds the style in place, keeping the view and everything drawn on it. */
function restyle(): void {
  if (!map) return
  map.once('styledata', () => {
    addShapeLayers()
    drawOverlays()
    drawFeatures()
  })
  map.setStyle(buildStyle(props.config, isDark()))
}
// A map pack was added or removed.
watch(() => props.config.regions.filter((region) => region.installed).map((region) => region.id).join(','), restyle)
// macOS switched between light and dark while the map is open.
const colourScheme = window.matchMedia?.('(prefers-color-scheme: dark)')
colourScheme?.addEventListener('change', restyle)

onBeforeUnmount(() => {
  colourScheme?.removeEventListener('change', restyle)
  resizeObserver?.disconnect()
  for (const marker of [...markers, ...waypointMarkers]) marker.remove()
  map?.remove()
  map = null
})

/** The area on screen, for printing it. */
const currentBounds = (): Bounds | null => {
  if (!map) return null
  const box = map.getBounds()
  return { west: box.getWest(), south: box.getSouth(), east: box.getEast(), north: box.getNorth() }
}
const currentSize = (): { width: number; height: number } => ({ width: container.value?.clientWidth ?? 0, height: container.value?.clientHeight ?? 0 })

defineExpose({ flyTo: (lat: number, lon: number, zoom = FOCUS_ZOOM) => map?.flyTo({ center: [lon, lat], zoom }), getZoom: () => map?.getZoom() ?? 0, getBounds: currentBounds, getSize: currentSize })
</script>

<template>
  <div ref="container" class="map-view" data-map-view></div>
</template>

<style>
.map-view { width: 100%; height: 100%; }
.lbc-marker { --marker: var(--accent); border: 0; background: none; padding: 0; cursor: pointer; display: flex; flex-direction: column; align-items: center; }
.lbc-marker::after { content: ''; width: 14px; height: 14px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); background: var(--marker); border: 2px solid var(--panel); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4); margin-top: 3px; }
.lbc-waypoint { border: 2px solid var(--panel); border-radius: 50%; width: 22px; height: 22px; padding: 0; background: var(--text); color: var(--bg); font: 700 11px/1 -apple-system, system-ui, sans-serif; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4); cursor: grab; }
.lbc-marker span { font: 600 var(--text-xs)/1.2 -apple-system, system-ui, sans-serif; color: var(--text); background: color-mix(in srgb, var(--panel) 92%, transparent); border: 1px solid var(--line-strong); padding: 2px 7px; border-radius: var(--radius-s); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25); white-space: nowrap; max-width: 200px; overflow: hidden; text-overflow: ellipsis; }
</style>

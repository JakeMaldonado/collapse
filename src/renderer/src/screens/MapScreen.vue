<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useLocalDraft } from '../localDraft'
import { formatCoordinates, parseCoordinates } from '../../../shared/coordinates'
import { linkedPin } from '../../../shared/inventoryLocations'
import { unavailableReason } from '../../../shared/inventoryAllocation'
import type { InventoryItem } from '../../../shared/inventory'
import type { PlanSummary } from '../../../shared/plan'
import { insertWaypoint, moveWaypoint, removeWaypoint, type RouteDraft, type Waypoint } from '../../../shared/routes'
import { PIN_KINDS, type MapConfig, type MapRegionStatus, type Pin, type PinKind, type PlaceResult, type Route } from '../../../shared/types'
import { askDraft } from '../askStore'
import { gb } from '../format'
import { missingDetailAt, type MapFeatures, type MapMarker, type MapShape } from '../map/features'
import MapView from '../map/MapView.vue'
import { mapRequest } from '../map/request'
import RoutesPanel from '../map/RoutesPanel.vue'
import { goTo } from '../nav'
import { planToOpen } from '../planNav'
import { printViewMap } from '../map/printViewMap'

const SEARCH_DELAY_MS = 200
const KIND_LABEL: Record<PinKind, string> = { home: 'Home', cache: 'Cache', water: 'Water', hazard: 'Hazard', searched: 'Searched place', other: 'Other' }

const config = ref<MapConfig | null>(null)
const mapView = ref<InstanceType<typeof MapView> | null>(null)
const problem = ref<string | null>(null)
const pins = ref<Pin[]>([])
const query = ref('')
const results = ref<(PlaceResult & { note?: string })[]>([])
const focus = ref<{ lat: number; lon: number; zoom?: number } | null>(null)
const picked = ref<{ lat: number; lon: number; label: string } | null>(null)
const panel = ref<'pins' | 'maps' | 'layers' | 'routes' | null>(null)
const activeOverlays = ref<string[]>([])
const plans = ref<PlanSummary[]>([])
const inventory = ref<InventoryItem[]>([])
/** Layers of the person's own things, which can be switched on and off. */
const ownLayers = reactive({ plans: true, supplies: true })
const routes = ref<Route[]>([])
/** The route being drawn (no id yet) or shown and edited (with the id of a saved route). */
const draft = ref<RouteDraft | null>(null)
const routeDraft=useLocalDraft('route')
const routeBusy=ref(false)
const routePending=computed(()=>routeDraft.pending.value||routeBusy.value)
/** Points the map should frame, set when a saved route is chosen. */
const fit = ref<[number, number][] | null>(null)
const pinForm = reactive({ open: false, id: null as string | null, name: '', kind: 'other' as PinKind, note: '' })
/** Latest progress line, or failure, per region being downloaded. */
const downloads = reactive<Record<string, { line: string; failed: boolean }>>({})
let timer: ReturnType<typeof setTimeout> | undefined
let stopListening: (() => void) | null = null

const extra = computed(() => mapRequest.value?.features ?? null)
const toPair = (point: Waypoint): [number, number] => [point.lat, point.lon]
/** The route on screen is one line, once it has two waypoints. */
const routeLines = computed<MapShape[]>(() => (draft.value && draft.value.waypoints.length >= 2 ? [{ points: draft.value.waypoints.map(toPair) }] : []))
const editableLine = computed(() => (draft.value ? draft.value.waypoints.map(toPair) : null))
const features = computed<MapFeatures>(() => ({
  markers: [
    ...(config.value?.home ? [{ lat: config.value.home.lat, lon: config.value.home.lon, label: `Home: ${config.value.home.name}`, kind: 'home' }] : []),
    ...pins.value.map((pin): MapMarker => ({ lat: pin.lat, lon: pin.lon, label: supplyLabel(pin), kind: pin.kind, id: pin.id })),
    ...(ownLayers.plans ? plans.value.filter((plan) => plan.lat !== null && plan.lon !== null).map((plan): MapMarker => ({ lat: plan.lat!, lon: plan.lon!, label: `Plan: ${plan.title}`, kind: 'plan', id: plan.id })) : []),
    ...(extra.value?.markers ?? []),
    ...(picked.value ? [{ lat: picked.value.lat, lon: picked.value.lon, label: picked.value.label, kind: 'result' }] : []),
  ],
  lines: [...(extra.value?.lines ?? []), ...routeLines.value],
  areas: extra.value?.areas ?? [],
}))
/** Explicit links survive a rename. A free-text place has to identify exactly one pin. */
const lotsPerPin = computed(() => {
  const counts = new Map<string, number>()
  if (!ownLayers.supplies) return counts
  const today = new Date()
  for (const item of inventory.value) {
    if (unavailableReason(item, today)) continue
    const id = linkedPin(item.location, pins.value)
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
})
function supplyLabel(pin: Pin): string {
  const count = lotsPerPin.value.get(pin.id)
  return count ? `${pin.name} · ${count} lot${count === 1 ? '' : 's'}` : pin.name
}

const missingDetail = computed<MapRegionStatus[]>(() => (picked.value && config.value ? missingDetailAt(picked.value.lat, picked.value.lon, config.value.regions) : []))
/** The detailed maps, grouped by country. A region with no country is Canadian. */
const regionGroups = computed(() => {
  const detailed = config.value?.regions.filter((region) => !region.overview) ?? []
  return [
    { country: 'ca', title: 'Canada', regions: detailed.filter((region) => (region.country ?? 'ca') === 'ca') },
    { country: 'us', title: 'United States', regions: detailed.filter((region) => region.country === 'us') },
  ]
})
/** Once a US state is installed (the US overview alone does not count), typed longitudes without a sign are west in the US too. */
const usCovered = computed(() => config.value?.regions.some((region) => region.country === 'us' && !region.overview && region.installed) ?? false)
const hasAnyMap = computed(() => config.value?.regions.some((region) => region.installed) ?? false)

async function loadConfig(): Promise<void> {
  const result = await window.lbc.getMapConfig()
  if (result.ok) {
    config.value = result.value
    problem.value = null
  } else problem.value = result.reason
}
const unavailable = ref<string[]>([])
async function layer<T>(label:string,load:()=>Promise<T[]>):Promise<T[]>{
  try {return await load()} catch {
    unavailable.value=[...new Set([...unavailable.value,label])]
    return []
  }
}
const loadPins = async (): Promise<void> => void (pins.value = await layer('Pins',()=>window.lbc.listPins()))
const loadRoutes = async (): Promise<void> => void (routes.value = await layer('Routes',()=>window.lbc.listRoutes()))

async function search(): Promise<void> {
  const text = query.value.trim()
  if (text === '') return void (results.value = [])
  const coordinates = parseCoordinates(text, { us: usCovered.value })
  if (coordinates) {
    results.value = [{ name: formatCoordinates(coordinates.lat, coordinates.lon), kind: 'Coordinates', province: '', lat: coordinates.lat, lon: coordinates.lon, ...(coordinates.assumedWest ? { note: 'Longitude taken as west' } : {}) }]
    return
  }
  results.value = await window.lbc.searchPlaces(text)
}
watch(query, () => {
  clearTimeout(timer)
  timer = setTimeout(() => void search(), SEARCH_DELAY_MS)
})

function goToResult(result: PlaceResult): void {
  picked.value = { lat: result.lat, lon: result.lon, label: result.name }
  focus.value = { lat: result.lat, lon: result.lon, zoom: result.kind === 'Coordinates' ? 12 : 11 }
  results.value = []
  query.value = ''
}

function onPick(lat: number, lon: number): void {
  // Clicks add waypoints only while the Routes panel is open; otherwise they place pins as usual.
  if (draft.value?.id === null && panel.value === 'routes') return void patchDraft({ waypoints: [...draft.value.waypoints, { lat, lon }] })
  pinForm.open = false
  picked.value = { lat, lon, label: formatCoordinates(lat, lon) }
}

function onMarker(marker: MapMarker): void {
  if (marker.kind === 'plan' && marker.id) {
    planToOpen.value = marker.id
    return goTo('plans')
  }
  const pin = pins.value.find((candidate) => candidate.id === marker.id)
  picked.value = { lat: marker.lat, lon: marker.lon, label: marker.label }
  if (pin) Object.assign(pinForm, { open: true, id: pin.id, name: pin.name, kind: pin.kind, note: pin.note })
  else pinForm.open = false
}

const startPin = (): void => void Object.assign(pinForm, { open: true, id: null, name: '', kind: 'other', note: '' })

async function savePin(): Promise<void> {
  if (!picked.value) return
  const input = { name: pinForm.name, kind: pinForm.kind, note: pinForm.note, lat: picked.value.lat, lon: picked.value.lon }
  const result = pinForm.id ? await window.lbc.updatePin(pinForm.id, input) : await window.lbc.addPin(input)
  if (!result.ok) return void (problem.value = result.reason)
  problem.value = null
  pinForm.open = false
  picked.value = null
  await loadPins()
}

async function deletePin(): Promise<void> {
  if (!pinForm.id) return
  if (!window.confirm('Delete this pin? It can also disappear from paired Macs.')) return
  const result=await window.lbc.removePin(pinForm.id)
  if (!result.ok) return void (problem.value=result.reason)
  pinForm.open = false
  picked.value = null
  await loadPins()
}

function patchDraft(patch: Partial<RouteDraft>): void {
  if (!draft.value||routePending.value) return
  const next = { ...draft.value, ...patch }
  draft.value = next
  const original = routes.value.find(route=>route.id===next.id)
  const waypoints = next.waypoints.map(({lat,lon})=>({lat,lon}))
  const same = next.name === (original?.name??'') && next.note === (original?.note??'') &&
    JSON.stringify(waypoints) === JSON.stringify(original?.waypoints??[])
  routeDraft.stage(same?null:{id:null,name:next.name,note:next.note,waypoints})
}

function resumeRoute(){
  const copy=routeDraft.recovered.value
  if (!copy||routePending.value) return
  draft.value={...copy,id:null}
  fit.value=copy.waypoints.length?copy.waypoints.map(toPair):null
  routeDraft.recovered.value=undefined
  routeDraft.notice.value='Recovered on this Mac. Save to create a new route.'
  picked.value=null
  pinForm.open=false
}

function startRoute(): void {
  if (routePending.value||!routeDraft.discard()) return
  picked.value = null
  pinForm.open = false
  fit.value = null
  draft.value = { id: null, name: '', note: '', waypoints: [] }
}

function showRoute(route: Route): void {
  if (routePending.value||!routeDraft.discard())return
  picked.value = null
  pinForm.open = false
  draft.value = { id: route.id, name: route.name, note: route.note, waypoints: route.waypoints }
  fit.value = route.waypoints.map(toPair)
}

function cancelRoute(): void {
  if (routePending.value||!routeDraft.discard())return
  resetRoute()
}

function resetRoute(): void {
  routeDraft.clear()
  draft.value = null
  fit.value = null
}

/** Prints what is in view, with the route being shown (if it has two waypoints) listed on the page. */
const printing = ref(false)
function fitRoute(){
  if(draft.value)fit.value=draft.value.waypoints.map(toPair)
}

async function printView(): Promise<void> {
  const view = mapView.value
  if (!view || !config.value || printing.value) return
  const shown = draft.value && draft.value.waypoints.length >= 2 ? { name: draft.value.name.trim() || 'Route', waypoints: draft.value.waypoints } : null
  printing.value = true
  try {
    const message = await printViewMap(view, config.value, {markers:[],areas:[],lines:routeLines.value}, shown)
    if (message) problem.value = message
  } finally {
    printing.value = false
  }
}

/** Inserts a waypoint halfway along the leg after waypoint `number` (counted from 1). */
function insertAfter(number: number): void {
  if (!draft.value) return
  const points = draft.value.waypoints
  const before = points[number - 1]
  const after = points[number]
  if (!before || !after) return
  const middle = { lat: (before.lat + after.lat) / 2, lon: (before.lon + after.lon) / 2 }
  patchDraft({ waypoints: insertWaypoint(points, number, middle) })
}

function removeNumbered(number: number): void {
  if (draft.value) patchDraft({ waypoints: removeWaypoint(draft.value.waypoints, number - 1) })
}

function onWaypointMoved(index: number, lat: number, lon: number): void {
  if (draft.value) patchDraft({ waypoints: moveWaypoint(draft.value.waypoints, index, { lat, lon }) })
}

async function saveRoute(): Promise<void> {
  const current = draft.value
  if (!current||routePending.value) return
  if (current.name.trim() === '') return void (problem.value = 'Give the route a name.')
  if (current.waypoints.length < 2) return void (problem.value = 'A route needs at least two waypoints.')
  // Plain copies: IPC cannot clone Vue's reactive proxies.
  const input = { name: current.name, note: current.note, waypoints: current.waypoints.map(({ lat, lon }) => ({ lat, lon })) }
  routeBusy.value=true
  try {
    const result = current.id ? await window.lbc.updateRoute(current.id,input) : await window.lbc.addRoute(input)
    if (!result.ok) return void (problem.value=result.reason)
    problem.value=null
    resetRoute()
    await loadRoutes()
  } catch {
    problem.value='Could not save this route. Check the data folder and try again.'
  } finally { routeBusy.value=false }
}

async function deleteRoute(route: Route): Promise<void> {
  if(routePending.value)return
  const editing=draft.value?.id===route.id
  const warning=editing?' This also discards your edits.':''
  if(!window.confirm('Delete “'+route.name+'” here and on paired Macs?'+warning))return
  routeBusy.value=true
  try {
    const result=await window.lbc.removeRoute(route.id)
    if(result && !result.ok)return void (problem.value=result.reason)
    if(editing)resetRoute()
    problem.value=null
    await loadRoutes()
  } catch {
    problem.value='Could not delete this route. Check the data folder and try again.'
  } finally { routeBusy.value=false }
}

function showPin(pin: Pin): void {
  focus.value = { lat: pin.lat, lon: pin.lon, zoom: 13 }
  onMarker({ lat: pin.lat, lon: pin.lon, label: pin.name, kind: pin.kind, id: pin.id })
}

/** Starts a conversation about the picked point. */
function askHere(kind: 'ask' | 'plan'): void {
  if (!picked.value) return
  const where = formatCoordinates(picked.value.lat, picked.value.lon)
  askDraft.value = kind === 'ask' ? `I am at ${where}. ` : `I am at ${where}. Make a plan for `
  goTo('ask')
}

/** Makes the picked point the home location: advice is then adapted to its climate and season. */
async function setHome(): Promise<void> {
  if (!picked.value) return
  const result = await window.lbc.setHome({ name: picked.value.label, lat: picked.value.lat, lon: picked.value.lon })
  if (!result.ok) return void (problem.value = result.reason)
  picked.value = null
  await loadConfig()
}

async function clearHome(): Promise<void> {
  if(!window.confirm('Clear this Mac’s saved home location?'))return
  const result=await window.lbc.setHome(null)
  if(!result.ok)return void (problem.value=result.reason)
  await loadConfig()
}

const toggleOverlay = (id: string): void =>
  void (activeOverlays.value = activeOverlays.value.includes(id) ? activeOverlays.value.filter((active) => active !== id) : [...activeOverlays.value, id])

function download(region: MapRegionStatus): void {
  downloads[region.id] = { line: 'Starting…', failed: false }
  void window.lbc.installMap(region.id)
}

async function remove(region: MapRegionStatus): Promise<void> {
  if(!window.confirm('Remove the '+region.name+' offline map? You need internet to download it again.'))return
  const result = await window.lbc.removeMap(region.id)
  if (!result.ok) return void (problem.value = result.reason)
  await loadConfig()
}

onMounted(async () => {
  stopListening = window.lbc.onMapEvent((event) => {
    if (event.type === 'progress') downloads[event.regionId] = { line: event.line, failed: false }
    else if (event.type === 'failed') downloads[event.regionId] = { line: event.message, failed: true }
    else {
      delete downloads[event.regionId]
      // The new map is added to the one on screen; nothing needs restarting.
      void loadConfig()
    }
  })
  await Promise.all([loadConfig(), loadPins(), loadRoutes(), layer('Plans',()=>window.lbc.listPlans()).then((list) => (plans.value = list)), layer('Supplies',()=>window.lbc.listInventory()).then((list) => (inventory.value = list))])
  if (mapRequest.value?.focus) focus.value = mapRequest.value.focus
})
onUnmounted(() => stopListening?.())
watch(mapRequest, (request) => {
  if (request?.focus) focus.value = request.focus
})
</script>

<template>
  <section class="map-screen">
    <p class="notice warn banner" role="alert" v-if="unavailable.length">Unavailable layers · {{ unavailable.join(', ') }}. Check your data folder.</p>
    <p v-if="problem" class="notice bad banner" role="alert" data-map-problem>{{ problem }}</p>
    <div v-if="config && !hasAnyMap" class="empty" data-map-empty>
      <h1>Map</h1>
      <p>No map is installed yet. Open Maps to download a region while connected.</p>
      <button type="button" class="btn primary" @click="panel = 'maps'">Open Maps</button>
    </div>
    <MapView v-if="config && hasAnyMap" ref="mapView" class="canvas" :config="config" :features="features" :focus="focus" :overlays="activeOverlays" :fit="fit" :editable-line="editableLine" @pick="onPick" @marker="onMarker" @waypoint-moved="onWaypointMoved" @failed="problem = `The map could not be drawn: ${$event}`" />

    <div class="search-box">
      <input v-model="query" class="field search-input" type="search" placeholder="Search a place or type coordinates" aria-label="Search the map" data-map-search @keydown.enter="results[0] && goToResult(results[0])" />
      <ul v-if="results.length" class="results floating" data-map-results>
        <li v-for="(result, index) in results" :key="index">
          <button type="button" class="result" :data-place="result.name" @click="goToResult(result)">
            <span class="place">{{ result.name }}</span>
            <span class="where">{{ [result.kind, result.province, result.note].filter(Boolean).join(' · ') }}</span>
          </button>
        </li>
      </ul>
      <p v-else-if="query.trim() && config && !config.placeSearch" class="hint floating">Place names are not installed. Run <code>scripts/setup install --tier lean</code> to add them. Coordinates still work.</p>
    </div>

    <div class="tools">
      <button type="button" class="btn" :aria-expanded="panel === 'pins'" data-panel="pins" @click="panel = panel === 'pins' ? null : 'pins'">Pins ({{ pins.length }})</button>
      <button type="button" class="btn" :aria-expanded="panel === 'layers'" data-panel="layers" @click="panel = panel === 'layers' ? null : 'layers'">Layers</button>
      <button v-if="draft && draft.waypoints.length>1" type="button" class="btn" @click="fitRoute">Fit route</button>
      <button type="button" class="btn" :aria-expanded="panel === 'routes'" data-panel="routes" @click="panel = panel === 'routes' ? null : 'routes'">Routes ({{ routes.length }})<span v-if="routeDraft.recovered.value"> · Draft</span></button>
      <button type="button" class="btn" :aria-expanded="panel === 'maps'" data-panel="maps" @click="panel = panel === 'maps' ? null : 'maps'">Maps</button>
      <button type="button" class="btn" data-print-map :disabled="!config || printing" @click="printView">Print map</button>
    </div>

    <aside v-if="panel === 'pins'" class="side floating" data-pins-panel>
      <h2 class="card-title">Pins</h2>
      <p v-if="pins.length === 0" class="muted">Click the map, then “Drop a pin”.</p>
      <button v-for="pin in pins" :key="pin.id" type="button" class="item-row" :data-pin="pin.name" @click="showPin(pin)">
        <span class="row-title">{{ pin.name }}</span>
        <span class="muted">{{ KIND_LABEL[pin.kind] }}<template v-if="pin.note"> · {{ pin.note }}</template></span>
      </button>
    </aside>

    <aside v-if="panel === 'layers'" class="side floating" data-layers-panel>
      <h2 class="card-title">Layers</h2>
      <p v-if="config && config.overlays.length === 0" class="muted">Climate layers are not installed. Run <code>scripts/setup install --tier lean</code> to add them.</p>
      <label v-for="overlay in config?.overlays ?? []" :key="overlay.id" class="item-row check">
        <input type="checkbox" :checked="activeOverlays.includes(overlay.id)" :data-overlay="overlay.id" @change="toggleOverlay(overlay.id)" />
        <span class="row-title">{{ overlay.label }}</span>
      </label>
      <p class="muted layers-note">Plant hardiness zones are not available in this build.</p>
      <h2 class="card-title">Your things</h2>
      <label class="item-row check"><input v-model="ownLayers.plans" type="checkbox" data-own-layer="plans" /><span class="row-title">Plans</span><span class="muted">{{ plans.filter((plan) => plan.lat !== null).length }} with a location</span></label>
      <label class="item-row check"><input v-model="ownLayers.supplies" type="checkbox" data-own-layer="supplies" /><span class="row-title">Supplies at pins</span><span class="muted">usable lots linked to each pin or its unique name</span></label>
      <h2 class="card-title">Home</h2>
      <div v-if="config?.home" class="item-row" data-home>
        <span class="row-title">{{ config.home.name }}</span>
        <span class="muted">{{ formatCoordinates(config.home.lat, config.home.lon) }}</span>
        <span v-if="config.home.ecozone" class="muted">Ecozone: {{ config.home.ecozone }}</span>
        <span v-if="config.home.station" class="muted">Climate station: {{ config.home.station }}</span>
        <button type="button" class="btn small clear" data-clear-home @click="clearHome">Clear home</button>
      </div>
      <p v-else class="muted">No home is set. Click the map where you are based, then “Set as home”. Advice is then adapted to that place’s climate and season.</p>
    </aside>

    <RoutesPanel
      v-if="panel === 'routes'"
      :routes="routes"
      :inert="routePending"
      :draft="draft"
      @new="startRoute"
      @show="showRoute"
      @delete="deleteRoute"
      @save="saveRoute"
      @cancel="cancelRoute"
      @insert="insertAfter"
      @remove="removeNumbered"
      @name="patchDraft({ name: $event })"
      @note="patchDraft({ note: $event })"
    >
      <p v-if="routeDraft.issue.value" class="notice warn" role="alert">{{routeDraft.issue.value}}</p>
      <p v-if="routeDraft.recovered.value" class="notice" data-local-route>
        Unfinished route on this Mac. Resume as a new copy.
        <button type="button" class="btn small" data-resume-route @click="resumeRoute">Resume draft</button>
        <button type="button" class="btn small quiet danger" @click="routeDraft.discard">Discard</button>
      </p>
      <p v-else-if="routeDraft.notice.value" class="muted">{{routeDraft.notice.value}}</p>
    </RoutesPanel>

    <aside v-if="panel === 'maps'" class="side floating" data-maps-panel>
      <h2 class="card-title">Maps</h2>
      <p class="muted">Overview maps have limited detail. Download the regions you need before going offline.</p>
      <section v-for="group in regionGroups" :key="group.country" :data-country="group.country">
        <p class="row-title" data-country-heading>{{ group.title }}</p>
        <div v-for="region in group.regions" :key="region.id" class="item-row region" :data-region="region.id" :data-installed="region.installed">
          <div class="region-text">
            <span class="row-title">{{ region.name }}</span>
            <span class="muted">{{ region.bytes ? gb(region.bytes) : '' }}{{ region.installed ? ' · installed' : '' }}</span>
            <span v-if="downloads[region.id]" class="progress" :class="{ failed: downloads[region.id]!.failed }" data-download-status>{{ downloads[region.id]!.line }}</span>
          </div>
          <button v-if="region.installed" type="button" class="btn small" data-remove-map @click="remove(region)">Remove</button>
          <button v-else type="button" class="btn small" :disabled="Boolean(downloads[region.id]) && !downloads[region.id]!.failed" data-download-map @click="download(region)">Download</button>
        </div>
      </section>
    </aside>

    <div v-if="picked" class="card floating picked" data-picked>
      <div class="picked-head">
        <div>
          <p class="picked-title">{{ picked.label }}</p>
          <p class="muted" data-picked-coordinates :class="{ 'visually-hidden': picked.label === formatCoordinates(picked.lat, picked.lon) }">{{ formatCoordinates(picked.lat, picked.lon) }}</p>
        </div>
        <button type="button" class="btn small quiet" aria-label="Close" @click="picked = null">Close</button>
      </div>
      <p v-if="missingDetail.length" class="notice warn" data-detail-missing>
        Only the overview map covers this spot. Street-level detail needs the {{ missingDetail.map((region) => region.name).join(' or ') }} map.
      </p>
      <form v-if="pinForm.open" class="pin-form" @submit.prevent="savePin">
        <input v-model="pinForm.name" class="field" placeholder="Name" aria-label="Pin name" required data-pin-name />
        <select v-model="pinForm.kind" class="field" aria-label="Kind of pin" data-pin-kind>
          <option v-for="kind in PIN_KINDS" :key="kind" :value="kind">{{ KIND_LABEL[kind] }}</option>
        </select>
        <textarea v-model="pinForm.note" class="field" rows="2" placeholder="Note" aria-label="Pin note" data-pin-note></textarea>
        <div class="actions">
          <button type="submit" class="btn primary" data-pin-save>{{ pinForm.id ? 'Save' : 'Drop pin' }}</button>
          <button v-if="pinForm.id" type="button" class="btn small danger" data-pin-delete @click="deletePin">Delete</button>
        </div>
      </form>
      <div v-else class="actions">
        <button type="button" class="btn primary" data-drop-pin @click="startPin">Drop a pin</button>
        <button type="button" class="btn small" data-ask-here @click="askHere('ask')">Ask about here</button>
        <button type="button" class="btn small" data-plan-here @click="askHere('plan')">Plan here</button>
        <button type="button" class="btn small" data-set-home @click="setHome">Set as home</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.map-screen { position: relative; height: 100%; border-radius: var(--radius-l); overflow: hidden; border: 1px solid var(--line); background: var(--panel); }
.canvas { position: absolute; inset: 0; }
.map-screen { container-type: inline-size; }
.empty { margin: 124px auto 0; max-width: 500px; border:0; background:transparent; }
.empty .btn { margin-top:18px }
.empty h1 {font:normal 32px var(--display)}
.empty h1 { margin-bottom: 0; }
.empty p { margin-top: 8px; color: var(--muted); }
.banner { position: absolute; z-index: 5; top: 60px; left: 12px; right: 12px; box-shadow: var(--shadow-2); }
.floating {
  background: color-mix(in srgb, var(--panel) 92%, transparent);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow-2);
}
.search-box { position: absolute; z-index: 4; top: 12px; left: 12px; width: min(380px, calc(100% - 530px)); }
.search-input { padding: 9px 14px; border-radius: var(--radius); background: color-mix(in srgb, var(--panel) 92%, transparent); backdrop-filter: blur(12px); box-shadow: var(--shadow-2); }
.results { list-style: none; margin: 6px 0 0; padding: 4px; max-height: 320px; overflow: auto; }
.result { display: block; width: 100%; text-align: left; border: 0; background: none; padding: 8px 10px; border-radius: var(--radius-s); cursor: pointer; color: var(--text); font: inherit; }
.result:hover { background: var(--hover); }
.place { display: block; font-weight: 600; }
.where, .muted { font-size: var(--text-xs); color: var(--muted); }
.hint { margin-top: 6px; padding: 8px 12px; font-size: var(--text-xs); color: var(--muted); }
.tools { position: absolute; z-index: 4; top: 12px; right: 12px; display: flex; gap: 6px; }
.tools .btn { background: color-mix(in srgb, var(--panel) 92%, transparent); backdrop-filter: blur(12px); box-shadow: var(--shadow-1); }
.tools .btn[aria-expanded=true] { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
.side { position: absolute; z-index: 4; top: 56px; right: 12px; bottom: 12px; width: 300px; overflow: auto; padding: 8px 14px 14px; }
.side .card-title { margin: 10px 0 6px; }
.layers-note { padding: 6px 4px 0; }
.item-row { display: flex; flex-direction: column; width: 100%; text-align: left; gap: 2px; padding: 9px 4px; border: 0; border-top: 1px solid var(--line); background: none; color: var(--text); cursor: pointer; font: inherit; }
.item-row.check { flex-direction: row; align-items: center; gap: 8px; }
.item-row.region { flex-direction: row; justify-content: space-between; align-items: center; cursor: default; gap: 10px; }
.region-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.row-title { font-weight: 600; overflow-wrap: anywhere; }
.clear { align-self: flex-start; margin-top: 6px; }
.progress { font-size: var(--text-xs); color: var(--warn); overflow-wrap: anywhere; }
.progress.failed { color: var(--bad); }
.picked { position: absolute; z-index: 4; left: 12px; bottom: 44px; width: min(360px, calc(100% - 24px)); padding: 14px 16px; }
.picked-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.picked-title { font-weight: 650; overflow-wrap: anywhere; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.pin-form { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.pin-form textarea.field { resize: none; }
.actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }
@container (max-width: 845px) {
  .search-box {width:calc(100% - 24px); z-index:6}
  .tools {top:62px;left:12px;right:auto}
  .side,.banner {top:106px}
  .empty {margin-top:136px}
}
</style>

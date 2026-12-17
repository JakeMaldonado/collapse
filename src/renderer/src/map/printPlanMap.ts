import { frameBounds, isWithinMetres, planMapPoints, printCovered, type PrintedMap } from '../../../shared/printMapGeometry'
import type { Plan } from '../../../shared/plan'
import { renderMapImage, PORTRAIT_PAGE } from './printMap'
import type { MapFeatures } from './features'

const DRAW_NOTE = 'The map could not be drawn, so the plan prints without it.'
const CONFIG_NOTE = 'The offline map could not be read, so the plan prints without it.'
/** A situation point this close to a plan marker is the same place: only the marker is labelled. */
const SAME_PLACE_METRES = 50

/** The optional map argument for a plan print, and a note when the map had to be left out for another reason. */
export interface PlanPrintArgs {
  readonly args: [PrintedMap | 'missing'] | []
  readonly note: string | null
}

function situationMarker(plan: Plan): MapFeatures['markers'] {
  const { lat, lon, place } = plan.situation
  if (lat === null || lon === null) return []
  const marked = plan.map.markers.some((marker) => isWithinMetres([lat, lon], [marker.lat, marker.lon], SAME_PLACE_METRES))
  return marked ? [] : [{ lat, lon, label: place || plan.title, kind: 'plan' }]
}

const planFeatures = (plan: Plan): MapFeatures => ({
  markers: [...situationMarker(plan), ...plan.map.markers.map((marker) => ({ lat: marker.lat, lon: marker.lon, label: marker.label, kind: 'plan' }))],
  lines: plan.map.lines.map((line) => ({ points: line.points, label: line.label })),
  areas: plan.map.areas.map((area) => ({ points: area.points, label: area.label })),
})

/** Frames the plan's points and draws them on the installed map; a plan with nothing to map prints as before. */
export async function planPrintArgs(plan: Plan): Promise<PlanPrintArgs> {
  const bounds = frameBounds(planMapPoints(plan))
  if (!bounds) return { args: [], note: null }
  const config = await window.lbc.getMapConfig()
  if (!config.ok) return { args: [], note: CONFIG_NOTE }
  if (!printCovered(bounds, config.value.regions)) return { args: ['missing'], note: null }
  const map = await renderMapImage({ config: config.value, bounds, features: planFeatures(plan), ...PORTRAIT_PAGE })
  if (map && !printCovered(map.bounds, config.value.regions)) return {args:['missing'],note:DRAW_NOTE}
  return map ? { args: [map], note: null } : { args: [], note: DRAW_NOTE }
}

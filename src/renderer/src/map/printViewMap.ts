import { printCovered, printTitle, type Bounds, type PrintRoute } from '../../../shared/printMapGeometry'
import type { MapConfig } from '../../../shared/types'
import { renderMapImage, LANDSCAPE_PAGE, PORTRAIT_PAGE } from './printMap'
import type { MapFeatures } from './features'

/** What the Map screen can ask about its own view. */
export interface MapViewport {
  getBounds(): Bounds | null
  getSize(): { width: number; height: number }
}

/** Prints what is in view, on one page turned to fit it. Resolves with a message when nothing was printed. */
export async function printViewMap(view: MapViewport, config: MapConfig, features: MapFeatures, route: PrintRoute | null): Promise<string | null> {
  const bounds = view.getBounds()
  if (!bounds) return 'The map is not ready to print yet.'
  if (route?.waypoints.some(p=>p.lon<bounds.west||p.lon>bounds.east||p.lat<bounds.south||p.lat>bounds.north)) {
    return 'Part of the route is outside the page. Fit the route or zoom out before printing.'
  }
  const size = view.getSize()
  const landscape = size.width > size.height
  const page = landscape ? LANDSCAPE_PAGE : PORTRAIT_PAGE
  const map = printCovered(bounds, config.regions)
    ? await renderMapImage({ config, bounds, features, numbered: route?.waypoints.map((point): [number, number] => [point.lat, point.lon]), ...page })
    : 'missing'
  if (map === null) return 'The map could not be drawn, so it was not printed.'
  if (map !== 'missing' && !printCovered(map.bounds, config.regions))
    return 'The printed page extends beyond installed coverage. Zoom in or install the missing regions.'
  const shownRoute = route ? { name: route.name, waypoints: route.waypoints.map(({ lat, lon }) => ({ lat, lon })) } : null
  const result = await window.lbc.printMap({ map, title: printTitle(route?.name), route: shownRoute, landscape })
  return result.ok ? null : result.reason
}

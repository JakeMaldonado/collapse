import { addProtocol, setWorkerUrl } from 'maplibre-gl'
// The map's background worker is bundled with the app and loaded from the app's own files.
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { Protocol } from 'pmtiles'

const globalScope = globalThis as { lbcPmtiles?: Protocol }

/** Registers the offline PMTiles reader once for this window. Any map may call it; later calls do nothing. */
export function registerPmtiles(): void {
  if (globalScope.lbcPmtiles) return
  setWorkerUrl(mapWorkerUrl)
  globalScope.lbcPmtiles = new Protocol()
  addProtocol('pmtiles', globalScope.lbcPmtiles.tile)
}

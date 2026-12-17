import type { Manifest, MapRegion } from '../../shared/manifest'
import { extractMap, findPmtiles, findRegion, installedMaps, latestBuildUrl, removeMap } from '../../shared/mapPacks'
import type { MapInstallEvent, MapRegionStatus } from '../../shared/types'

const BYTES_PER_GB = 1e9

export interface MapServiceOptions {
  readonly dataDir: string
  readonly manifest: Manifest
  readonly emit: (event: MapInstallEvent) => void
  readonly findBinary?: (dataDir: string) => Promise<string | null>
  readonly buildUrl?: () => Promise<string>
  /** Installs the US place names and climate normals once a US state is in. Returns a problem to report, or null. */
  readonly installUsData?: (log: (line: string) => void) => Promise<string | null>
}

export interface MapService {
  regions(): Promise<MapRegionStatus[]>
  /** Starts downloading a province. Resolves when it has finished or failed; progress goes to `emit`. */
  install(regionId: unknown): Promise<void>
  remove(regionId: unknown): Promise<void>
}

const isUsState = (region: MapRegion): boolean => region.country === 'us' && !region.overview

/** Lists, downloads and removes map packs for the Map screen. */
export function createMapService(options: MapServiceOptions): MapService {
  const { dataDir, manifest, emit, findBinary = findPmtiles, buildUrl = () => latestBuildUrl(), installUsData = async () => null } = options
  const running = new Set<string>()
  const regionFor = (id: unknown) => {
    const region = typeof id === 'string' ? findRegion(manifest, id) : undefined
    if (!region) throw new Error('That map is not in the list.')
    return region
  }

  /** A US state needs the US overview beside it; it is extracted only when it is not there yet. */
  async function ensureUsOverview(region: MapRegion, binary: string, url: string, onProgress: (line: string) => void): Promise<void> {
    const overview = manifest.maps.find((entry) => entry.overview && entry.country === 'us')
    if (!overview || !isUsState(region)) return
    const have = (await installedMaps(dataDir, manifest)).some((entry) => entry.region.id === overview.id)
    if (!have) await extractMap({ dataDir, region: overview, binary, buildUrl: url, onProgress })
  }

  async function installRegion(region: MapRegion, binary: string, url: string, onProgress: (line: string) => void): Promise<void> {
    await ensureUsOverview(region, binary, url, onProgress)
    await extractMap({ dataDir, region, binary, buildUrl: url, onProgress })
    if (!isUsState(region)) return
    const problem = await installUsData(onProgress)
    if (problem) throw new Error(problem)
  }

  return {
    async regions() {
      const have = new Map((await installedMaps(dataDir, manifest)).map((installed) => [installed.region.id, installed.bytes]))
      return manifest.maps.map((region) => ({
        id: region.id,
        name: region.name,
        bbox: region.bbox,
        maxzoom: region.maxzoom,
        overview: region.overview,
        country: region.country,
        installed: have.has(region.id),
        bytes: have.get(region.id) ?? (region.sizeGb ? Math.round(region.sizeGb * BYTES_PER_GB) : null),
      }))
    },
    async install(regionId) {
      const region = regionFor(regionId)
      if (running.has(region.id)) return
      running.add(region.id)
      try {
        // Checked first, so that being offline changes nothing at all.
        const url = await buildUrl()
        const binary = await findBinary(dataDir)
        if (!binary) throw new Error('The pmtiles tool is not installed. Install it with: brew install pmtiles')
        await installRegion(region, binary, url, (line) => emit({ type: 'progress', regionId: region.id, line }))
        emit({ type: 'done', regionId: region.id })
      } catch (error) {
        emit({ type: 'failed', regionId: region.id, message: (error as Error).message })
      } finally {
        running.delete(region.id)
      }
    },
    async remove(regionId) {
      const region = regionFor(regionId)
      if (running.has(region.id)) throw new Error('That map is still downloading.')
      await removeMap(dataDir, region)
    },
  }
}

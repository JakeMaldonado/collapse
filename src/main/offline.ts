import fs from 'node:fs/promises'
import path from 'node:path'
import { sha256Of } from '../setup/download'
import { openClimate } from '../shared/climate/conditions'
import { selectTier, type Manifest } from '../shared/manifest'
import { mapArchiveProblem } from '../shared/mapArchive'
import { installedMaps, mapFile } from '../shared/mapPacks'
import { dataPaths } from '../shared/paths'
import { openPlaceIndex } from '../shared/places'
import { reportAll } from '../shared/report'
import type { State } from '../shared/state'
import type { Book, HelperReport, MapRegionStatus } from '../shared/types'

const INSTALL = 'scripts/setup install --tier lean'
export const CHECKING: HelperReport = { name: 'Offline checks', state: 'starting', detail: 'Checking local files…' }

function failed(name: string, detail: string, fix?: string): HelperReport {
  return { name, state: 'failed', detail, ...(fix ? { fix } : {}) }
}

export function readOptional<T>(name: string, read: () => T): T | null {
  try {
    return read()
  } catch (error) {
    console.error('Could not open offline data', name, error)
    return null
  }
}

async function checkFolder(dataDir: string): Promise<HelperReport> {
  const name = 'Data folder'
  try {
    await fs.access(dataDir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK)
    return { name, state: 'healthy', detail: 'Read and write access available.' }
  } catch (error) {
    console.error('Offline data folder check failed', error)
    return failed(name, 'Check folder permissions or choose another data folder.')
  }
}

/** Disk discovery is also used by setup. Only serve archives with a readable root index. */
export async function usableRegions(dataDir: string, regions: readonly MapRegionStatus[]): Promise<MapRegionStatus[]> {
  return Promise.all(regions.map(async (region) => {
    if (!region.installed || !await mapArchiveProblem(mapFile(dataDir, region.id))) return region
    return { ...region, installed: false, bytes: null }
  }))
}

async function checkMaps(dataDir: string, manifest: Manifest): Promise<HelperReport> {
  const name = 'Offline maps'
  const installed = await installedMaps(dataDir, manifest)
  if (!installed.length) return failed(name, 'No maps installed. Add a region from Map or restore your maps folder.', INSTALL)
  const archives = installed.map(({ region, bytes }) => ({ ...region, bytes, installed: true }))
  const checked = await usableRegions(dataDir, archives)
  const damaged = checked.filter((region) => !region.installed)
  if (damaged.length) return failed(name, 'Restore these unreadable maps from a backup. ' + damaged.map((region) => region.name).join(', '))
  if (!checked.some((region) => !region.overview)) return failed(name, 'Only overview maps are installed. Add a detailed region from Map.')
  const missing = manifest.maps.filter((map) => map.overview && checked.some((region) => map.country === region.country) && !checked.some((region) => region.id === map.id))
  if (missing.length) return failed(name, 'Missing overview maps. Restore ' + missing.map((map) => map.name).join(', '), INSTALL)
  return { name, state: 'healthy', detail: checked.map((region) => region.name).join(', ') }
}

function checkPlaces(dataDir: string): HelperReport {
  const name = 'Place search'
  const count = readOptional(name, () => {
    const places = openPlaceIndex(dataPaths(dataDir).places)
    try {
      return places?.count() ?? 0
    } finally {
      places?.close()
    }
  })
  return count ? { name, state: 'healthy', detail: count.toLocaleString() + ' places indexed.' }
    : failed(name, 'Place names are unavailable. Coordinates still work. Restore places.db.', INSTALL)
}

function checkClimate(dataDir: string): HelperReport {
  const name = 'Climate'
  const climate = readOptional(name, () => openClimate(dataDir))
  if (!climate?.stations.length || !climate.ecozones.length) {
    return failed(name, 'Stations or ecozones are unavailable. Restore the climate folder.', INSTALL)
  }
  return { name, state: 'healthy', detail: climate.stations.length.toLocaleString() + ' stations and ' + climate.ecozones.length + ' ecozones.' }
}

export async function offlineReports(dataDir: string, manifest: Manifest): Promise<HelperReport[]> {
  const [folder, maps] = await Promise.all([checkFolder(dataDir), checkMaps(dataDir, manifest)])
  return [folder, maps, checkPlaces(dataDir), checkClimate(dataDir)]
}

/** Compare the books Kiwix actually opened with the installed tier and added ZIMs. */
export async function checkBooks(dataDir: string, manifest: Manifest, state: State, books: readonly Book[]): Promise<HelperReport> {
  const name = 'Library packs'
  const wanted = new Set(state.tier ? selectTier(manifest, state.tier).wanted.map((pack) => pack.id) : [])
  const loaded = new Set(books.map((book) => book.id))
  const missing = (await reportAll(dataDir, manifest, state)).filter((entry) => {
    const record = state.packs[entry.pack.id]
    if (!record) return wanted.has(entry.pack.id)
    return entry.status !== 'installed' || !loaded.has(path.basename(record.file, '.zim'))
  }).map((entry) => entry.pack.id)
  const added = state.userFiles.filter((file) => file.kind === 'zim' && !loaded.has(path.basename(file.file, '.zim')))
  const problems = [...missing, ...added.map((file) => file.file)]
  if (problems.length) return failed(name, 'Restore these packs and reopen Collapse. ' + problems.join(', '), 'scripts/setup verify')
  if (!books.length) return failed(name, 'No readable books. Restore the zim folder or install a library.', INSTALL)
  return { name, state: 'healthy', detail: books.length + ' books available in the local catalog.' }
}

/** Full reads are explicit. Opening Collapse never waits for an entire library to be hashed. */
export async function damagedPacks(dataDir: string, state: State): Promise<readonly string[]> {
  const damaged: string[] = []
  for (const [id, pack] of Object.entries(state.packs)) {
    try {
      if (await sha256Of(path.join(dataPaths(dataDir).zim, pack.file)) !== pack.sha256) damaged.push(id)
    } catch (error) {
      console.error('Could not verify pack', id, error)
      damaged.push(id)
    }
  }
  return damaged
}

/** Keep results from the healthy source when one half of combined search fails. */
export async function searchLocal(library: import('./library').Library, documents: import('./docs/docLibrary').DocumentLibrary | null,
  query: string, unavailable: readonly string[] = []): Promise<import('../shared/types').SearchResponse> {
  const [packs, added] = await Promise.allSettled([library.search(query), documents?.search(query) ?? []])
  if (packs.status === 'rejected') console.warn('Library search failed', packs.reason)
  if (added.status === 'rejected') console.warn('Document search failed', added.reason)
  const result = packs.status === 'fulfilled' ? packs.value : { slowBooks: [], groups: [], failedBooks: ['Library packs'], tookMs: 0 }
  const failedBooks = [...unavailable, ...(result.failedBooks ?? []), ...(added.status === 'rejected' ? ['Documents'] : [])]
  const groups = [...(added.status === 'fulfilled' ? added.value : []), ...result.groups]
  return { ...result, query: query.trim(), groups, failedBooks }
}

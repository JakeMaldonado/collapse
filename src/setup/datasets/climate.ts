import fs from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { strFromU8, unzipSync } from 'fflate'
import { climatePaths, ecozonesFromGeoJson } from '../../shared/climate/conditions'
import { simplifyRing } from '../../shared/climate/geometry'
import { stationsFromNormals } from '../../shared/climate/normals'
import { stationsFromUsNormals } from '../../shared/climate/usNormals'
import { tarFiles } from '../../shared/tar'
import type { DownloadContext, SetupContext } from '../context'

/** Canadian Climate Normals 1991–2020, Environment and Climate Change Canada. */
export const NORMALS_URL = 'https://climate.weather.gc.ca/climate_normals/download/1991_e.html?area=canada_wide&product[]=data&product[]=station_inventory'
/** NOAA NCEI U.S. Climate Normals 1991–2020, monthly by station: a US federal work, public domain. */
export const US_NORMALS_URL = 'https://www.ncei.noaa.gov/data/normals-monthly/1991-2020/archive/us-climate-normals_1991-2020_v1.0.1_monthly_multivariate_by-station_c20230404.tar.gz'
/** Terrestrial ecozones of Canada, Agriculture and Agri-Food Canada, Open Government Licence – Canada. */
export const ECOZONES_URL = 'https://agriculture.canada.ca/atlas/data_donnees/nationalEcologicalFramework/data_donnees/geoJSON/ez/nef_ca_ter_ecozone_v2_2.geojson'
/** About one kilometre: far finer than an ecozone boundary means anything. */
const ECOZONE_TOLERANCE_DEGREES = 0.01

const exists = (file: string): Promise<boolean> => fs.stat(file).then(() => true, () => false)

async function download(ctx: DownloadContext, url: string): Promise<Uint8Array> {
  const response = await ctx.fetchImpl(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`the download answered ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

async function installNormals(ctx: SetupContext, url: string): Promise<void> {
  const paths = climatePaths(ctx.dataDir)
  if (await exists(paths.stations)) return void ctx.log('  ok       climate normals (already built)')
  ctx.log('  get      climate normals 1991–2020 (about 2 MB)')
  const entries = unzipSync(await download(ctx, url))
  const find = (part: string): string => {
    const name = Object.keys(entries).find((entry) => entry.toLowerCase().includes(part) && entry.toLowerCase().endsWith('.csv'))
    if (!name) throw new Error(`the download has no ${part} file in it`)
    return strFromU8(entries[name]!)
  }
  const stations = stationsFromNormals(find('data'), find('inventory'))
  if (stations.length === 0) throw new Error('no climate station could be read from the download')
  await fs.mkdir(paths.dir, { recursive: true })
  const points = stations.map((station) => ({ type: 'Feature', properties: { name: station.name, province: station.province }, geometry: { type: 'Point', coordinates: [station.lon, station.lat] } }))
  await fs.writeFile(paths.stationsGeoJson, JSON.stringify({ type: 'FeatureCollection', features: points }))
  await fs.writeFile(paths.stations, JSON.stringify(stations))
  ctx.log(`  built    climate normals (${stations.length} stations)`)
}

async function installEcozones(ctx: SetupContext, url: string): Promise<void> {
  const paths = climatePaths(ctx.dataDir)
  if (await exists(paths.ecozones)) return void ctx.log('  ok       ecozones (already built)')
  ctx.log('  get      ecozones (about 5 MB)')
  const zones = ecozonesFromGeoJson(JSON.parse(strFromU8(await download(ctx, url))))
  if (zones.length === 0) throw new Error('no ecozone could be read from the download')
  // Simplified for the map overlay and for fast lookups; one feature per zone outline.
  const features = zones.map((zone) => ({
    type: 'Feature',
    properties: { name: zone.name },
    geometry: { type: 'MultiPolygon', coordinates: zone.polygons.map((polygon) => polygon.map((ring) => simplifyRing(ring, ECOZONE_TOLERANCE_DEGREES))) },
  }))
  await fs.mkdir(paths.dir, { recursive: true })
  await fs.writeFile(paths.ecozones, JSON.stringify({ type: 'FeatureCollection', features }))
  ctx.log(`  built    ecozones (${new Set(zones.map((zone) => zone.name)).size} zones)`)
}

/** The text of each CSV file in the archive, read one at a time; `counter.files` counts them as they go by. */
function* usCsvTexts(archive: Uint8Array, counter: { files: number }): Generator<string> {
  for (const file of tarFiles(archive)) {
    if (!file.name.toLowerCase().endsWith('.csv')) continue
    counter.files += 1
    yield strFromU8(file.data)
  }
}

/** Builds the US station list from the NOAA archive, unless it is already there. */
export async function installUsClimate(ctx: DownloadContext, url: string = US_NORMALS_URL): Promise<string | null> {
  const paths = climatePaths(ctx.dataDir)
  if (await exists(paths.stationsUs)) {
    ctx.log('  ok       US climate normals (already built)')
    return null
  }
  try {
    ctx.log('  get      US climate normals 1991–2020 (NOAA, about 30 MB)')
    const archive = gunzipSync(await download(ctx, url))
    const counter = { files: 0 }
    const stations = stationsFromUsNormals(usCsvTexts(archive, counter))
    ctx.log(`  read     ${counter.files} US station files, kept ${stations.length} stations`)
    if (stations.length === 0) throw new Error('no US climate station could be read from the download')
    await fs.mkdir(paths.dir, { recursive: true })
    await fs.writeFile(paths.stationsUs, JSON.stringify(stations))
    ctx.log(`  built    US climate normals (${stations.length} stations)`)
    return null
  } catch (error) {
    return `US climate normals: ${(error as Error).message}. Local conditions in the United States will be incomplete until this succeeds.`
  }
}

/** Builds the offline climate data. Each part is independent, so one failing does not stop the other. */
export async function installClimate(ctx: SetupContext, urls = { normals: NORMALS_URL, ecozones: ECOZONES_URL }): Promise<string | null> {
  const problems: string[] = []
  for (const [name, run] of [['climate normals', () => installNormals(ctx, urls.normals)], ['ecozones', () => installEcozones(ctx, urls.ecozones)]] as const) {
    try {
      await run()
    } catch (error) {
      problems.push(`${name}: ${(error as Error).message}`)
    }
  }
  return problems.length > 0 ? `${problems.join('; ')}. Local climate conditions will be incomplete until this succeeds.` : null
}

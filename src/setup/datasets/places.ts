import fs from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { dataPaths } from '../../shared/paths'
import { buildPlaceIndex, buildUsPlaces, openPlaceIndex } from '../../shared/places'
import type { Country } from '../../shared/types'
import type { DownloadContext, SetupContext } from '../context'

/** Canadian Geographical Names Database, Natural Resources Canada, Open Government Licence – Canada. */
export const PLACES_URL = 'https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_cgn_toponyme/prov_csv_eng/cgn_canada_csv_eng.zip'
/** USGS Geographic Names Information System, Domestic Names: a US federal work, public domain. */
export const US_PLACES_URL = 'https://prd-tnm.s3.amazonaws.com/StagedProducts/GeographicNames/DomesticNames/DomesticNames_National_Text.zip'

/** The file inside the GNIS zip that holds the national place names. */
const US_PLACES_ENTRY = 'DomesticNames_National.txt'

/** The bytes of the one file in a zip download whose name ends with the given suffix. */
async function downloadEntry(ctx: DownloadContext, url: string, suffix: string, what: string): Promise<Uint8Array> {
  const response = await ctx.fetchImpl(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`the download answered ${response.status}`)
  const entries = unzipSync(new Uint8Array(await response.arrayBuffer()))
  const name = Object.keys(entries).find((entry) => entry.toLowerCase().endsWith(suffix.toLowerCase()))
  if (!name) throw new Error(`the download has no ${what} file in it`)
  return entries[name]!
}

/** Downloads the place names and builds the offline place index, unless it is already there. */
export async function installPlaces(ctx: SetupContext, url: string = PLACES_URL): Promise<string | null> {
  const file = dataPaths(ctx.dataDir).places
  const existing = await countIn(file, 'ca')
  if (existing > 0) {
    ctx.log(`  ok       place names (${existing.toLocaleString('en-CA')} places, already built)`)
    return null
  }
  try {
    ctx.log('  get      place names (Canadian Geographical Names, about 16 MB)')
    const csv = await downloadEntry(ctx, url, '.csv', 'CSV')
    await fs.mkdir(ctx.dataDir, { recursive: true })
    const count = buildPlaceIndex(file, csv)
    ctx.log(`  built    place index (${count.toLocaleString('en-CA')} places)`)
    return null
  } catch (error) {
    return `place names: ${(error as Error).message}. Place search will not work until this succeeds.`
  }
}

/** Adds the US place names, with their states, to the place index. Canadian places are left as they are. */
export async function installUsPlaces(ctx: DownloadContext, url: string = US_PLACES_URL): Promise<string | null> {
  const file = dataPaths(ctx.dataDir).places
  const existing = await countIn(file, 'us')
  if (existing > 0) {
    ctx.log(`  ok       US place names (${existing.toLocaleString('en-CA')} places, already built)`)
    return null
  }
  try {
    ctx.log('  get      US place names (USGS GNIS, about 46 MB)')
    const text = await downloadEntry(ctx, url, US_PLACES_ENTRY, US_PLACES_ENTRY)
    await fs.mkdir(ctx.dataDir, { recursive: true })
    const count = buildUsPlaces(file, text)
    ctx.log(`  built    US place index (${count.toLocaleString('en-CA')} places)`)
    return null
  } catch (error) {
    return `US place names: ${(error as Error).message}. US place search will not work until this succeeds.`
  }
}

/** How many places of one country the index holds; 0 when it is not built. */
async function countIn(file: string, country: Country): Promise<number> {
  const index = openPlaceIndex(file)
  if (!index) return 0
  try {
    return index.count(country)
  } finally {
    index.close()
  }
}

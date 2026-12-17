import type { Manifest, MapRegion } from '../../shared/manifest'
import { extractMap, findPmtiles, findRegion, installedMaps, latestBuildUrl, MapOfflineError, removeMap } from '../../shared/mapPacks'
import { EXIT_INCOMPLETE, EXIT_OK, EXIT_USAGE, type SetupContext } from '../context'
import { BYTES_PER_GB, DISK_RESERVE_BYTES, formatGb } from '../disk'

export interface MapTools {
  readonly findBinary: (dataDir: string) => Promise<string | null>
  readonly buildUrl: () => Promise<string>
}
export const defaultMapTools = (ctx: SetupContext): MapTools => ({ findBinary: findPmtiles, buildUrl: () => latestBuildUrl(ctx.fetchImpl) })

const idList = (regions: readonly MapRegion[]): string => regions.filter((region) => !region.overview).map((region) => region.id).join(' ')

/** The overviews a set of requested maps needs: Canada's always, the United States' when a US map is asked for. */
const overviewsFor = (manifest: Manifest, requested: readonly MapRegion[]): MapRegion[] =>
  manifest.maps.filter((region) => region.overview && (region.country === 'ca' || requested.some((entry) => entry.country === 'us')))

/** Installs the overviews and the named maps, skipping the ones already there. */
export async function installMaps(ctx: SetupContext, regionIds: readonly string[], tools: MapTools = defaultMapTools(ctx)): Promise<number> {
  const { manifest, dataDir } = ctx
  const unknown = regionIds.filter((id) => !findRegion(manifest, id) || findRegion(manifest, id)!.overview)
  if (unknown.length > 0) {
    ctx.log(`Unknown map "${unknown.join(', ')}". Use: ${idList(manifest.maps)}`)
    return EXIT_USAGE
  }
  const have = new Set((await installedMaps(dataDir, manifest)).map((installed) => installed.region.id))
  const requested = regionIds.map((id) => findRegion(manifest, id)!)
  const wanted = [...overviewsFor(manifest, requested), ...requested]
  const missing = wanted.filter((region) => !have.has(region.id))
  for (const region of wanted.filter((entry) => have.has(entry.id))) ctx.log(`  ok       map ${region.id} (already installed, skipping)`)
  if (missing.length === 0) return EXIT_OK

  const needed = missing.reduce((sum, region) => sum + (region.sizeGb ?? 0) * BYTES_PER_GB, 0)
  if ((await ctx.freeBytes(dataDir)) < needed + DISK_RESERVE_BYTES) {
    ctx.log(`Not enough disk space for the maps: they need about ${formatGb(needed)} plus a 10 GB reserve. No map was downloaded.`)
    return EXIT_INCOMPLETE
  }
  const binary = await tools.findBinary(dataDir)
  if (!binary) {
    ctx.log('The pmtiles tool is not installed. Install it with: brew install pmtiles')
    return EXIT_INCOMPLETE
  }
  let buildUrl: string
  try {
    buildUrl = await tools.buildUrl()
  } catch (error) {
    ctx.log(error instanceof MapOfflineError ? error.message : `The map build could not be found: ${(error as Error).message}`)
    return EXIT_INCOMPLETE
  }
  let failures = 0
  for (const region of missing) {
    try {
      ctx.log(`  get      map ${region.id} (${region.name}${region.sizeGb ? `, about ${formatGb(region.sizeGb * BYTES_PER_GB)}` : ''})`)
      const installed = await extractMap({ dataDir, region, binary, buildUrl })
      ctx.log(`  done     map ${region.id} (${formatGb(installed.bytes)})`)
    } catch (error) {
      failures += 1
      ctx.log(`  failed   map ${region.id}: ${(error as Error).message}`)
    }
  }
  return failures === 0 ? EXIT_OK : EXIT_INCOMPLETE
}

export async function removeMapCommand(ctx: SetupContext, regionId: string): Promise<number> {
  const region = findRegion(ctx.manifest, regionId)
  if (!region) {
    ctx.log(`Unknown map "${regionId}". Use: ${idList(ctx.manifest.maps)}`)
    return EXIT_USAGE
  }
  try {
    await removeMap(ctx.dataDir, region)
  } catch (error) {
    ctx.log((error as Error).message)
    return EXIT_USAGE
  }
  ctx.log(`Removed the map of ${region.name}.`)
  return EXIT_OK
}

export async function listMaps(ctx: SetupContext): Promise<number> {
  const have = new Map((await installedMaps(ctx.dataDir, ctx.manifest)).map((installed) => [installed.region.id, installed.bytes]))
  for (const region of ctx.manifest.maps) {
    const bytes = have.get(region.id)
    const size = bytes ? formatGb(bytes) : region.sizeGb ? `about ${formatGb(region.sizeGb * BYTES_PER_GB)}` : ''
    ctx.log(`  ${(bytes ? 'installed' : 'missing').padEnd(11)}${region.id.padEnd(18)}${region.name.padEnd(28)}${size}`)
  }
  return EXIT_OK
}

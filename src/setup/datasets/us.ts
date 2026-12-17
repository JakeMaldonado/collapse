import { EXIT_INCOMPLETE, EXIT_OK, type DownloadContext, type SetupContext } from '../context'
import { installedMaps } from '../../shared/mapPacks'
import { installUsClimate } from './climate'
import { installUsPlaces } from './places'

/** The US place names and climate normals. Returns the problems to report, or null. */
export async function installUsData(ctx: DownloadContext): Promise<string | null> {
  const problems = [await installUsPlaces(ctx), await installUsClimate(ctx)].filter(Boolean)
  return problems.length > 0 ? problems.join(' ') : null
}

/**
 * Installs the US data once a US state is installed. The US overview alone does not count: it is
 * installed with the first state and never removed, so it says nothing about whether a state is there.
 */
export async function installUsDataIfMapped(ctx: SetupContext): Promise<string | null> {
  const installed = await installedMaps(ctx.dataDir, ctx.manifest)
  if (!installed.some((entry) => entry.region.country === 'us' && !entry.region.overview)) return null
  return installUsData(ctx)
}

/** The exit code of an install or map add: the map result, or incomplete when the US data failed. */
export async function finishUsData(ctx: SetupContext, mapCode: number): Promise<number> {
  const problem = await installUsDataIfMapped(ctx)
  if (problem) ctx.log(problem)
  if (mapCode !== EXIT_OK) return mapCode
  return problem ? EXIT_INCOMPLETE : EXIT_OK
}

import { installedMaps } from './mapPacks'
import type { Manifest } from './manifest'
import type { Country } from './types'

/** The place the app covers: its name for the assistant and sidebar, and whether the US is part of it. */
export interface Coverage {
  readonly name: string
  readonly us: boolean
}

/** Canada, or Canada and the United States when a US state is among the countries given. */
export function coverageName(countries: readonly Country[]): string {
  return countries.includes('us') ? 'Canada and the United States' : 'Canada'
}

/**
 * Works out the coverage from the installed maps. The US overview is installed alongside the first
 * US state and is never removed, so it does not count: only an installed US state does.
 */
export async function installedCoverage(dataDir: string, manifest: Manifest): Promise<Coverage> {
  const countries = (await installedMaps(dataDir, manifest)).filter((entry) => !entry.region.overview).map((entry) => entry.region.country)
  return { name: coverageName(countries), us: countries.includes('us') }
}

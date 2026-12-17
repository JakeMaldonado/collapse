import fs from 'node:fs/promises'
import { parse } from 'yaml'
import { z } from 'zod'
import { TIERS, type Country, type Pack, type Tier } from './types'

const packSchema = z.object({
  kiwix: z.string().min(1),
  flavour: z.string().optional(),
  size: z.number().positive(),
  topic: z.string().min(1),
  replaces: z.string().optional(),
})

const bboxSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90), z.number().min(-180).max(180), z.number().min(-90).max(90)])
const regionId = z.string().regex(/^[a-z][a-z0-9-]{1,30}$/, 'must be lower-case letters, digits and dashes')
const regionSchema = z.object({
  id: regionId,
  name: z.string().min(1).optional(),
  country: z.enum(['ca', 'us']).optional(),
  bbox: bboxSchema,
  maxzoom: z.number().int().min(0).max(15),
  size: z.number().positive().optional(),
})
const mapsSchema = z.object({
  default_regions: z.array(regionId).default([]),
  overview: regionSchema,
  us_overview: regionSchema.optional(),
  regions: z.array(regionSchema.extend({ name: z.string().min(1) })),
})
type RegionRaw = z.infer<typeof regionSchema>

const manifestSchema = z.object({
  model: z.object({ chat: z.string().min(1), embedding: z.string().min(1) }),
  tiers: z.object({ lean: z.array(packSchema), core: z.array(packSchema), extended: z.array(packSchema) }),
  maps: mapsSchema.optional(),
  tools: z
    .object({
      // The exact kiwix-tools release that setup installs, and the SHA-256 of its archive for each platform.
      kiwix: z.object({ version: z.string().regex(/^\d+\.\d+\.\d+(-\d+)?$/), sha256: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)) }),
    })
    .optional(),
})

/** One downloadable map: a country-wide overview, or a province, territory or state. */
export interface MapRegion {
  readonly id: string
  readonly name: string
  /** West, south, east, north. */
  readonly bbox: readonly [number, number, number, number]
  readonly maxzoom: number
  readonly sizeGb: number | null
  /** The overview is always installed and never removed. */
  readonly overview: boolean
  readonly country: Country
}

export interface Manifest {
  readonly model: { readonly chat: string; readonly embedding: string }
  readonly packs: readonly Pack[]
  /** The overview first, then the provinces and territories. Empty when the manifest lists no maps. */
  readonly maps: readonly MapRegion[]
  readonly defaultRegions: readonly string[]
  /** The pinned kiwix-tools release; null when the manifest pins none. */
  readonly kiwixTools: { readonly version: string; readonly sha256: Readonly<Record<string, string>> } | null
}

export const packId = (kiwix: string, flavour?: string): string => (flavour ? `${kiwix}/${flavour}` : kiwix)

export function parseManifest(yamlText: string): Manifest {
  const result = manifestSchema.safeParse(parse(yamlText))
  if (!result.success) {
    throw new Error(`Invalid content manifest: ${z.prettifyError(result.error)}`)
  }
  const packs = TIERS.flatMap((tier) =>
    result.data.tiers[tier].map(
      (raw): Pack => ({
        id: packId(raw.kiwix, raw.flavour),
        kiwix: raw.kiwix,
        flavour: raw.flavour ?? '',
        sizeGb: raw.size,
        topic: raw.topic,
        tier,
        ...(raw.replaces ? { replaces: raw.replaces } : {}),
      }),
    ),
  )
  const ids = new Set<string>()
  for (const pack of packs) {
    if (ids.has(pack.id)) throw new Error(`Invalid content manifest: duplicate pack "${pack.id}"`)
    ids.add(pack.id)
  }
  for (const pack of packs) {
    if (pack.replaces && !ids.has(pack.replaces)) {
      throw new Error(`Invalid content manifest: "${pack.id}" replaces unknown pack "${pack.replaces}"`)
    }
  }
  const maps = result.data.maps
  const toRegion = (raw: RegionRaw, overview: boolean, country: Country): MapRegion => ({
    id: raw.id,
    name: raw.name ?? 'Canada overview',
    bbox: raw.bbox,
    maxzoom: raw.maxzoom,
    sizeGb: raw.size ?? null,
    overview,
    country,
  })
  const countryOf = (raw: RegionRaw): Country => {
    const country = raw.country ?? 'ca'
    if (raw.id.startsWith('us-') && country !== 'us') throw new Error(`Invalid content manifest: map "${raw.id}" must have country: us`)
    return country
  }
  const usOverview = maps?.us_overview ? [toRegion(maps.us_overview, true, 'us')] : []
  const regions = maps
    ? [toRegion(maps.overview, true, 'ca'), ...usOverview, ...maps.regions.map((region) => toRegion(region, false, countryOf(region)))]
    : []
  const regionIds = new Set(regions.map((region) => region.id))
  if (regionIds.size !== regions.length) throw new Error('Invalid content manifest: two maps share an id')
  for (const id of maps?.default_regions ?? []) {
    if (!regionIds.has(id)) throw new Error(`Invalid content manifest: default map "${id}" is not listed`)
  }
  return { model: result.data.model, packs, maps: regions, defaultRegions: maps?.default_regions ?? [], kiwixTools: result.data.tools?.kiwix ?? null }
}

export async function loadManifest(file: string): Promise<Manifest> {
  return parseManifest(await fs.readFile(file, 'utf8'))
}

export function isTier(value: unknown): value is Tier {
  return typeof value === 'string' && (TIERS as readonly string[]).includes(value)
}

export interface TierSelection {
  /** Packs that should be present once the tier is installed. */
  readonly wanted: readonly Pack[]
  /** Packs of lower tiers that a wanted pack supersedes. */
  readonly superseded: readonly Pack[]
}

/** A tier contains every tier below it, minus packs that a higher pack replaces. */
export function selectTier(manifest: Manifest, tier: Tier): TierSelection {
  const included = manifest.packs.filter((pack) => TIERS.indexOf(pack.tier) <= TIERS.indexOf(tier))
  const replacedIds = new Set(included.flatMap((pack) => (pack.replaces ? [pack.replaces] : [])))
  return {
    wanted: included.filter((pack) => !replacedIds.has(pack.id)),
    superseded: included.filter((pack) => replacedIds.has(pack.id)),
  }
}

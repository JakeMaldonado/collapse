import fs from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import type { SearchPlanBlock } from './blocks/types'
import { ITEM_CATEGORIES, keywords } from './inventory'

const text = (max: number) => z.string().trim().min(1).max(max)
const profileSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]+$/),
  name: text(80),
  aliases: z.array(text(80)).min(1),
  status: z.enum(['draft', 'reviewed']),
  sources: z.array(text(300)),
  hazards: z.array(text(400)).default([]),
  zones: z
    .array(
      z.strictObject({
        name: text(80),
        where: z.string().trim().max(300).default(''),
        items: z
          .array(
            // Strict: a stray key means a mistyped field or a value split by an unquoted comma.
            z.strictObject({
              name: text(120),
              use: text(300),
              priority: z.enum(['critical', 'important', 'useful']),
              category: z.enum(ITEM_CATEGORIES).default('other'),
              shelf_life: z.string().trim().max(300).default(''),
              hazards: z.string().trim().max(300).default(''),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
})
export type LocationProfile = z.infer<typeof profileSchema>

export function parseLocationProfile(yamlText: string): LocationProfile {
  const result = profileSchema.safeParse(parse(yamlText))
  if (!result.success) throw new Error(`Invalid location profile: ${z.prettifyError(result.error)}`)
  return result.data
}

/** Loads every profile in a folder. A file that does not parse is skipped and named, not fatal. */
export async function loadLocationProfiles(dir: string): Promise<{ profiles: LocationProfile[]; problems: string[] }> {
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => /\.ya?ml$/.test(name)).sort()
  const profiles: LocationProfile[] = []
  const problems: string[] = []
  for (const name of names) {
    try {
      profiles.push(parseLocationProfile(await fs.readFile(path.join(dir, name), 'utf8')))
    } catch (error) {
      problems.push(`${name}: ${(error as Error).message}`)
    }
  }
  return { profiles, problems }
}

/** Finds the profile for a kind of place named in free text, such as "an abandoned pharmacy". */
export function findLocationProfile(profiles: readonly LocationProfile[], text: string): LocationProfile | null {
  const words = keywords(text)
  const mentions = (alias: string): boolean => {
    const wanted = keywords(alias)
    // All the alias's words, next to each other and in order.
    return words.some((_, start) => wanted.every((word, offset) => words[start + offset] === word))
  }
  // The longest matching alias wins, so "hardware and auto store" beats "store".
  const candidates = profiles.flatMap((profile) => [profile.name, ...profile.aliases].filter(mentions).map((alias) => ({ profile, length: keywords(alias).length })))
  return candidates.sort((a, b) => b.length - a.length)[0]?.profile ?? null
}

const PRIORITY_ORDER = { critical: 0, important: 1, useful: 2 } as const

/** The search plan for a kind of place, built from its profile by the app. */
export function searchPlanFromProfile(profile: LocationProfile): SearchPlanBlock {
  return {
    type: 'search_plan',
    location: profile.name,
    origin: profile.status,
    hazards: profile.hazards,
    sources: profile.sources,
    zones: profile.zones.map((zone) => ({
      name: zone.name,
      where: zone.where,
      items: [...zone.items].sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]).map((item) => ({ name: item.name, use: item.use, priority: item.priority, category: item.category, shelfLife: item.shelf_life, hazards: item.hazards })),
    })),
  }
}

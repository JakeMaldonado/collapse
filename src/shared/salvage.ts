import { inaccessible } from './inventoryLocations'
import fs from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { ITEM_CATEGORIES, expiryStatus, keywords, type InventoryItem } from './inventory'
import type { OwnedObject, RecipeInputStatus, RecipeStatus, SalvageBreakdown, SalvageComponent } from './salvageTypes'

const text = (max: number) => z.string().trim().min(1).max(max)
const componentSchema = z.strictObject({
  name: text(120),
  material: text(200),
  quantity: z.number().positive().max(100_000),
  unit: z.string().trim().max(30).default(''),
  uses: z.array(text(300)).min(1),
  tools: z.array(text(120)).default([]),
  difficulty: z.enum(['easy', 'moderate', 'hard']),
  hazards: z.string().trim().max(400).default(''),
  category: z.enum(ITEM_CATEGORIES).default('materials'),
})
const classSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]+$/),
  name: text(80),
  status: z.enum(['draft', 'reviewed']),
  sources: z.array(text(300)),
  aliases: z.array(text(80)).min(1),
  hazards: z.array(text(400)).default([]),
  variants: z.array(z.strictObject({ match: z.array(text(40)).min(1), note: text(500), components: z.array(componentSchema).default([]) })).default([]),
  components: z.array(componentSchema).min(1),
})
const recipeSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]+$/),
  name: text(120),
  status: z.enum(['draft', 'reviewed']),
  sources: z.array(text(300)),
  makes: text(300),
  inputs: z.array(z.strictObject({ need: text(120), accepts: z.array(text(120)).min(1), substitutes: z.array(text(120)).default([]), quantity: z.number().positive().optional() })).min(1),
  tools: z.array(text(120)).default([]),
  summary: text(1000),
  hazards: z.array(text(400)).default([]),
})
export type ObjectClass = z.infer<typeof classSchema>
export type Recipe = z.infer<typeof recipeSchema>

export const parseObjectClass = (yamlText: string): ObjectClass => {
  const result = classSchema.safeParse(parse(yamlText))
  if (!result.success) throw new Error(`Invalid object class: ${z.prettifyError(result.error)}`)
  return result.data
}
export const parseRecipe = (yamlText: string): Recipe => {
  const result = recipeSchema.safeParse(parse(yamlText))
  if (!result.success) throw new Error(`Invalid recipe: ${z.prettifyError(result.error)}`)
  return result.data
}

async function loadFolder<T>(dir: string, read: (yamlText: string) => T): Promise<{ entries: T[]; problems: string[] }> {
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => /\.ya?ml$/.test(name)).sort()
  const entries: T[] = []
  const problems: string[] = []
  for (const name of names) {
    try {
      entries.push(read(await fs.readFile(path.join(dir, name), 'utf8')))
    } catch (error) {
      problems.push(`${name}: ${(error as Error).message}`)
    }
  }
  return { entries, problems }
}
export const loadObjectClasses = (dir: string) => loadFolder(dir, parseObjectClass)
export const loadRecipes = (dir: string) => loadFolder(dir, parseRecipe)

/** True when the words of `phrase` appear in `words`, next to each other and in order. */
const mentions = (words: readonly string[], phrase: string): boolean => {
  const wanted = keywords(phrase)
  return wanted.length > 0 && words.some((_, start) => wanted.every((word, offset) => words[start + offset] === word))
}

/** Maps what the person called an object ("my RAV4", "Toyota RAV4 hybrid") to a catalogue class. */
export function findObjectClass(classes: readonly ObjectClass[], named: string): ObjectClass | null {
  const words = keywords(named)
  const candidates = classes.flatMap((entry) => [entry.name, ...entry.aliases].filter((alias) => mentions(words, alias)).map((alias) => ({ entry, length: keywords(alias).length })))
  return candidates.sort((a, b) => b.length - a.length)[0]?.entry ?? null
}

/** Every catalogue class named in a sentence, each with the words it was named by ("RAV4 hybrid"). */
export function findObjectClasses(classes: readonly ObjectClass[], sentence: string): { entry: ObjectClass; named: string }[] {
  const words = keywords(sentence)
  return classes.flatMap((entry) => {
    const alias = [entry.name, ...entry.aliases].filter((candidate) => mentions(words, candidate)).sort((a, b) => keywords(b).length - keywords(a).length)[0]
    if (!alias) return []
    const variant = entry.variants.flatMap((item) => item.match).find((term) => mentions(words, term))
    return [{ entry, named: variant ? `${alias} ${variant}` : alias }]
  })
}

const toComponent = (component: z.infer<typeof componentSchema>, removed: ReadonlySet<string>): SalvageComponent => ({ ...component, removed: removed.has(component.name) })

/** The breakdown of a named object from its catalogue class, with the notes and parts of its variant applied. */
export function breakdownFor(entry: ObjectClass, named: string, removed: readonly string[] = []): SalvageBreakdown {
  const words = keywords(named)
  const variants = entry.variants.filter((variant) => variant.match.some((term) => mentions(words, term)))
  const gone = new Set(removed)
  return {
    object: named.trim(),
    className: entry.name,
    origin: entry.status,
    hazards: entry.hazards,
    variantNotes: variants.map((variant) => variant.note),
    components: [...variants.flatMap((variant) => variant.components), ...entry.components].map((component) => toComponent(component, gone)),
    sources: entry.sources,
  }
}

/** The breakdown of an object the person owns: from the catalogue, or the generated one they accepted. */
export function breakdownOfOwned(object: OwnedObject, classes: readonly ObjectClass[]): SalvageBreakdown | null {
  const entry = findObjectClass(classes, object.name)
  if (entry) return breakdownFor(entry, object.name, object.removed)
  if (!object.breakdown) return null
  const gone = new Set(object.removed)
  return { ...object.breakdown, components: object.breakdown.components.map((component) => ({ ...component, removed: gone.has(component.name) })) }
}

interface Available {
  readonly label: string
  readonly names: readonly string[]
}

/**
 * Decides, in code, which recipes the person can make from their inventory and from the parts
 * still inside the objects they own. Damaged, expired and used-up items do not count.
 */
export function whatCanBeMade(recipes: readonly Recipe[], inventory: readonly InventoryItem[], objects: readonly OwnedObject[], classes: readonly ObjectClass[], today: Date): RecipeStatus[] {
  const stock: Available[] = inventory
    .filter((item) => !inaccessible(item.location) && item.quantity > 0 && item.condition !== 'damaged' && expiryStatus(item.expiry, today) !== 'expired')
    .map((item) => ({ label: item.name, names: [item.name] }))
  const parts: Available[] = objects.filter(object => !inaccessible(object.location)).flatMap((object) => {
    const breakdown = breakdownOfOwned(object, classes)
    return (breakdown?.components ?? []).filter((component) => !component.removed).map((component) => ({ label: `${component.name} (in your ${object.name})`, names: [component.name, component.material] }))
  })
  const available = [...stock, ...parts]
  // An item covers an input only when it is what the recipe names: every word of the accepted name is in the item's name.
  const covers = (name: string, want: string): boolean => {
    const have = new Set(keywords(name))
    const needed = keywords(want)
    return needed.length > 0 && needed.every((word) => have.has(word))
  }
  const sources = (wanted: readonly string[]): string[] => available.filter((entry) => entry.names.some((name) => wanted.some((want) => covers(name, want)))).map((entry) => entry.label)

  const rank = { possible: 0, 'possible-with-substitute': 1, 'missing-inputs': 2 } as const
  return recipes
    .map((recipe): RecipeStatus => {
      const inputs = recipe.inputs.map((input): RecipeInputStatus => {
        const direct = sources(input.accepts)
        if (direct.length > 0) return { need: input.need, status: 'have', from: direct }
        const standIn = sources(input.substitutes)
        return standIn.length > 0 ? { need: input.need, status: 'substitute', from: standIn } : { need: input.need, status: 'missing', from: [] }
      })
      const status = inputs.some((input) => input.status === 'missing') ? 'missing-inputs' : inputs.some((input) => input.status === 'substitute') ? 'possible-with-substitute' : 'possible'
      return { id: recipe.id, name: recipe.name, makes: recipe.makes, status, inputs, tools: recipe.tools, summary: recipe.summary, hazards: recipe.hazards, origin: recipe.status }
    })
    .sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name))
}

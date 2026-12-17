import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { ITEM_CATEGORIES, ITEM_CONDITIONS, type InventoryItem } from '../shared/inventory'
import { itemFields, itemInput } from '../shared/inventorySchema'
import type { OwnedObject, SalvageBreakdown } from '../shared/salvageTypes'

const storedItem = z.object({
  id: z.string(),
  addedAt: z.string(),
  name: z.string(),
  category: z.enum(ITEM_CATEGORIES),
  quantity: z.number(),
  unit: z.string(),
  condition: z.enum(ITEM_CONDITIONS),
  location: z.string(),
  expiry: z.string(),
  notes: z.string(),
})
const text = (max: number) => z.string().max(max)
const storedComponent = z.object({
  name: z.string().trim().min(1).max(120),
  material: text(200).default(''),
  quantity: z.number().positive().max(100_000).default(1),
  unit: text(20).default(''),
  uses: z.array(text(300)).max(8).default([]),
  tools: z.array(text(120)).max(8).default([]),
  difficulty: z.enum(['easy', 'moderate', 'hard']).default('moderate'),
  hazards: text(400).default(''),
  category: text(40).default('other'),
  removed: z.boolean().default(false),
})
/** A breakdown the person accepted for an object the catalogue does not know. Whatever was sent, it stays labelled as generated. */
export const storedBreakdown = z
  .object({
    object: z.string().trim().min(1).max(120),
    hazards: z.array(text(400)).max(10).default([]),
    sources: z.array(text(300)).max(20).default([]),
    components: z.array(storedComponent).min(1).max(40),
  })
  .transform((value): SalvageBreakdown => ({ ...value, className: '', origin: 'generated', variantNotes: [] }))
const objectFields = { id: z.string(), name: z.string(), location: z.string(), addedAt: z.string(), removed: z.array(z.string()) }
// A breakdown in the file that is no longer well formed is dropped rather than stopping everything from loading.
const storedObject = z.object({ ...objectFields, breakdown: storedBreakdown.optional().catch(undefined) })
const fileSchema = z.object({ version: z.literal(1), items: z.array(storedItem), objects: z.array(storedObject).default([]) })

const itemChanges = [
  z.object({ op: z.literal('add'), item: itemInput }),
  // A change carries only the fields being changed; nothing else on the item is touched.
  z.object({ op: z.literal('update'), id: z.string().min(1), item: itemFields.partial() }),
  z.object({ op: z.literal('remove'), id: z.string().min(1) }),
] as const

/** A change to one item. This is all the assistant may suggest. */
export const itemChange = z.discriminatedUnion('op', [...itemChanges])
export type ItemChange = z.infer<typeof itemChange>

/** Any change to the inventory, including the whole objects the person adds and takes apart themselves. */
export const inventoryChange = z.discriminatedUnion('op', [
  ...itemChanges,
  // A whole object: a vehicle, a laptop, a generator.
  z.object({ op: z.literal('add_object'), name: z.string().trim().min(1).max(120), location: z.string().trim().max(120).default(''), breakdown: storedBreakdown.optional() }),
  z.object({ op: z.literal('remove_object'), id: z.string().min(1) }),
  // A part taken out of an object: it becomes an inventory item and is marked as removed from the object.
  z.object({ op: z.literal('take_component'), objectId: z.string().min(1), component: z.string().min(1).max(120), item: itemInput }),
])
export type InventoryChange = z.infer<typeof inventoryChange>
export type InventoryChangeInput = z.input<typeof inventoryChange>

export interface InventoryStore {
  list(): Promise<InventoryItem[]>
  objects(): Promise<OwnedObject[]>
  /** Applies changes together: all of them, or none if any is invalid. */
  apply(changes: readonly unknown[]): Promise<InventoryItem[]>
}

/** The person's supplies, kept in one readable JSON file. */
export function createInventoryStore(file: string, now: () => Date = () => new Date()): InventoryStore {
  const read = async (): Promise<{ items: InventoryItem[]; objects: OwnedObject[] }> => {
    let text: string
    try {
      text = await fs.readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { items: [], objects: [] }
      throw error
    }
    const parsed = fileSchema.parse(JSON.parse(text))
    return { items: parsed.items, objects: parsed.objects as OwnedObject[] }
  }
  const list = async (): Promise<InventoryItem[]> => (await read()).items
  let counter = 0
  const newId = (): string => `item-${now().getTime().toString(36)}-${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

  return {
    list,
    objects: async () => (await read()).objects,
    async apply(rawChanges) {
      const changes = rawChanges.map((change) => inventoryChange.parse(change))
      let { items, objects } = await read()
      const stamp = now().toISOString()
      for (const change of changes) {
        if (change.op === 'add') items = [...items, { ...change.item, id: newId(), addedAt: stamp }]
        else if (change.op === 'add_object') {
          objects = [...objects, { id: newId().replace('item-', 'object-'), name: change.name, location: change.location, addedAt: stamp, removed: [], ...(change.breakdown ? { breakdown: change.breakdown } : {}) }]
        } else if (change.op === 'remove_object') {
          if (!objects.some((object) => object.id === change.id)) throw new Error('That object is no longer in the inventory.')
          objects = objects.filter((object) => object.id !== change.id)
        } else if (change.op === 'take_component') {
          const owner = objects.find((object) => object.id === change.objectId)
          if (!owner) throw new Error('That object is no longer in the inventory.')
          if (owner.removed.includes(change.component)) throw new Error(`${change.component} has already been taken out of the ${owner.name}.`)
          objects = objects.map((object) => (object.id === owner.id ? { ...object, removed: [...object.removed, change.component] } : object))
          items = [...items, { ...change.item, id: newId(), addedAt: stamp }]
        } else {
          if (!items.some((item) => item.id === change.id)) throw new Error('That item is no longer in the inventory.')
          items = change.op === 'remove' ? items.filter((item) => item.id !== change.id) : items.map((item) => (item.id === change.id ? { ...item, ...change.item } : item))
        }
      }
      await fs.mkdir(path.dirname(file), { recursive: true })
      const temp = `${file}.${process.pid}.tmp`
      await fs.writeFile(temp, `${JSON.stringify({ version: 1, items, objects }, null, 2)}\n`)
      await fs.rename(temp, file)
      return items
    },
  }
}

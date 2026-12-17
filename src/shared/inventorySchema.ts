import { z } from 'zod'
import { ITEM_CATEGORIES, ITEM_CONDITIONS } from './inventory'

// Kept apart from inventory.ts so the window, which only needs the types and the matching rules,
// does not load the validation library.
const DATE = /^\d{4}-\d{2}-\d{2}$/
const isDateOrEmpty = (value: string): boolean => value === '' || (DATE.test(value) && !Number.isNaN(Date.parse(value)))

/** The fields of an item, with no defaults: used as they are for a change to an existing item. */
export const itemFields = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(ITEM_CATEGORIES),
  quantity: z.number().min(0).max(1_000_000),
  unit: z.string().trim().max(30),
  condition: z.enum(ITEM_CONDITIONS),
  /** Where it is kept: a room, a vehicle, a cache. */
  location: z.string().trim().max(120),
  /** Expiry date as YYYY-MM-DD, or empty when it does not expire. */
  expiry: z.string().trim().refine(isDateOrEmpty, 'must be a date like 2027-03-31'),
  notes: z.string().trim().max(1000),
})

/** What a person, or the assistant, supplies to describe a new item: only the name is required. */
export const itemInput = itemFields.extend({
  category: itemFields.shape.category.default('other'),
  quantity: itemFields.shape.quantity.default(1),
  unit: itemFields.shape.unit.default(''),
  condition: itemFields.shape.condition.default('unknown'),
  location: itemFields.shape.location.default(''),
  expiry: itemFields.shape.expiry.default(''),
  notes: itemFields.shape.notes.default(''),
})
export type ItemInput = z.input<typeof itemInput>

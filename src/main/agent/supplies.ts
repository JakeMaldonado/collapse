import { z } from 'zod'
import type { SuppliesInput } from '../../shared/blocks/schema'
import type { Proposal, ProposalChange, SuppliesBlock } from '../../shared/blocks/types'
import { CATEGORY_LABELS, expiryStatus, ITEM_CATEGORIES, type InventoryItem } from '../../shared/inventory'
import { itemInput } from '../../shared/inventorySchema'
import type { ItemChange } from '../inventory'
import type { ProposalBook } from '../proposals'
import type { Chat } from './ollamaClient'

import { allocateSupplies, unavailableReason } from '../../shared/inventoryAllocation'

/** Keep ordered requirements together so a lot cannot be promised twice. */
export function buildSupplies(input: SuppliesInput, inventory: readonly InventoryItem[], today: Date): SuppliesBlock {
  const needs = input.items.map(item => ({
    name: item.name, quantity: item.quantity ?? null, unit: item.unit ?? '',
    substitutes: item.substitutes ?? [], priority: item.priority ?? 'important', why: item.why ?? '',
  }))
  return { type: 'supplies', title: input.title ?? '', lines: allocateSupplies(needs, inventory, today) }
}

const describeItem = (item: { quantity?: number | undefined; unit?: string | undefined; category?: string | undefined; notes?: string | undefined; location?: string | undefined; expiry?: string | undefined; condition?: string | undefined }): string =>
  [
    item.quantity !== undefined ? `${item.quantity}${item.unit ? ` ${item.unit}` : ''}` : null,
    item.category ? CATEGORY_LABELS[item.category as keyof typeof CATEGORY_LABELS] : null,
    item.condition && item.condition !== 'unknown' ? item.condition : null,
    item.location ? `kept: ${item.location}` : null,
    item.expiry ? `expires ${item.expiry}` : null,
    item.notes || null,
  ]
    .filter(Boolean)
    .join(' · ')

/** Describes inventory changes so the person can see exactly what accepting would do. */
export function describeChanges(changes: readonly ItemChange[], inventory: readonly InventoryItem[]): ProposalChange[] {
  return changes.map((change): ProposalChange => {
    if (change.op === 'add') return { label: `Add ${change.item.name}`, detail: describeItem(change.item), payload: change }
    const existing = inventory.find((item) => item.id === change.id)
    if (!existing) throw new Error(`There is no inventory item with id "${change.id}". Use an id from list_inventory.`)
    if (change.op === 'remove') return { label: `Remove ${existing.name}`, detail: describeItem(existing), payload: change }
    const fields = Object.entries(change.item).filter(([key, value]) => existing[key as keyof InventoryItem] !== value)
    const detail = fields.map(([key, value]) => {
      const old = existing[key as keyof InventoryItem]
      if (key === 'quantity' && fields.length === 1) return String(value)
      return `${key} · ${old === '' ? 'empty' : old} → ${value === '' ? 'cleared' : value}`
    }).join(' · ')
    const previous = fields.length === 1 && fields[0]?.[0] === 'quantity'
      ? `Quantity · ${existing.quantity} ${existing.unit}`.trim() : undefined
    return { label: `Change ${existing.name}`, previous, detail: detail || 'no change', payload: change }
  })
}

export function proposeItemChanges(book: ProposalBook, summary: string, changes: readonly ItemChange[], inventory: readonly InventoryItem[]): Proposal {
  return book.create('inventory', summary, describeChanges(changes, inventory))
}

/** The inventory as the model reads it: compact, with the flags that matter for planning. */
export function inventoryForModel(items: readonly InventoryItem[], today: Date) {
  return items.map((item) => {
    const expiry = expiryStatus(item.expiry, today)
    const review = unavailableReason(item, today)
    return {
      ...(review ? { excludeUntilChecked: review } : {}),
      id: item.id,
      name: item.name,
      category: item.category,
      quantity: item.quantity,
      ...(item.unit ? { unit: item.unit } : {}),
      ...(item.condition !== 'unknown' ? { condition: item.condition } : {}),
      ...(item.location ? { location: item.location } : {}),
      ...(item.expiry ? { expiry: item.expiry } : {}),
      ...(expiry === 'expired' ? { flag: 'EXPIRED' } : expiry === 'soon' ? { flag: 'expires within 30 days' } : {}),
      ...(item.notes ? { notes: item.notes } : {}),
    }
  })
}

const parsedList = z.object({ items: z.array(itemInput).max(200) })
const LIST_SCHEMA = z.toJSONSchema(
  z.object({
    items: z.array(
      z.object({
        name: z.string(),
        category: z.enum(ITEM_CATEGORIES),
        quantity: z.number(),
        unit: z.string(),
        condition: z.enum(['new', 'good', 'worn', 'damaged', 'unknown']),
        location: z.string(),
        expiry: z.string(),
        notes: z.string(),
      }),
    ),
  }),
  { target: 'draft-7' },
) as Record<string, unknown>

const LIST_SYSTEM = [
  'You turn a person\'s free-text list of supplies into structured inventory items. Reply with JSON only.',
  'One item per distinct thing. Keep the person\'s own words for the name, without the quantity.',
  '"quantity" is a number (1 if not stated); "unit" is what the quantity counts (L, kg, cans, pairs…), or "" if none.',
  `"category" is one of: ${ITEM_CATEGORIES.join(', ')}.`,
  '"condition" is "unknown" unless the person says. "location" and "notes" are "" unless stated.',
  '"expiry" is a date as YYYY-MM-DD only if the person gives one; otherwise "". Never guess an expiry date.',
  'Do not add items the person did not list.',
].join('\n')

/** Asks the model to read a pasted list. The result is only a suggestion until the person accepts it. */
export async function parseSupplyList(text: string, chat: Chat, model: string, numCtx: number, signal: AbortSignal): Promise<ItemChange[]> {
  const reply = await chat({ model, numCtx, format: LIST_SCHEMA, messages: [{ role: 'system', content: LIST_SYSTEM }, { role: 'user', content: text }] }, () => {}, signal)
  let data: unknown
  try {
    data = JSON.parse(reply.content)
  } catch {
    throw new Error('The model did not return a list that could be read. Try again, or add the items by hand.')
  }
  const parsed = parsedList.safeParse(data)
  if (!parsed.success) throw new Error('The model returned a list in the wrong shape. Try again, or add the items by hand.')
  // An expiry the model made up in the wrong form is dropped rather than trusted.
  return parsed.data.items.map((item): ItemChange => ({ op: 'add', item }))
}

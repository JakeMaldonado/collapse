export const ITEM_CATEGORIES = ['water', 'food', 'medical', 'shelter', 'clothing', 'fire-fuel', 'tools', 'power', 'comms', 'navigation', 'hygiene', 'hunting', 'materials', 'other'] as const
export type ItemCategory = (typeof ITEM_CATEGORIES)[number]
export const CATEGORY_LABELS: Record<ItemCategory, string> = {
  water: 'Water', food: 'Food', medical: 'Medical', shelter: 'Shelter', clothing: 'Clothing', 'fire-fuel': 'Fire and fuel', tools: 'Tools',
  power: 'Power', comms: 'Radio and signalling', navigation: 'Navigation', hygiene: 'Hygiene', hunting: 'Hunting and fishing', materials: 'Materials', other: 'Other',
}
export const ITEM_CONDITIONS = ['new', 'good', 'worn', 'damaged', 'unknown'] as const
export type ItemCondition = (typeof ITEM_CONDITIONS)[number]

/** One thing the person has. */
export interface InventoryItem {
  readonly id: string
  readonly addedAt: string
  readonly name: string
  readonly category: ItemCategory
  readonly quantity: number
  readonly unit: string
  readonly condition: ItemCondition
  /** Where it is kept: a room, a vehicle, a cache. */
  readonly location: string
  /** Expiry date as YYYY-MM-DD, or empty when it does not expire. */
  readonly expiry: string
  readonly notes: string
}

export const EXPIRY_WARNING_DAYS = 30
const DAY_MS = 86_400_000
export type ExpiryStatus = 'none' | 'ok' | 'soon' | 'expired'

/** Use a local calendar day. Subtract UTC day ordinals so DST cannot change a day count. */
export function validExpiry(value: string): boolean {
  if (value === '') return true
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(value)
}

/** Whether an item has expired, will within 30 days, or is fine. */
export function expiryStatus(expiry: string, today: Date): ExpiryStatus {
  if (expiry === '') return 'none'
  if (!validExpiry(expiry)) return 'expired'
  const days = Math.floor((Date.parse(`${expiry}T00:00:00Z`) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / DAY_MS)
  return days < 0 ? 'expired' : days <= EXPIRY_WARNING_DAYS ? 'soon' : 'ok'
}

// Words that say nothing about what a thing is.
const FILLER = new Set(['a', 'an', 'the', 'of', 'for', 'and', 'or', 'with', 'in', 'to', 'some', 'spare', 'extra', 'pack', 'packs', 'box', 'boxes', 'bottle', 'bottles', 'can', 'cans', 'roll', 'rolls', 'pair', 'pairs', 'set', 'sets', 'kit'])

/** The meaningful words of a name, lower-cased and with plain plurals removed. */
export function keywords(name: string): string[] {
  const words = name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const singular = (word: string): string => (word.length > 3 && word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.length > 3 && /(ches|shes|xes|ses)$/.test(word) ? word.slice(0, -2) : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)
  const kept = words.map(singular).filter((word) => !FILLER.has(word))
  return [...new Set(kept.length > 0 ? kept : words.map(singular))]
}

/** The words that say what a thing is: keywords without numbers and stray single letters (sizes, ratings, units). */
const identity = (name: string): string[] => keywords(name).filter((word) => word.length > 1 && !/^\d+$/.test(word))

const MIN_SHARED_WORDS = 2
const MIN_SHARED_SHARE = 0.6

/**
 * True when an inventory item is the thing asked for. Either all the words of one name are found in
 * the other ("axe" and "splitting axe"), or the two share most of the shorter name's words
 * ("sleeping bags rated -30" and "insulated sleeping bag rated to -20 °C").
 */
export function matches(itemName: string, wanted: string): boolean {
  const have = identity(itemName)
  const want = identity(wanted)
  if (have.length === 0 || want.length === 0) return false
  const shared = want.filter((word) => have.includes(word)).length
  if (shared === want.length || shared === have.length) return true
  return shared >= MIN_SHARED_WORDS && shared / Math.min(have.length, want.length) >= MIN_SHARED_SHARE
}

/** Something a plan or a list calls for. */
export interface Need {
  readonly name: string
  readonly quantity: number | null
  readonly unit: string
  readonly substitutes: readonly string[]
}

export type CoverStatus = 'have' | 'partial' | 'substitute' | 'missing'

export interface Coverage {
  readonly status: CoverStatus
  /** How much is on hand, when the need gave a quantity and the units agree; otherwise null. */
  readonly haveQuantity: number | null
  /** How much is still to get; null when it cannot be worked out as a number. */
  readonly missingQuantity: number | null
  /** The inventory items that count toward the need (or stand in for it). */
  readonly matched: readonly string[]
}

const sameUnit = (a: string, b: string): boolean => keywords(a).join(' ') === keywords(b).join(' ')
const usable = (item: InventoryItem, today: Date): boolean => item.quantity > 0 && item.condition !== 'damaged' && expiryStatus(item.expiry, today) !== 'expired'

/**
 * Legacy fuzzy candidate search. This cannot establish quantities or allocate lots.
 * For all plan and shopping decisions use allocateSupplies and checkedSupplies instead.
 */
export function coverage(need: Need, inventory: readonly InventoryItem[], today: Date): Coverage {
  const stock = inventory.filter((item) => usable(item, today))
  const direct = stock.filter((item) => matches(item.name, need.name))
  if (direct.length > 0) {
    const names = direct.map((item) => item.name)
    const comparable = need.quantity !== null && direct.every((item) => sameUnit(item.unit, need.unit))
    if (!comparable) return { status: 'have', haveQuantity: null, missingQuantity: null, matched: names }
    const have = direct.reduce((sum, item) => sum + item.quantity, 0)
    const missing = Math.max(0, need.quantity! - have)
    return { status: missing > 0 ? 'partial' : 'have', haveQuantity: have, missingQuantity: missing, matched: names }
  }
  const standIns = stock.filter((item) => need.substitutes.some((substitute) => matches(item.name, substitute)))
  if (standIns.length > 0) return { status: 'substitute', haveQuantity: null, missingQuantity: null, matched: standIns.map((item) => item.name) }
  return { status: 'missing', haveQuantity: 0, missingQuantity: need.quantity, matched: [] }
}

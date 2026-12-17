import { ITEM_CONDITIONS, type InventoryItem, type ItemCondition } from './inventory'
import { measurable, unavailableReason } from './inventoryAllocation'
import { accessLabel, accessibleLabel, inaccessible } from './inventoryLocations'

export type StockAction =
  | { readonly kind:'use'; readonly quantity:number }
  | { readonly kind:'move'; readonly quantity:number; readonly destination:string }
  | { readonly kind:'check'; readonly condition:ItemCondition }
  | { readonly kind:'access' }

const NOTE_LIMIT = 1000
const PLACE_LIMIT = 120
const SCALE = 1_000_000

/** This is a single lot and one user-supplied household rate in that lot's unit. */
export function duration(item: InventoryItem, daily: number, today: Date): number | null {
  if (item.category === 'medical' || !item.unit || unavailableReason(item, today) || !measurable(daily)) return null
  return Math.floor(Math.round(item.quantity * SCALE) / Math.round(daily * SCALE))
}

function locationLabel(text: string): string {
  const location = text.trim()
  if (!location || location.length > PLACE_LIMIT) throw new Error('Choose a place with a label of up to 120 characters.')
  return location
}

function record(item: InventoryItem, date: Date, message: string): string {
  const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  const notes = [item.notes, stamp + ' · ' + message].filter(Boolean).join('\n')
  if (notes.length > NOTE_LIMIT) throw new Error('Copy older item notes to Notes and shorten this entry before saving another change.')
  return notes
}

/** The inventory store validates the complete batch and writes both sides together. */
export function adjustStock(item: InventoryItem, action: StockAction, date: Date) {
  const update = (changes: Partial<InventoryItem>) => ({ op:'update' as const, id:item.id, item:changes })
  if (action.kind === 'check') {
    if (!ITEM_CONDITIONS.includes(action.condition)) throw new Error('Choose the current condition.')
    return [update({ condition:action.condition, notes:record(item, date, 'Checked · ' + action.condition) })]
  }
  if (action.kind === 'access') {
    const raw = accessLabel(item.location, inaccessible(item.location))
    const location = raw ? locationLabel(raw) : ''
    if (inaccessible(location) && !accessibleLabel(location)) throw new Error('Add a storage location before marking this lot unavailable.')
    return [update({ location })]
  }
  if (!measurable(action.quantity) || !measurable(item.quantity) || action.quantity > item.quantity)
    throw new Error('Enter a positive amount within this lot, up to six decimal places.')
  const left = (Math.round(item.quantity * SCALE) - Math.round(action.quantity * SCALE)) / SCALE
  const amount = [action.quantity, item.unit].filter(Boolean).join(' ')
  if (action.kind === 'use') return [update({ quantity:left, notes:record(item, date, 'Used ' + amount) })]

  const location = locationLabel(action.destination)
  if (location.toLowerCase() === item.location.toLowerCase()) throw new Error('Choose another destination.')
  const notes = record(item, date, 'Moved ' + amount + ' to ' + location)
  if (left === 0) return [update({ location, notes })]
  const { id: _id, addedAt: _added, ...base } = item
  const moved = record(item, date, 'Received ' + amount + ' from ' + (item.location || 'unlabelled stock'))
  return [update({ quantity:left, notes }), { op:'add' as const, item:{ ...base, quantity:action.quantity, location, notes:moved } }]
}

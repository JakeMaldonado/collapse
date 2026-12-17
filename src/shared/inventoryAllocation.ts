import type { SupplyLine } from './blocks/types'
import type { Plan, PlanNeed } from './plan'
import { coverage, expiryStatus, matches, validExpiry, type InventoryItem } from './inventory'
import { inaccessible } from './inventoryLocations'

const priority = { critical: 0, important: 1, useful: 2 }
const status = { missing: 0, partial: 1, substitute: 2, have: 3 }
const nameOf = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()
const sameName = (item: InventoryItem, need: PlanNeed) => nameOf(item.name) === nameOf(need.name)
const sameUnit = (item: InventoryItem, need: PlanNeed) => item.unit.trim() === need.unit.trim()
const SCALE = 1_000_000
export const measurable = (amount: number) =>
  Number.isFinite(amount) && amount > 0 && amount <= 1_000_000 && Math.round(amount * SCALE) / SCALE === amount

export function unavailableReason(item: InventoryItem, date: Date): string {
  if (inaccessible(item.location)) return 'marked unavailable'
  if (!validExpiry(item.expiry)) return 'check expiry date'
  if (expiryStatus(item.expiry, date) === 'expired') return 'expired'
  if (item.quantity === 0) return 'depleted'
  if (!measurable(item.quantity)) return 'check quantity'
  if (item.condition !== 'new' && item.condition !== 'good') return 'condition ' + item.condition
  return ''
}

export function planNeeds(plan: Plan): PlanNeed[] {
  const taskNames = plan.phases.flatMap(phase => phase.tasks.flatMap(task => task.supplies))
  const unique = new Map(taskNames.map(text => [nameOf(text), text]))
  const extra = [...unique].filter(([key]) => key && !plan.supplies.some(need => nameOf(need.name) === key))
  return [...plan.supplies, ...extra.map(([, name]): PlanNeed => ({
    name, quantity: null, unit: '', priority: 'important', why: 'Listed in a task. Check the amount needed.', substitutes: [],
  }))]
}

function issue(item: InventoryItem, need: PlanNeed, date: Date): string {
  if (!sameName(item, need)) return 'check exact item'
  if (!sameUnit(item, need)) return 'check units'
  if (need.quantity === null || !measurable(need.quantity)) return 'check amount needed'
  return unavailableReason(item, date)
}

const identify = (item: InventoryItem) => item.name + (item.location ? ' · ' + item.location : '') + ' · ' + item.id.slice(-6)
const amount = (n: number, unit: string) => [n, unit].filter(part => part !== '').join(' ')
const MAX_HINTS = 6

/** Allocate exact lots once, in priority order. Substitutes and loosely related names are hints only. */
function allocate(need: PlanNeed, stock: readonly InventoryItem[], date: Date, duplicates: ReadonlySet<string>) {
  const required = need.quantity !== null && measurable(need.quantity) ? Math.round(need.quantity * SCALE) : null
  let short = required
  const review: string[] = []
  const counted: string[] = []
  const next = stock.map(item => {
    const related = sameName(item, need) || matches(item.name, need.name)
    const alternative = !related && need.substitutes.some(sub => matches(item.name, sub))
    if (!related && !alternative) return item
    const reason = duplicates.has(item.id) ? 'duplicate stock record' : alternative ? 'possible substitute only' : issue(item, need, date)
    if (reason || short === null) {
      if (review.length < MAX_HINTS) review.push(`${identify(item)} (${amount(item.quantity, item.unit)}) · ${reason}`)
      return item
    }
    if (!short) return item
    const available = Math.round(item.quantity * SCALE)
    const take = Math.min(available, short)
    short -= take
    counted.push(`${amount(take / SCALE, item.unit)} from ${identify(item)}`)
    return { ...item, quantity: (available - take) / SCALE }
  })
  const have = required === null || short === null ? 0 : (required - short) / SCALE
  const missing = short === null ? null : short / SCALE
  const result: NonNullable<SupplyLine['check']> = {
    status: missing === 0 ? 'have' : have ? 'partial' : 'missing',
    haveQuantity: have, missingQuantity: missing, matched: counted, review,
  }
  return { result, next }
}

/** The recorded column preserves candidate matches for older clients. Only check authorizes an all-set display. */
export function allocateSupplies(needs: readonly PlanNeed[], inventory: readonly InventoryItem[], date: Date): SupplyLine[] {
  const ids = new Set<string>()
  const duplicates = new Set<string>()
  for (const item of inventory) {
    if (ids.has(item.id) || !item.id) duplicates.add(item.id)
    ids.add(item.id)
  }
  let remaining = [...inventory]
  return [...needs].sort((a,b) => priority[a.priority] - priority[b.priority]).map(need => {
    const eligible = remaining.filter(item => !inaccessible(item.location) && !duplicates.has(item.id))
    const candidates = eligible.filter(item => sameUnit(item, need) && (sameName(item, need) || !need.unit))
    const recorded = coverage(need, candidates, date)
    const match = recorded.status === 'missing'
      ? coverage(need, eligible.filter(item => !matches(item.name, need.name)), date)
      : recorded
    const { result, next } = allocate(need, remaining, date, duplicates)
    remaining = next
    const unsafeBulk = need.unit && match.status === 'have' && result.status !== 'have'
    return { ...need, ...(unsafeBulk ? result : match), check: result }
  }).sort((a,b) => status[a.status] - status[b.status])
}

export function checkedSupplies(lines: readonly SupplyLine[]): SupplyLine[] {
  return lines.map(line => line.check ? { ...line, ...line.check } : line)
    .sort((a,b) => Number(a.status === 'have') - Number(b.status === 'have') ||
      priority[a.priority] - priority[b.priority] || status[a.status] - status[b.status])
}

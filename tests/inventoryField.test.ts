import { expect, it } from 'vitest'
import { buildSupplies, describeChanges } from '../src/main/agent/supplies'
import { planFromInput, planSupplies } from '../src/main/plans'
import { expiryStatus, type InventoryItem } from '../src/shared/inventory'
import { itemInput } from '../src/shared/inventorySchema'

const now = new Date(2026, 11, 17, 23)
const water = { name: 'Water', quantity: 12, unit: 'L', priority: 'critical' as const }
const item = (extra: Partial<InventoryItem> = {}): InventoryItem => ({
  ...itemInput.parse({ name: 'Water', quantity: 6, unit: 'L', condition: 'good' }), id: 'lot-a', addedAt: now.toISOString(), ...extra,
})
const plan = planFromInput({
  title: 'Review', situation: {place:''}, objectives: ['Check supplies'],
  phases: [{ title: 'One', tasks: [{ title: 'Test', supplies: ['Radio', 'Water'] }] }], supplies: [water],
}, 'plan-a', now, () => undefined)

it('REQ-INV-5 filters and unrelated units never cover 12 L in a plan or Ask', () => {
  for (const stock of [
    [item({ name: 'Water filter', unit: 'each', quantity: 1 })],
    [item({ unit: 'mL', quantity: 1 })],
    [item(), item({ id: 'lot-b', unit: 'mL', quantity: 1 })],
    [item({ name: 'Water jug', quantity: 14 })],
  ]) {
    expect(planSupplies(plan, stock, now).find(line => line.name === 'Water')?.status).not.toBe('have')
    expect(buildSupplies({ items: [water] }, stock, now).lines[0]?.status).not.toBe('have')
  }
})
it('REQ-INV-6 allocates the same lot only once and handles task-only supplies', () => {
  const need = { ...water, quantity: 6 }
  const lines = buildSupplies({ items: [need, need] }, [item()], now).lines
  expect(lines.filter(line => line.status === 'have')).toHaveLength(1)
  expect(planSupplies(plan, [item()], now).map(l => l.name).sort()).toEqual(['Radio', 'Water'])
})
it('REQ-INV-4 dates expire after the local day, rejecting impossible dates', () => {
  expect(expiryStatus('2026-12-17', now)).toBe('soon')
  expect(itemInput.safeParse({ name: 'Water', expiry: '2026-02-31' }).success).toBe(false)
  expect(itemInput.safeParse({ name: 'Water', expiry: '2028-02-29' }).success).toBe(true)
})
it('REQ-AI-8 review includes renames and removals of earlier values', () => {
  const change = describeChanges([{ op: 'update', id: 'lot-a', item: { name: 'Empty bottle', notes: '' } }], [item({notes:'old'})])[0]!
  expect(change.detail).toContain('Empty bottle')
  expect(change.detail).toContain('old')
  expect(change.detail).toContain('cleared')
})

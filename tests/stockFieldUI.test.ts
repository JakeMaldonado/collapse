// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import SuppliesBlock from '../src/renderer/src/blocks/SuppliesBlock.vue'
import SuppliesScreen from '../src/renderer/src/screens/SuppliesScreen.vue'
import { allocateSupplies } from '../src/shared/inventoryAllocation'
import type { InventoryItem } from '../src/shared/inventory'
import type { PlanNeed } from '../src/shared/plan'
import { itemInput } from '../src/shared/inventorySchema'

type Need = Pick<PlanNeed,'name' | 'quantity'> & Partial<PlanNeed>
const buildSupplies = ({items}:{items:Need[]}, stock:InventoryItem[], now:Date) => ({
  type:'supplies' as const,title:'Supplies',
  lines:allocateSupplies(items.map(need => ({priority:'important',unit:'',why:'',substitutes:[],...need})), stock, now),
})
const lot = { ...itemInput.parse({ name: 'Water', quantity: 12, unit: 'L', condition: 'good', location: 'Car' }), id: 'item-1', addedAt: new Date().toISOString() }
const inventory = (listInventory = async () => [lot]) => {
  const applyInventory = vi.fn(async () => ({ ok:true, value: [{ ...lot, quantity: 8 }] }))
  const api = { listInventory, applyInventory, listPins: async () => [], listObjects: async () => [], listRecipes: async () => [] }
  Object.assign(window, { lbc: api })
  return applyInventory
}

it('REQ-INV-6 separates suggestions from counted quantities and prioritizes critical gaps', () => {
  const block = buildSupplies({items: [
    { name:'Compass', quantity:1, priority:'useful' },
    { name:'Water', unit:'L', quantity:12, priority:'critical' },
  ]}, [{...lot, quantity:6}, {...lot, id:'b', name:'Water filter', quantity:1, unit:'each'}], new Date())
  const view=mount(SuppliesBlock, {props:{block}})
  expect(view.findAll('[data-supply]')[0]?.attributes('data-supply')).toBe('Water')
  const row=view.get('[data-supply="Water"]')
  expect(row.text()).toContain('Water filter')
  expect(row.text()).toContain('Car')
  expect(row.findAll('td').slice(1).map(c => c.text())).toEqual(['12 L','6 L','6 L'])
})
it('REQ-INV-6 never hides a candidate whose condition has not been checked', () => {
  const block = buildSupplies({items:[{name:'Water',unit:'L', quantity:12}]}, [{...lot, condition:'unknown'}], new Date())
  const view=mount(SuppliesBlock, {props:{block}})
  expect(view.find('[data-supplies-all-set]').exists()).toBe(false)
  expect(view.text()).toContain('condition unknown')
})
it('REQ-INV-1 shows explicit daily use, previews a deduction, and records it once', async () => {
  const save=inventory()
  const view=mount(SuppliesScreen)
  await flushPromises()
  await view.get('[data-rate]').setValue('4')
  expect(view.get('[data-duration]').text()).toContain('3 full days')
  await view.get('[data-amount]').setValue('4')
  expect(view.get('[data-balance]').text()).toContain('8 L')
  expect(save).not.toHaveBeenCalled()
  await view.get('[data-stock-action]').trigger('submit')
  await flushPromises()
  expect(save).toHaveBeenCalledWith([{ op:'update', id:lot.id, item:expect.objectContaining({quantity:8}) }])
  expect(view.get('[data-duration]').text()).toContain('2 full days')
  view.unmount()
})
it('REQ-INV-1 distinguishes unavailable from empty', async () => {
  inventory(async () => {throw new Error('unavailable')})
  const view=mount(SuppliesScreen)
  await flushPromises()
  expect(view.text()).not.toContain('Nothing recorded yet')
  expect(view.text()).toContain('unavailable')
  view.unmount()
})

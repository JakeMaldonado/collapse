import { expect, it } from 'vitest'
import { checkedSupplies } from '../src/shared/inventoryAllocation'
import { adjustStock, duration } from '../src/shared/inventoryOperations'
import { accessLabel, linkedPin, pinLabel } from '../src/shared/inventoryLocations'
import { itemInput } from '../src/shared/inventorySchema'
import { buildSupplies } from '../src/main/agent/supplies'

const now = new Date(2026, 11, 17)
const lot = {...itemInput.parse({name:'Fuel', quantity:2.5, unit:'L', location:'Car', condition:'good'}), id:'lot-1',addedAt:now.toISOString()}
const need = { name:'Fuel', quantity:2.5, unit:'L' }

it('REQ-INV-1 consumes only available amounts and records a check without modifying the input', () => {
  const op = (quantity:number) => adjustStock(lot, {kind:'use', quantity}, now)
  expect(() => op(4)).toThrow()
  expect(() => op(0)).toThrow()
  expect(() => op(NaN)).toThrow()
  expect(op(2.4)).toMatchObject([{op:'update', id:lot.id, item:{quantity:0.1, notes:expect.stringContaining('2.4 L')}}])
  expect(adjustStock(lot, {kind:'check',condition:'damaged'}, now)).toMatchObject([{ item: {condition:'damaged',notes:expect.stringContaining('2026-12-17')} }])
  expect(lot.quantity).toBe(2.5)
})
it('REQ-INV-1 moves a subset atomically without dropping personal notes or changing counts', () => {
  const stock = {...lot, notes:'Spare'}
  const edits = adjustStock(stock, {kind:'move', quantity:1, destination:'Bag'}, now)
  expect(edits).toMatchObject([{op:'update', item:{ quantity:1.5, notes:expect.stringContaining('Spare')}},{op:'add',item:{name:'Fuel',quantity:1, unit:'L', location:'Bag',notes:expect.stringContaining('Spare')}}])
  expect(adjustStock(stock, {kind:'move', quantity:2.5, destination:'Cabin'}, now)).toMatchObject([{op:'update', id:lot.id, item:{location:'Cabin'}}])
})
it('REQ-INV-5 uses the selected lot and explicit positive group rate in matching units', () => {
  expect(duration(lot, 0.5, now)).toBe(5)
  expect(duration(lot, 0, now)).toBeNull()
  expect(duration({...lot, condition:'unknown'}, 1, now)).toBeNull()
  expect(duration({...lot, category:'medical'}, 1, now)).toBeNull()
  expect(duration({...lot, location:accessLabel('Car',false)}, 1, now)).toBeNull()
})
it('REQ-MAP-10 resolves a unique place after renaming or detects an ambiguous or deleted place', () => {
  const pins = [{id:'pin-a',name:'Cabin'},{id:'pin-b',name:'Cabin'}]
  const label = pinLabel(pins[0]!)
  expect(linkedPin('Cabin',pins)).toBeNull()
  expect(linkedPin(label,[{id:'pin-a',name:'Lake'},pins[1]!])).toBe('pin-a')
  expect(linkedPin(label,[pins[1]!])).toBeNull()
})
it('REQ-INV-6 excludes inaccessible lots and uncertain matches, gives critical items first access', () => {
  const stock=[lot,{...lot,id:'other',location:accessLabel('Car',false)}]
  const items=[{...need, priority:'useful' as const},{...need,priority:'critical' as const}]
  const lines=checkedSupplies(buildSupplies({items}, stock, now).lines)
  expect(lines.map(line => [line.priority,line.haveQuantity])).toEqual([['useful',0],['critical',2.5]])
  expect(checkedSupplies(buildSupplies({items:[{name:'Fuel'}]},stock,now).lines)[0]?.status).toBe('missing')
})
it('REQ-INV-6 duplicate record IDs, inaccessible and unknown lots do not create a bulk surplus', () => {
  for (const stock of [
    [lot, lot],
    [{...lot, condition:'unknown' as const}],
    [{...lot, location: accessLabel('Car',false)}],
  ]) {
    const lines = buildSupplies({items:[need]},stock,now).lines
    expect(lines[0]?.status).not.toBe('have')
    expect(checkedSupplies(lines)[0]?.haveQuantity).toBe(0)
  }
})
it('REQ-INV-6 case-sensitive units keep mW distinct from MW and uncertain substitutes remain suggestions', () => {
  const cases = [
    { unit:'mW', name:'Fuel' },
    { unit:'MW', name:'Spare' },
    { unit:'MW', name:'Fuel grade 1' },
  ]
  for (const extra of cases) {
    const lines=checkedSupplies(buildSupplies({items:[{ ...need, unit:'MW', substitutes:['Spare'] }]}, [{...lot,...extra}], now).lines)
    expect(lines[0]?.status).toBe('missing')
    expect(lines[0]?.check?.review.length).toBeGreaterThan(0)
  }
})
it('REQ-INV-1 transfers persist through a restart and failed second halves leave prior stock intact', async () => {
  const { createInventoryStore } = await import('../src/main/inventory')
  const { tempDir } = await import('./helpers')
  const { join } = await import('node:path')
  const { rm } = await import('node:fs/promises')
  const dir = await tempDir()
  try {
    const file = join(dir, 'inventory.json')
    const store = createInventoryStore(file)
    const [first] = await store.apply([{op:'add',item:lot}])
    const edits = adjustStock(first!, {kind:'move', destination:'Bag', quantity:0.5}, now)
    await expect(store.apply([edits[0],{op:'add', item:{name:''}}])).rejects.toThrow()
    expect(await store.list()).toEqual([first])
    await store.apply(edits)
    const restarted = createInventoryStore(file)
    const rows = await restarted.list()
    expect(rows.map(row => [row.location,row.quantity])).toEqual([['Car',2],['Bag',0.5]])
    const updated = await restarted.apply(adjustStock(rows[1]!,{kind:'access'},now))
    expect(checkedSupplies(buildSupplies({items:[need]},updated,now).lines)[0]?.missingQuantity).toBe(0.5)
  } finally {
    await rm(dir, {recursive:true,force:true})
  }
})

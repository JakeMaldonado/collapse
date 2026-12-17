// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SearchPlanBlock from '../src/renderer/src/blocks/SearchPlanBlock.vue'
import type { SearchPlanBlock as SearchPlanData } from '../src/shared/blocks/types'

const item = (name: string, priority: 'critical' | 'important' | 'useful', extra = {}) => ({ name, use: `Use of ${name}`, priority, category: 'medical', shelfLife: '', hazards: '', ...extra })
const PLAN: SearchPlanData = {
  type: 'search_plan',
  location: 'Pharmacy',
  origin: 'draft',
  hazards: ['Read the label.'],
  sources: [],
  zones: [
    { name: 'Front shelves', where: 'Nearest the door.', items: [item('Bandages', 'critical', { shelfLife: 'Years, if dry.' }), item('Pain tablets', 'important', { hazards: 'Overdose harms the liver.' })] },
    { name: 'Dispensary', where: '', items: [item('Antibiotics', 'critical')] },
  ],
}

function mountWith(result: unknown = { ok: true, value: [] }) {
  const calls: unknown[][] = []
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = { applyInventory: async (changes: unknown[]) => (calls.push(changes), result) }
  return { calls, wrapper: mount(SearchPlanBlock, { props: { block: PLAN } }) }
}

describe('search plan block', () => {
  it('REQ-PLAN-6 shows each zone in order with where it is, what to look for, what it is for, priority, shelf life and hazards', () => {
    const { wrapper } = mountWith()
    expect(wrapper.get('.title').text()).toBe('Searching: Pharmacy')
    expect(wrapper.findAll('[data-zone] h3').map((heading) => heading.text())).toEqual(['1. Front shelves', '2. Dispensary'])
    expect(wrapper.get('.where').text()).toBe('Nearest the door.')
    const bandages = wrapper.get('[data-search-item="Bandages"]')
    expect(bandages.text()).toContain('Take first')
    expect(bandages.text()).toContain('Use of Bandages')
    expect(bandages.text()).toContain('Keeps: Years, if dry.')
    expect(wrapper.get('[data-search-item="Pain tablets"] [data-item-hazard]').text()).toBe('Danger: Overdose harms the liver.')
    expect(wrapper.get('[data-search-hazard]').text()).toBe('Read the label.')
  })

  it('REQ-FG-3 REQ-PLAN-7 labels a draft profile as unreviewed and a model-written plan as generated and unverified', () => {
    expect(mountWith().wrapper.get('[data-origin-label]').text()).toBe('Unreviewed draft')
    ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {}
    const generated = mount(SearchPlanBlock, { props: { block: { ...PLAN, origin: 'generated' as const } } })
    expect(generated.get('[data-origin-label]').text()).toBe('Generated, unverified')
    expect(generated.text()).toContain('nobody has checked it')
    const reviewed = mount(SearchPlanBlock, { props: { block: { ...PLAN, origin: 'reviewed' as const } } })
    expect(reviewed.find('[data-origin-label]').exists()).toBe(false)
  })

  it('REQ-PLAN-8 adds everything ticked as found to the inventory in one step, with quantities', async () => {
    const { wrapper, calls } = mountWith()
    expect(wrapper.get('[data-add-found]').attributes('disabled')).toBeDefined()
    await wrapper.get('[aria-label="Found Bandages"]').setValue(true)
    await wrapper.get('[aria-label="Found Antibiotics"]').setValue(true)
    await wrapper.get('[aria-label="How many Bandages"]').setValue('12')
    expect(wrapper.get('[data-add-found]').text()).toBe('Add 2 found items to my supplies')

    await wrapper.get('[data-add-found]').trigger('click')
    await flushPromises()

    expect(calls).toEqual([[
      { op: 'add', item: { name: 'Bandages', category: 'medical', quantity: 12, notes: 'Found at: Pharmacy' } },
      { op: 'add', item: { name: 'Antibiotics', category: 'medical', quantity: 1, notes: 'Found at: Pharmacy' } },
    ]])
    expect(wrapper.get('[data-found-saved]').text()).toBe('Added 2 items to your supplies.')
    // The ticks are cleared, so pressing again cannot add the same things twice.
    expect(wrapper.get('[data-add-found]').attributes('disabled')).toBeDefined()
  })

  it('REQ-PLAN-8 says so when the items could not be saved, and keeps the ticks', async () => {
    const { wrapper } = mountWith({ ok: false, reason: 'The inventory file could not be written.' })
    await wrapper.get('[aria-label="Found Bandages"]').setValue(true)
    await wrapper.get('[data-add-found]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('The inventory file could not be written.')
    expect(wrapper.get('[data-add-found]').text()).toBe('Add 1 found item to my supplies')
  })
})

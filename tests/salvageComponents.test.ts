// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import RecipesBlock from '../src/renderer/src/blocks/RecipesBlock.vue'
import SalvageBlock from '../src/renderer/src/blocks/SalvageBlock.vue'
import type { RecipeStatus, SalvageBreakdown, SalvageComponent } from '../src/shared/salvageTypes'

const part = (name: string, extra: Partial<SalvageComponent> = {}): SalvageComponent => ({ name, material: 'Steel', quantity: 1, unit: '', uses: [`Use of ${name}`], tools: ['Wrench'], difficulty: 'easy', hazards: '', category: 'materials', removed: false, ...extra })
const breakdown = (extra: Partial<SalvageBreakdown> = {}): SalvageBreakdown => ({ object: 'RAV4 hybrid', className: 'Compact SUV', origin: 'draft', hazards: ['Airbags can fire.'], variantNotes: ['High-voltage battery. It can kill.'], sources: [], components: [part('Battery', { hazards: 'Acid burns.', category: 'power' }), part('Wiring harness', { quantity: 30, unit: 'm', difficulty: 'moderate' }), part('Seat belts', { removed: true })], ...extra })

function mountSalvage(data: SalvageBreakdown, objectId?: string, result: unknown = { ok: true, value: [] }) {
  const calls: unknown[][] = []
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = { applyInventory: async (changes: unknown[]) => (calls.push(changes), result) }
  return { calls, wrapper: mount(SalvageBlock, { props: { block: { type: 'salvage', breakdown: data }, ...(objectId ? { objectId } : {}) } }) }
}

describe('salvage block', () => {
  it('REQ-SALV-1 shows each part with its material, amount, uses, tools and difficulty', () => {
    const { wrapper } = mountSalvage(breakdown())
    expect(wrapper.get('.title').text()).toBe('RAV4 hybrid (Compact SUV)')
    const harness = wrapper.get('[data-part="Wiring harness"]')
    expect(harness.text()).toContain('× 30 m')
    expect(harness.text()).toContain('Takes some work')
    expect(harness.text()).toContain('Steel')
    expect(harness.text()).toContain('Use of Wiring harness')
    expect(harness.text()).toContain('Tools: Wrench')
  })

  it('REQ-SALV-5 shows the hazards of the object, of its variant and of each part', () => {
    const { wrapper } = mountSalvage(breakdown())
    expect(wrapper.get('[data-salvage-hazard]').text()).toBe('Airbags can fire.')
    expect(wrapper.get('[data-variant-note]').text()).toBe('High-voltage battery. It can kill.')
    expect(wrapper.get('[data-part="Battery"] [data-part-hazard]').text()).toBe('Danger: Acid burns.')
    expect(wrapper.find('[data-part="Wiring harness"] [data-part-hazard]').exists()).toBe(false)
  })

  it('REQ-SALV-3 labels a generated breakdown as unverified until the person accepts it, which stores it with the object', async () => {
    const generated = breakdown({ object: 'Kettle', className: '', origin: 'generated', variantNotes: [] })
    const { wrapper, calls } = mountSalvage(generated)
    expect(wrapper.get('[data-origin-label]').text()).toBe('Generated, unverified')
    expect(wrapper.text()).toContain('nobody has checked it')
    await wrapper.get('[data-add-object]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([[{ op: 'add_object', name: 'Kettle', breakdown: generated }]])
    expect(wrapper.get('[data-object-added]').text()).toContain('Added to your objects')

    const draft = mountSalvage(breakdown())
    expect(draft.wrapper.get('[data-origin-label]').text()).toBe('Unreviewed draft')
    await draft.wrapper.get('[data-add-object]').trigger('click')
    await flushPromises()
    expect(draft.calls).toEqual([[{ op: 'add_object', name: 'RAV4 hybrid' }]])
  })

  it('REQ-SALV-6 for an owned object, "I took this out" files the part in the inventory and marks it; removed parts cannot be taken again', async () => {
    const { wrapper, calls } = mountSalvage(breakdown(), 'object-1')
    expect(wrapper.find('[data-add-object]').exists()).toBe(false)
    expect(wrapper.get('[data-part="Seat belts"]').attributes('data-removed')).toBe('true')
    expect(wrapper.find('[data-part="Seat belts"] [data-take-part]').exists()).toBe(false)
    await wrapper.get('[data-part="Wiring harness"] [data-take-part]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([[{ op: 'take_component', objectId: 'object-1', component: 'Wiring harness', item: { name: 'Wiring harness', category: 'materials', quantity: 30, unit: 'm', notes: 'Taken from: RAV4 hybrid' } }]])
    expect(wrapper.emitted('changed')).toHaveLength(1)

    const failing = mountSalvage(breakdown(), 'object-1', { ok: false, reason: 'Battery has already been taken out.' })
    await failing.wrapper.get('[data-part="Battery"] [data-take-part]').trigger('click')
    await flushPromises()
    expect(failing.wrapper.get('[role="alert"]').text()).toBe('Battery has already been taken out.')
    expect(failing.wrapper.emitted('changed')).toBeUndefined()
  })
})

describe('recipes block', () => {
  const recipe = (id: string, status: RecipeStatus['status'], extra: Partial<RecipeStatus> = {}): RecipeStatus => ({ id, name: `Recipe ${id}`, makes: 'Something', status, inputs: [], tools: [], summary: 'Do it.', hazards: [], origin: 'draft', ...extra })

  it('REQ-SALV-4 shows each recipe as possible, possible with a substitute or missing inputs, naming what covers each input', () => {
    const wrapper = mount(RecipesBlock, {
      props: {
        block: {
          type: 'recipes',
          recipes: [
            recipe('light', 'possible', { inputs: [{ need: 'A battery', status: 'have', from: ['Battery (in your RAV4)'] }] }),
            recipe('lamp', 'possible-with-substitute', { inputs: [{ need: 'A bulb', status: 'substitute', from: ['Flashlight bulb'] }] }),
            recipe('mirror', 'missing-inputs', { inputs: [{ need: 'A mirror', status: 'missing', from: [] }] }),
          ],
        },
      },
    })
    expect(wrapper.get('.count').text()).toBe('2 of 3 possible')
    expect(wrapper.findAll('[data-recipe]').map((item) => item.attributes('data-status'))).toEqual(['possible', 'possible-with-substitute', 'missing-inputs'])
    expect(wrapper.get('[data-recipe="light"]').text()).toContain('A battery — from Battery (in your RAV4)')
    expect(wrapper.get('[data-recipe="lamp"]').text()).toContain('A bulb — use Flashlight bulb')
    expect(wrapper.get('[data-recipe="mirror"] [data-input="missing"]').text()).toContain('A mirror')
    expect(wrapper.get('[data-recipe="light"] [data-origin-label]').text()).toBe('Unreviewed draft')
  })

  it('REQ-SALV-5 shows every hazard of a recipe', () => {
    const wrapper = mount(RecipesBlock, { props: { block: { type: 'recipes', recipes: [recipe('light', 'possible', { hazards: ['A shorted battery starts fires.', 'Hydrogen.'] })] } } })
    expect(wrapper.findAll('[data-recipe-hazard]').map((item) => item.text())).toEqual(['Danger: A shorted battery starts fires.', 'Danger: Hydrogen.'])
  })
})

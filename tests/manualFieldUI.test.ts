// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import PlansScreen from '../src/renderer/src/screens/PlansScreen.vue'
import { summarise, type Plan } from '../src/shared/plan'

const plan: Plan = {
  id: 'plan-a', title: 'Practice', createdAt: '2026-12-17T10:00:00Z', updatedAt: '2026-12-17T10:00:00Z',
  situation: { place: '', lat: null, lon: null, date: '', durationDays: null, people: null, constraints: [] },
  objectives: ['Practice'], supplies: [], risks: [], map: { markers: [], lines: [], areas: [] }, sources: [],
  phases: [{ title: 'Checklist', tasks: [{ id: 'a', title: 'Review', why: '', minutes: null, supplies: [], hazards: [], cite: [], who: [], done: false }] }],
}

async function setup(existing = false) {
  const save = vi.fn(async () => ({ ok: true, value: plan }))
  const remove = vi.fn(async () => ({ ok: false, reason: 'Read only' }))
  const lbc = {
    listPlans: async () => existing || save.mock.calls.length ? [summarise(plan)] : [],
    viewPlan: async () => ({ ok: true, value: { plan, supplies: [], supplyIssue: 'Stock unavailable' } }),
    syncSettings: async () => ({ sharedPlansFolder: '', deviceName: 'Device' }),
    onPlansChanged: () => () => undefined,
    listPeople: async () => [{id:'one', name:'River'}],
    listInventory: async () => [{name:'Tent', unit:'each', quantity:2, id:'tent'}],
    createManualPlan: save, removePlan: remove,
  }
  Object.defineProperty(window, 'lbc', { configurable: true, value: lbc })
  const ui = mount(PlansScreen)
  await flushPromises()
  return { ui, save, remove }
}

it('REQ-PLAN-3 builds a plan from a blank offline start with no Ask service', async () => {
  const { ui, save } = await setup()
  await ui.get('[data-new-plan]').trigger('click')
  await flushPromises()
  await ui.get('[data-manual-title]').setValue('Practice')
  await ui.get('[data-manual-task]').setValue('Review')
  await ui.get('[data-manual-person]').setValue(true)
  await ui.get('[data-manual-add-stock]').trigger('click')
  await ui.get('[data-manual-stock-name]').setValue('Tent')
  await ui.get('[data-manual] form').trigger('submit')
  await flushPromises()
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    participants: [{ id: 'one', name: 'River' }], title: 'Practice',
    supplies: [expect.objectContaining({ name: 'Tent' })],
  }))
  expect(ui.get('[data-plan-title]').text()).toBe('Practice')
  expect(ui.text()).toContain('Stock unavailable')
  ui.unmount()
})

it('REQ-PLAN-3 confirms deletion and surfaces failed writes', async () => {
  const { ui, remove } = await setup(true)
  await ui.get('[data-delete-plan]').trigger('click')
  expect(remove).not.toHaveBeenCalled()
  await ui.get('[data-confirm-delete]').trigger('click')
  await flushPromises()
  expect(remove).toHaveBeenCalledOnce()
  expect(ui.get('[data-plan-title]').text()).toBe('Practice')
  expect(ui.get('[data-plan-problem]').text()).toContain('Read only')
  ui.unmount()
})

it('REQ-PLAN-3 a starting checklist keeps assignments, copied stock unit and an explicit quantity', async () => {
  const { ui, save } = await setup()
  await ui.get('[data-new-plan]').trigger('click')
  await flushPromises()
  await ui.get('[data-template=home]').trigger('click')
  expect(ui.findAll('[data-manual-task]')).toHaveLength(3)
  await ui.get('[data-manual-person]').setValue(true)
  await ui.get('details [aria-label="Assign task 1 to River"]').setValue(true)
  await ui.get('[data-manual-from-stock]').setValue('tent')
  await ui.get('[data-manual-quantity]').setValue('1')
  await ui.get('[data-manual] form').trigger('submit')
  await flushPromises()
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    tasks: expect.arrayContaining([expect.objectContaining({ who:['River'] })]),
    supplies: [{ name: 'Tent', unit: 'each', quantity: 1, priority:'important' }],
  }))
  ui.unmount()
})

it('REQ-PLAN-3 editing a saved plan retains its snapshot and task identity', async () => {
  const { ui, save } = await setup(true)
  await ui.get('[data-edit-plan]').trigger('click')
  await flushPromises()
  await ui.get('[data-manual-title]').setValue('New title')
  await ui.get('[data-manual] form').trigger('submit')
  await flushPromises()
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    base: JSON.stringify(plan), title: 'New title', id: plan.id,
    tasks: [{id:'a', title:'Review', phase:0, who:[]}],
  }))
  ui.unmount()
})

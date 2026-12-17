// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import ProposalBlock from '../src/renderer/src/blocks/ProposalBlock.vue'
import PlansScreen from '../src/renderer/src/screens/PlansScreen.vue'
import type { Plan, PlanSummary } from '../src/shared/plan'

const PLAN: Plan = {
  id: 'plan-a',
  title: 'A week in a snow shelter',
  createdAt: '2027-01-15T12:00:00.000Z',
  updatedAt: '2027-01-15T12:00:00.000Z',
  situation: { place: '', lat: null, lon: null, date: '', durationDays: null, people: null, constraints: [] },
  objectives: ['Stay warm'],
  phases: [{ title: 'Before dark', tasks: [{ id: 't1', title: 'Pile snow', why: '', minutes: null, supplies: [], hazards: [], cite: [], who: [], done: false }] }],
  supplies: [],
  risks: [],
  map: { markers: [], lines: [], areas: [] },
  sources: [],
}
const SUMMARY: PlanSummary = { id: 'plan-a', title: PLAN.title, place: '', updatedAt: PLAN.updatedAt, tasks: 1, done: 0, lat: null, lon: null }
const ok = <T,>(value: T) => ({ ok: true as const, value })

let calls: [string, ...unknown[]][]
const install = (importResult: unknown = ok({ kept: 'imported', plan: PLAN })) => {
  calls = []
  const record = (name: string, result: unknown) => async (...args: unknown[]) => {
    calls.push([name, ...args])
    return result
  }
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
    listPlans: async () => [SUMMARY],
    viewPlan: async () => ok({ plan: PLAN, supplies: [] }),
    exportPlan: record('exportPlan', ok('/tmp/a.collapse-plan')),
    importPlan: record('importPlan', importResult),
    printPlanCard: record('printPlanCard', ok(null)),
    printPlan: record('printPlan', ok(null)),
  }
}
const mountPlans = async () => {
  const wrapper = mount(PlansScreen)
  await flushPromises()
  return wrapper
}

describe('plans screen: export, import and field card', () => {
  beforeEach(() => install())

  it('REQ-PLAN-10 the Export button saves the open plan through exportPlan', async () => {
    const wrapper = await mountPlans()
    await wrapper.get('[data-export-plan]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['exportPlan', 'plan-a']])
  })

  it('REQ-PLAN-11 the Import button calls importPlan and names the imported copy when it was kept', async () => {
    const wrapper = await mountPlans()
    await wrapper.get('[data-import-plan]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['importPlan']])
    const text = wrapper.get('[data-import-result]').text()
    expect(text).toMatch(/imported/i)
    expect(text).not.toMatch(/existing/i)
  })

  it('REQ-PLAN-11 names the existing copy when that was the one kept', async () => {
    install(ok({ kept: 'existing', plan: PLAN }))
    const wrapper = await mountPlans()
    await wrapper.get('[data-import-plan]').trigger('click')
    await flushPromises()
    const text = wrapper.get('[data-import-result]').text()
    expect(text).toMatch(/existing/i)
    expect(text).not.toMatch(/imported/i)
  })

  it('REQ-PLAN-12 the Print field card button prints the open plan, next to Save as PDF', async () => {
    const wrapper = await mountPlans()
    expect(wrapper.get('[data-print-plan]').text()).toBe('Save as PDF')
    await wrapper.get('[data-print-field-card]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['printPlanCard', 'plan-a']])
  })
})

describe('proposal block: field card', () => {
  it('REQ-PLAN-12 a saved plan proposal offers Print that prints the saved plan', async () => {
    install()
    const proposal = { id: 'p1', kind: 'plan' as const, summary: 'Save plan', status: 'accepted' as const, changes: [], planId: 'plan-a' }
    const wrapper = mount(ProposalBlock, { props: { block: { type: 'proposal' as const, proposal } } })
    await wrapper.get('[data-print-field-card]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['printPlanCard', 'plan-a']])
  })
})

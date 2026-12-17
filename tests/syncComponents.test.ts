// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import PlansScreen from '../src/renderer/src/screens/PlansScreen.vue'
import type { Plan, PlanSummary } from '../src/shared/plan'

const BASE: Plan = {
  id: 'plan-a',
  title: 'Cabin week',
  createdAt: '2027-01-15T12:00:00.000Z',
  updatedAt: '2027-01-15T12:00:00.000Z',
  situation: { place: '', lat: null, lon: null, date: '', durationDays: null, people: null, constraints: [] },
  objectives: ['Stay warm'],
  phases: [{ title: 'Day one', tasks: [{ id: 't1', title: 'Split wood', why: '', minutes: null, supplies: [], hazards: [], cite: [], who: [], done: false }] }],
  supplies: [],
  risks: [],
  map: { markers: [], lines: [], areas: [] },
  sources: [],
}
const summary = (plan: Plan): PlanSummary => ({ id: plan.id, title: plan.title, place: '', updatedAt: plan.updatedAt, tasks: 1, done: 0, lat: null, lon: null })
const ok = <T,>(value: T) => ({ ok: true as const, value })

let calls: [string, ...unknown[]][]
let current: Plan
let listener: (() => void) | null
const install = (plan: Plan, settings: { deviceName: string; sharedPlansFolder: string | null } = { deviceName: 'Kitchen laptop', sharedPlansFolder: null }) => {
  calls = []
  current = plan
  listener = null
  const record = (name: string, result: unknown) => async (...args: unknown[]) => (calls.push([name, ...args]), result)
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
    listPlans: async () => [summary(current)],
    viewPlan: async () => ok({ plan: current, supplies: [] }),
    syncSettings: async () => settings,
    chooseSharedPlansFolder: record('chooseSharedPlansFolder', ok(null)),
    setDeviceName: record('setDeviceName', ok('Renamed')),
    setPlanShared: record('setPlanShared', ok({ plan: current, supplies: [] })),
    onPlansChanged: (fn: () => void) => ((listener = fn), () => undefined),
  }
}
const mountPlans = async () => {
  const wrapper = mount(PlansScreen)
  await flushPromises()
  return wrapper
}

describe('plans screen: shared plans', () => {
  beforeEach(() => install(BASE))

  it('REQ-SYNC-1 with no shared folder, a Choose button asks for one through chooseSharedPlansFolder', async () => {
    const wrapper = await mountPlans()
    await wrapper.get('[data-choose-shared-folder]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['chooseSharedPlansFolder']])
  })

  it('REQ-SYNC-1 with a shared folder chosen, the area shows it', async () => {
    install(BASE, { deviceName: 'Kitchen laptop', sharedPlansFolder: '/Users/demo/Sync/plans' })
    const wrapper = await mountPlans()
    expect(wrapper.get('[data-shared-folder]').text()).toContain('/Users/demo/Sync/plans')
  })

  it('REQ-SYNC-1 the Shared toggle on a plan calls setPlanShared with the plan and the new value', async () => {
    const wrapper = await mountPlans()
    await wrapper.get('[data-share-plan]').setValue(true)
    await flushPromises()
    expect(calls).toEqual([['setPlanShared', 'plan-a', true]])
  })

  it('REQ-SYNC-5 the device name is an editable field that saves through setDeviceName', async () => {
    const wrapper = await mountPlans()
    const input = wrapper.get('[data-device-name]')
    expect((input.element as HTMLInputElement).value).toBe('Kitchen laptop')
    await input.setValue('Renamed')
    await input.trigger('change')
    await flushPromises()
    expect(calls).toEqual([['setDeviceName', 'Renamed']])
  })

  it('REQ-SYNC-5 a shared plan says which device changed it last', async () => {
    install({ ...BASE, shared: true, changedBy: "Travel MacBook" })
    const wrapper = await mountPlans()
    expect(wrapper.get('[data-changed-by]').text()).toBe("Changed by Travel MacBook")
  })

  it('REQ-SYNC-5 a ticked task says which device ticked it', async () => {
    const plan: Plan = { ...BASE, phases: [{ title: 'Day one', tasks: [{ ...BASE.phases[0]!.tasks[0]!, done: true, doneAt: '2027-01-15T10:00:00.000Z', doneBy: "Travel MacBook" }] }] }
    install(plan)
    const wrapper = await mountPlans()
    expect(wrapper.get('[data-done-by]').text()).toContain("ticked by Travel MacBook")
  })

  it('REQ-SYNC-4 a plan whose file disappeared shows a no longer shared notice', async () => {
    install({ ...BASE, shared: false, unshared: true })
    const wrapper = await mountPlans()
    expect(wrapper.get('[data-unshared]').text()).toMatch(/no longer shared/i)
  })

  it('REQ-SYNC-2 the list refreshes without a restart when onPlansChanged fires', async () => {
    const wrapper = await mountPlans()
    expect(wrapper.get('[data-plan="plan-a"]').text()).toContain('Cabin week')
    current = { ...BASE, title: 'Cabin fortnight' }
    expect(listener).toBeTypeOf('function')
    listener!()
    await flushPromises()
    expect(wrapper.get('[data-plan="plan-a"]').text()).toContain('Cabin fortnight')
  })
})

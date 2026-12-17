// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import PlansScreen from '../src/renderer/src/screens/PlansScreen.vue'
import { summarise, type Plan } from '../src/shared/plan'
const basePlan = (): Plan => ({
  id: 'plan-a', title: 'Cabin week', createdAt: '2027-01-15T10:00:00Z', updatedAt: '2027-01-15T10:00:00Z',
  situation: { place: '', lat: null, lon: null, date: '', durationDays: null, people: null, constraints: [] },
  objectives: ['Stay warm'],
  phases: [{ title: 'Day one', tasks: [{ id: 't1', title: 'Split wood', why: '', minutes: null, supplies: [], hazards: [], cite: [], who: [], done: false }] }],
  supplies: [], risks: [], map: { markers: [], lines: [], areas: [] }, sources: [],
})

async function delivery(settings: Partial<Plan>) {
  const plan = { ...basePlan(), shared: true, syncedAt: '2027-01-15T11:00:00Z', ...settings }
  const lbc = {
    listPlans: async () => [summarise(plan)],
    viewPlan: async () => ({ ok: true, value: { plan, supplies: [] } }),
    syncSettings: async () => ({ sharedPlansFolder: '/shared', deviceName: 'A' }),
    onPlansChanged: () => () => undefined,
  }
  Object.defineProperty(window, 'lbc', { configurable: true, value: lbc })
  const screen = mount(PlansScreen)
  await flushPromises()
  return screen
}

it('REQ-SYNC-1 reports a pending local edit instead of claiming folder delivery', async () => {
  const screen = await delivery({ syncPending: true })
  expect(screen.get('[data-sync-pending]').text()).toContain('Saved on this device')
  expect(screen.find('[data-sync-delivered]').exists()).toBe(false)
  screen.unmount()
})

it('REQ-SYNC-1 folder delivery does not imply peer receipt', async () => {
  const screen = await delivery({})
  expect(screen.get('[data-sync-delivered]').text()).toContain('Other devices may still be catching up')
  screen.unmount()
})

it('REQ-SYNC-3 a conflict shows the recovery message instead of a delivery claim', async () => {
  const screen = await delivery({ syncIssue: 'Compare both versions' })
  expect(screen.get('[data-sync-issue]').text()).toContain('Compare both versions')
  expect(screen.find('[data-sync-delivered]').exists()).toBe(false)
  screen.unmount()
})

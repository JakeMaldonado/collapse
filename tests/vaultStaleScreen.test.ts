// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import App from '../src/renderer/src/App.vue'

vi.mock('../src/renderer/src/screens/AskScreen.vue', () => ({ default: { template: '<section />' } }))
vi.mock('../src/renderer/src/screens/MapScreen.vue', () => ({ default: { template: '<section />' } }))

it('REQ-VAULT-1 leaves an open draft intact until its user explicitly reloads the updated record', async () => {
  let change = (_screens: string[]) => {}
  const beginView = vi.fn()
  const stopEvents = vi.fn()
  const note = { id: 'supplies', title: 'Supplies', updatedAt: new Date().toISOString() }
  const listNotes = vi.fn()
    .mockResolvedValueOnce([{ ...note, body: 'Original' }])
    .mockResolvedValueOnce([{ ...note, body: 'From the other Mac' }])
  Object.defineProperty(window, 'lbc', { configurable: true, value: {
    beginView, listNotes, getHealth: async () => [], getCoverage: async () => 'Canada', getUnits: async () => 'metric',
    onHealthChanged: vi.fn(), onUnitsChanged: vi.fn(), onMapEvent: vi.fn(),
    onRecordsChanged: (fn: typeof change) => { change = fn; return stopEvents },
  } })
  const app = mount(App)
  await app.get('[data-screen=notes]').trigger('click')
  await flushPromises()
  await app.get('[data-note]').trigger('click')
  await app.get('[data-note-preview]').trigger('click')
  await app.get('[data-note-body]').setValue('My unsaved draft')
  change(['people'])
  await flushPromises()
  expect(app.find('[data-sync-alert]').exists()).toBe(false)
  change(['notes'])
  await flushPromises()
  expect(app.get('[data-sync-alert]').text()).toMatch(/copy/i)
  expect((app.get('[data-note-body]').element as HTMLTextAreaElement).value).toBe('My unsaved draft')
  expect(listNotes).toHaveBeenCalledOnce()
  await app.get('[data-sync-alert] button').trigger('click')
  await flushPromises()
  expect(app.get('[data-note]').text()).toContain('From the other Mac')
  expect(app.find('[data-sync-alert]').exists()).toBe(false)
  expect(beginView).toHaveBeenCalledTimes(3)
  app.unmount()
  expect(stopEvents).toHaveBeenCalledOnce()
})

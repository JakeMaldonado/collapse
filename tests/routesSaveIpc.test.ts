// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/map/MapView.vue', () => ({
  default: { name: 'MapView', props: ['config', 'features', 'focus', 'overlays', 'fit'], emits: ['pick', 'marker', 'failed'], template: '<div data-map-view></div>' },
}))
const { default: MapScreen } = await import('../src/renderer/src/screens/MapScreen.vue')

const CONFIG = { serverUrl: 'http://127.0.0.1:5000', regions: [{ id: 'canada-overview', name: 'Canada overview', bbox: [-141, 41, -52, 83], maxzoom: 8, overview: true, installed: true, bytes: 1 }], placeSearch: false, overlays: [], home: null }

describe('Saving a route over IPC', () => {
  it('REQ-ROUTE-2 sends plain data that Electron can clone, not reactive proxies', async () => {
    // Electron's IPC structured-clones its arguments; a Vue proxy makes it throw "could not be cloned".
    const addRoute = vi.fn(async (input: unknown) => ({ ok: true, value: { id: 'r', createdAt: '', ...structuredClone(input) as object } }))
    ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
      getMapConfig: async () => ({ ok: true, value: CONFIG }),
      onMapEvent: () => () => undefined,
      listPins: async () => [],
      listPlans: async () => [],
      listInventory: async () => [],
      listRoutes: async () => [],
      addRoute,
      updateRoute: addRoute,
      removeRoute: async () => undefined,
    }
    const wrapper = mount(MapScreen)
    await flushPromises()
    await wrapper.get('[data-panel="routes"]').trigger('click')
    await wrapper.get('[data-new-route]').trigger('click')
    const view = wrapper.getComponent({ name: 'MapView' })
    view.vm.$emit('pick', 43.65, -79.38)
    view.vm.$emit('pick', 45.42, -75.69)
    await flushPromises()
    await wrapper.get('[data-route-name]').setValue('North route')
    await wrapper.get('[data-save-route]').trigger('click')
    await flushPromises()
    expect(addRoute).toHaveBeenCalledTimes(1)
    expect(await addRoute.mock.results[0]!.value).toMatchObject({ ok: true, value: { name: 'North route', waypoints: [{ lat: 43.65, lon: -79.38 }, { lat: 45.42, lon: -75.69 }] } })
  })
})

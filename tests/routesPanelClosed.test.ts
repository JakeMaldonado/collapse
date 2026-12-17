// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/map/MapView.vue', () => ({
  default: { name: 'MapView', props: ['config', 'features', 'focus', 'overlays', 'fit'], emits: ['pick', 'marker', 'failed'], template: '<div data-map-view></div>' },
}))
const { default: MapScreen } = await import('../src/renderer/src/screens/MapScreen.vue')

const CONFIG = { serverUrl: 'http://127.0.0.1:5000', regions: [{ id: 'canada-overview', name: 'Canada overview', bbox: [-141, 41, -52, 83], maxzoom: 8, overview: true, installed: true, bytes: 1 }], placeSearch: false, overlays: [], home: null }

describe('Route drawing and the Routes panel', () => {
  it('REQ-ROUTE-1 map clicks add waypoints only while the Routes panel is open', async () => {
    ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
      getMapConfig: async () => ({ ok: true, value: CONFIG }),
      onMapEvent: () => () => undefined,
      listPins: async () => [],
      listPlans: async () => [],
      listInventory: async () => [],
      listRoutes: async () => [],
    }
    const wrapper = mount(MapScreen)
    await flushPromises()
    await wrapper.get('[data-panel="routes"]').trigger('click')
    await wrapper.get('[data-new-route]').trigger('click')
    const view = wrapper.getComponent({ name: 'MapView' })
    view.vm.$emit('pick', 43.65, -79.38)
    await flushPromises()
    await wrapper.get('[data-panel="routes"]').trigger('click') // close the panel
    view.vm.$emit('pick', 45.42, -75.69)
    await flushPromises()
    await wrapper.get('[data-panel="routes"]').trigger('click') // open it again
    expect(wrapper.findAll('[data-waypoint]')).toHaveLength(1)
  })
})

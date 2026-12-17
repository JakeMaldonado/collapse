// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mapRequest } from '../src/renderer/src/map/request'

// The real map needs WebGL; a stand-in records its props, and a test emits "pick" from it.
// `fit` is the prop that frames a route: an array of [lat, lon] pairs the view must cover.
vi.mock('../src/renderer/src/map/MapView.vue', () => ({
  default: { name: 'MapView', props: ['config', 'features', 'focus', 'overlays', 'fit'], emits: ['pick', 'marker', 'failed'], template: '<div data-map-view></div>' },
}))
const { default: MapScreen } = await import('../src/renderer/src/screens/MapScreen.vue')

const TORONTO = { lat: 43.6532, lon: -79.3832 }
const OTTAWA = { lat: 45.4215, lon: -75.6972 }
const SAVED = { id: 'route-1', name: 'North route', note: 'Via the lake', waypoints: [TORONTO, OTTAWA], createdAt: '2026-11-18T12:00:00.000Z' }
const CONFIG = { serverUrl: 'http://127.0.0.1:5000', regions: [{ id: 'canada-overview', name: 'Canada overview', bbox: [-141, 41, -52, 83], maxzoom: 8, overview: true, installed: true, bytes: 1 }], placeSearch: false, overlays: [], home: null }

const km = (text: string): number => Number(/([\d.]+)\s*km/.exec(text)?.[1])

async function mountMap(saved: unknown[] = []) {
  const lbc = {
    getMapConfig: async () => ({ ok: true, value: CONFIG }),
    onMapEvent: () => () => undefined,
    listPins: async () => [],
    listPlans: async () => [],
    listInventory: async () => [],
    listRoutes: vi.fn(async () => saved),
    addRoute: vi.fn(async () => ({ ok: true, value: SAVED })),
    updateRoute: vi.fn(async () => ({ ok: true, value: SAVED })),
    removeRoute: vi.fn(async () => undefined),
  }
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = lbc
  const wrapper = mount(MapScreen)
  await flushPromises()
  await wrapper.get('[data-panel="routes"]').trigger('click')
  return { wrapper, lbc, view: () => wrapper.getComponent({ name: 'MapView' }) }
}

describe('Routes on the Map screen', () => {
  beforeEach(() => {
    mapRequest.value = null
  })

  async function draw() {
    const ctx = await mountMap()
    await ctx.wrapper.get('[data-new-route]').trigger('click')
    ctx.view().vm.$emit('pick', TORONTO.lat, TORONTO.lon)
    ctx.view().vm.$emit('pick', OTTAWA.lat, OTTAWA.lon)
    await flushPromises()
    return ctx
  }

  it('REQ-ROUTE-1 each map click in "New route" adds a numbered waypoint and the line between them', async () => {
    const { wrapper, view } = await mountMap()
    expect(wrapper.find('[data-routes-panel]').exists()).toBe(true)
    await wrapper.get('[data-new-route]').trigger('click')
    view().vm.$emit('pick', TORONTO.lat, TORONTO.lon)
    view().vm.$emit('pick', OTTAWA.lat, OTTAWA.lon)
    await flushPromises()
    expect(wrapper.findAll('[data-waypoint]').map((row) => row.attributes('data-waypoint'))).toEqual(['1', '2'])
    const lines = (view().props('features') as { lines: { points: number[][] }[] }).lines
    expect(lines).toHaveLength(1)
    expect(lines[0]!.points).toEqual([[TORONTO.lat, TORONTO.lon], [OTTAWA.lat, OTTAWA.lon]])
  })

  it('REQ-ROUTE-3 shows the total length and, from the second waypoint on, each leg in km', async () => {
    const { wrapper } = await draw()
    expect(km(wrapper.get('[data-route-total]').text())).toBeGreaterThan(350)
    expect(km(wrapper.get('[data-route-total]').text())).toBeLessThan(354)
    expect(wrapper.get('[data-waypoint="1"]').text()).not.toMatch(/km/)
    expect(km(wrapper.get('[data-waypoint="2"]').text())).toBeCloseTo(km(wrapper.get('[data-route-total]').text()), 0)
  })

  it('REQ-ROUTE-4 removing a waypoint updates the route and its total; inserting adds one after it', async () => {
    const { wrapper, view } = await draw()
    await wrapper.get('[data-insert-waypoint="1"]').trigger('click')
    expect(wrapper.findAll('[data-waypoint]')).toHaveLength(3)
    const points = (view().props('features') as { lines: { points: number[][] }[] }).lines[0]!.points
    // The new point sits at the midpoint of the leg it splits.
    expect(points[1]![0]).toBeCloseTo((TORONTO.lat + OTTAWA.lat) / 2, 4)
    expect(points[1]![1]).toBeCloseTo((TORONTO.lon + OTTAWA.lon) / 2, 4)
    await wrapper.get('[data-remove-waypoint="2"]').trigger('click')
    await wrapper.get('[data-remove-waypoint="2"]').trigger('click')
    expect(wrapper.findAll('[data-waypoint]')).toHaveLength(1)
    expect(km(wrapper.get('[data-route-total]').text())).toBe(0)
  })

  it('REQ-ROUTE-2 saving calls addRoute with the name and waypoints, and reloads the list', async () => {
    const { wrapper, lbc } = await draw()
    await wrapper.get('[data-route-name]').setValue('North route')
    await wrapper.get('[data-save-route]').trigger('click')
    await flushPromises()
    expect(lbc.addRoute).toHaveBeenCalledWith(expect.objectContaining({ name: 'North route', waypoints: [TORONTO, OTTAWA] }))
    expect(lbc.listRoutes).toHaveBeenCalledTimes(2)
  })

  it('REQ-ROUTE-5 lists saved routes; choosing one frames all of its points', async () => {
    const { wrapper, view } = await mountMap([SAVED])
    const row = wrapper.get('[data-route="North route"]')
    expect(km(row.text())).toBeGreaterThan(350)
    await row.trigger('click')
    expect(view().props('fit')).toEqual([[TORONTO.lat, TORONTO.lon], [OTTAWA.lat, OTTAWA.lon]])
    expect((view().props('features') as { lines: unknown[] }).lines).toHaveLength(1)
  })

  it('REQ-ROUTE-5 renaming saves through updateRoute', async () => {
    const { wrapper, lbc } = await mountMap([SAVED])
    await wrapper.get('[data-route="North route"] [data-rename-route]').trigger('click')
    const name = wrapper.get('[data-route-name]')
    expect((name.element as HTMLInputElement).value).toBe('North route')
    await name.setValue('Lake route')
    await wrapper.get('[data-save-route]').trigger('click')
    await flushPromises()
    expect(lbc.updateRoute).toHaveBeenCalledWith('route-1', expect.objectContaining({ name: 'Lake route', note: 'Via the lake', waypoints: [TORONTO, OTTAWA] }))
  })

  it('REQ-ROUTE-5 deleting asks first and calls removeRoute only when confirmed', async () => {
    const { wrapper, lbc } = await mountMap([SAVED])
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    ;(window as unknown as { confirm: unknown }).confirm = confirm
    await wrapper.get('[data-route="North route"] [data-delete-route]').trigger('click')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(lbc.removeRoute).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await wrapper.get('[data-route="North route"] [data-delete-route]').trigger('click')
    await flushPromises()
    expect(lbc.removeRoute).toHaveBeenCalledWith('route-1')
  })
})

// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { allPoints, hasDetailAt, missingDetailAt } from '../src/renderer/src/map/features'
import { mapRequest } from '../src/renderer/src/map/request'
import { currentScreen } from '../src/renderer/src/nav'
import type { MapBlock as MapBlockData } from '../src/shared/blocks/types'
import type { MapConfig, MapRegionStatus } from '../src/shared/types'

// The real map needs WebGL, which a test environment does not have; a stand-in records what it is given.
vi.mock('../src/renderer/src/map/MapView.vue', () => ({
  default: { name: 'MapView', props: ['config', 'features', 'focus', 'interactive'], template: '<div data-map-view :data-markers="features.markers.length" :data-interactive="String(interactive)"></div>' },
}))
const { default: MapBlock } = await import('../src/renderer/src/blocks/MapBlock.vue')

const region = (id: string, installed: boolean, bbox: [number, number, number, number], overview = false): MapRegionStatus => ({ id, name: id === 'on' ? 'Ontario' : id === 'pe' ? 'Prince Edward Island' : 'Canada overview', bbox, maxzoom: overview ? 8 : 15, overview, installed, bytes: 1 })
const REGIONS = [region('canada-overview', true, [-141, 41, -52, 83], true), region('pe', true, [-64.42, 45.95, -61.97, 47.06]), region('on', false, [-95.16, 41.68, -74.34, 56.86])]
const config = (regions = REGIONS): MapConfig => ({ serverUrl: 'http://127.0.0.1:5000', regions, placeSearch: true, overlays: [], home: null })
const BLOCK: MapBlockData = { type: 'map', title: 'Two camps', markers: [{ lat: 46.24, lon: -63.13, label: 'Harbour' }, { lat: 49.8, lon: -86.5, label: 'North camp' }], lines: [], areas: [] }

const mountWith = async (mapConfig: MapConfig | null, block = BLOCK) => {
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
    getMapConfig: async () => (mapConfig ? { ok: true, value: mapConfig } : { ok: false, reason: 'The map server could not start.' }),
  }
  const wrapper = mount(MapBlock, { props: { block } })
  await flushPromises()
  return wrapper
}

describe('map features', () => {
  it('REQ-BLOCK-7 knows whether a detailed map covers a point, and which province would', () => {
    expect(hasDetailAt(46.24, -63.13, REGIONS)).toBe(true)
    expect(hasDetailAt(49.8, -86.5, REGIONS)).toBe(false)
    expect(missingDetailAt(49.8, -86.5, REGIONS).map((entry) => entry.name)).toEqual(['Ontario'])
    expect(missingDetailAt(46.24, -63.13, REGIONS)).toEqual([])
    // Out at sea no province would help, so nothing is suggested.
    expect(missingDetailAt(45, -40, REGIONS)).toEqual([])
    expect(allPoints({ markers: [{ lat: 1, lon: 2, label: 'a' }], lines: [{ points: [[3, 4], [5, 6]] }], areas: [] })).toEqual([[1, 2], [3, 4], [5, 6]])
  })
})

describe('map block', () => {
  beforeEach(() => {
    mapRequest.value = null
    currentScreen.value = 'ask'
  })

  it('REQ-BLOCK-7 renders the map from installed packs with its markers, and lists them with coordinates', async () => {
    const wrapper = await mountWith(config())
    const view = wrapper.get('[data-map-view]')
    expect(view.attributes('data-markers')).toBe('2')
    expect(view.attributes('data-interactive')).toBe('false')
    expect(wrapper.get('.title').text()).toBe('Two camps')
    expect(wrapper.findAll('[data-map-marker]').map((item) => item.text().replace(/\s+/g, ' '))).toEqual(['Harbour 46.2400, -63.1300', 'North camp 49.8000, -86.5000'])
  })

  it('REQ-BLOCK-7 notes when a marker is only covered by the overview, naming the province that has the detail', async () => {
    const wrapper = await mountWith(config())
    expect(wrapper.get('[data-detail-missing]').text()).toBe('Shown on the overview map only. Street-level detail needs the Ontario map.')
    const allInstalled = await mountWith(config(REGIONS.map((entry) => ({ ...entry, installed: true }))))
    expect(allInstalled.find('[data-detail-missing]').exists()).toBe(false)
  })

  it('REQ-BLOCK-7 "Open in Map" hands the features to the Map screen and goes there', async () => {
    const wrapper = await mountWith(config())
    await wrapper.get('[data-open-in-map]').trigger('click')
    expect(currentScreen.value).toBe('map')
    expect(mapRequest.value?.features.markers.map((marker) => marker.label)).toEqual(['Harbour', 'North camp'])
  })

  it('REQ-BLOCK-7 with no map installed it says how to add one, and still lists the places', async () => {
    const wrapper = await mountWith(config(REGIONS.map((entry) => ({ ...entry, installed: false }))))
    expect(wrapper.find('[data-map-view]').exists()).toBe(false)
    expect(wrapper.text()).toContain('No map is installed')
    expect(wrapper.find('[data-open-in-map]').exists()).toBe(false)
    expect(wrapper.findAll('[data-map-marker]')).toHaveLength(2)
    const failed = await mountWith(null)
    expect(failed.get('[role="alert"]').text()).toBe('The map server could not start.')
  })
})

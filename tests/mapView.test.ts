// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { MapConfig } from '../src/shared/types'

// The real map needs WebGL; a stand-in records the options each map is created with.
const created: { interactive?: boolean }[] = []
vi.mock('maplibre-gl', () => ({
  addProtocol: () => {},
  setWorkerUrl: () => {},
  LngLatBounds: class {},
  Marker: class {},
  NavigationControl: class {},
  ScaleControl: class {},
  Map: class {
    constructor(options: { interactive?: boolean }) {
      created.push(options)
    }
    addControl() {}
    on() {}
    remove() {}
  },
}))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: '' }))
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}))
vi.mock('pmtiles', () => ({ Protocol: class { tile = () => {} } }))
vi.mock('../src/renderer/src/map/style', () => ({ buildStyle: () => ({}) }))
;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} disconnect() {} }
const { default: MapView } = await import('../src/renderer/src/map/MapView.vue')

const config: MapConfig = { serverUrl: 'http://127.0.0.1:5000', regions: [], placeSearch: false, overlays: [], home: null }
const features = { markers: [], lines: [], areas: [] }

describe('MapView', () => {
  it('REQ-MAP-1 the Map screen can be panned and zoomed unless a map asks to be still', () => {
    created.length = 0
    mount(MapView, { props: { config, features } })
    mount(MapView, { props: { config, features, interactive: false } })
    expect(created.map((options) => options.interactive)).toEqual([true, false])
  })
})

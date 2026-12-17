import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { buildStyle } from '../src/renderer/src/map/style'
import type { MapConfig } from '../src/shared/types'

const config: MapConfig = {
  serverUrl: 'http://127.0.0.1:5000',
  regions: [
    { id: 'canada-overview', name: 'Canada overview', bbox: [-141, 41, -52, 83], maxzoom: 8, overview: true, installed: true, bytes: 1 },
    { id: 'on', name: 'Ontario', bbox: [-95.16, 41.68, -74.34, 56.86], maxzoom: 15, overview: false, installed: true, bytes: 1 },
  ],
  placeSearch: false,
  overlays: [],
  home: null,
}

describe('map style', () => {
  // MapLibre refuses a whole style over one bad paint value, and then draws no map at all.
  it.each([['light', false], ['dark', true]])('REQ-MAP-1 the %s style is a valid MapLibre style', (_theme, dark) => {
    const errors = validateStyleMin(buildStyle(config, dark)).map((error) => error.message)
    expect(errors).toEqual([])
  })
})

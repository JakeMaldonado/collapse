import { describe, expect, it } from 'vitest'
import { buildStyle } from '../src/renderer/src/map/style'
import { systemPrompt } from '../src/main/agent/prompt'
import { findCoordinates, parseCoordinates } from '../src/shared/coordinates'
import type { MapConfig } from '../src/shared/types'

describe('US coordinates', () => {
  it.each([
    ['Spokane', '47.6, 117.5', 47.6, -117.5],
    ['Honolulu, Hawaii', '21.3, 157.8', 21.3, -157.8],
    ['Anchorage, Alaska', '61.2, 149.9', 61.2, -149.9],
  ])('REQ-US-5 an unsigned longitude for %s is taken as west once a US state is installed', (_place, text, lat, lon) => {
    expect(parseCoordinates(text, { us: true })).toEqual({ lat, lon, assumedWest: true })
  })

  it.each([
    ['Honolulu, Hawaii', '21.3, 157.8', 21.3, 157.8],
    ['Anchorage, Alaska', '61.2, 149.9', 61.2, 149.9],
  ])('REQ-US-5 without a US state installed, an unsigned longitude for %s stays east as before', (_place, text, lat, lon) => {
    expect(parseCoordinates(text)).toEqual({ lat, lon, assumedWest: false })
  })

  it('REQ-US-5 the Canadian box is the default, so a Tokyo pair typed without signs stays east', () => {
    expect(parseCoordinates('35.6, 139.7')).toEqual({ lat: 35.6, lon: 139.7, assumedWest: false })
  })

  it('REQ-US-5 the free-text finder finds a Hawaii position written with its W', () => {
    expect(findCoordinates("I'm at 21.3 N, 157.8 W", { us: true })).toMatchObject({ lat: 21.3, lon: -157.8, assumedWest: false })
  })

  it('REQ-US-5 the free-text finder does not take an unsigned Hawaii pair as a position, even with a US state installed', () => {
    expect(findCoordinates("I'm at 21.3, 157.8 and it is winter", { us: true })).toBeNull()
    expect(findCoordinates("I'm at 21.3, 157.8 and it is winter")).toBeNull()
  })

  it.each(['temp is 38.5, pulse 110', 'set it to 37.5 120'])('REQ-US-5 ordinary numbers such as "%s" are not a position, with or without a US state', (text) => {
    expect(findCoordinates(text, { us: true })).toBeNull()
    expect(findCoordinates(text)).toBeNull()
  })

  it('REQ-US-5 an unsigned pair inside Canada is still found in free text, with or without a US state', () => {
    expect(findCoordinates('Position 63.75, 68.52 near the bay')).toMatchObject({ lat: 63.75, lon: -68.52, assumedWest: true })
    expect(findCoordinates('Position 63.75, 68.52 near the bay', { us: true })).toMatchObject({ lat: 63.75, lon: -68.52, assumedWest: true })
  })

  it('REQ-US-5 an explicit east longitude is still east', () => {
    expect(parseCoordinates('21.3 N 157.8 E')).toMatchObject({ lon: 157.8, assumedWest: false })
  })
})

describe('coverage wording', () => {
  it('REQ-US-6 the coverage name is Canada, or Canada and the United States when a US state is installed', async () => {
    const { coverageName } = await import('../src/shared/coverage')
    expect(coverageName(['ca'])).toBe('Canada')
    expect(coverageName(['ca', 'us'])).toBe('Canada and the United States')
  })

  const prompt = (coverage?: string): string => systemPrompt([], new Date('2027-01-15T12:00:00Z'), null, null, null, null, false, coverage)

  it('REQ-US-6 the prompt covers the United States when asked to', () => {
    const text = prompt('Canada and the United States')
    expect(text).toContain('library for Canada and the United States.')
    expect(text).toContain('Assume conditions in Canada and the United States')
    expect(text).not.toContain('Assume Canadian conditions')
  })

  it('REQ-US-6 with no US state the prompt reads exactly as before', () => {
    expect(prompt()).toContain('an offline survival and rebuilding library for Canada. There is no internet.')
    expect(prompt()).toContain('- Assume Canadian conditions: cold winters, long distances to help.')
    expect(prompt('Canada')).toBe(prompt())
  })
})

describe('map label emphasis', () => {
  const region = (id: string, name: string, overview: boolean, country: 'ca' | 'us') => ({ id, name, bbox: [-141, 41, -52, 83] as const, maxzoom: 8, overview, installed: true, bytes: 1, country })
  const config = (regions: ReturnType<typeof region>[]): MapConfig => ({ serverUrl: 'http://127.0.0.1:5000', regions, placeSearch: false, overlays: [], home: null })
  const canada = [region('canada-overview', 'Canada overview', true, 'ca'), region('on', 'Ontario', false, 'ca')]
  const withUs = [...canada, region('us-overview', 'United States overview', true, 'us'), region('us-wa', 'Washington', false, 'us')]
  const paint = (style: ReturnType<typeof buildStyle>, id: string) => JSON.stringify((style.layers.find((layer) => layer.id === id) as { paint?: Record<string, unknown> }).paint?.['text-opacity'])

  it('REQ-US-6 with a US state installed, the United States and its state names are emphasised like Canada and its provinces', () => {
    const style = buildStyle(config(withUs), false)
    expect(paint(style, 'us-overview:places_country')).toContain('United States')
    expect(paint(style, 'us-overview:places_country')).toContain('Canada')
    expect(paint(style, 'us-overview:places_region')).toContain('Washington')
    expect(paint(style, 'us-overview:places_region')).toContain('Ontario')
  })

  it('REQ-US-6 with no US state installed, the style is the Canada-only one', () => {
    const style = buildStyle(config(canada), false)
    expect(JSON.stringify(style)).not.toContain('United States')
    expect(JSON.stringify(style)).not.toContain('Washington')
    expect(JSON.parse(paint(style, 'canada-overview:places_country'))).toEqual(['case', ['==', ['coalesce', ['get', 'name:en'], ['get', 'name']], 'Canada'], 1, 0.45])
  })
})

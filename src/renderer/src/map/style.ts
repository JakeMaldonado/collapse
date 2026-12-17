import { layers, namedFlavor } from '@protomaps/basemaps'
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'
import type { MapConfig } from '../../../shared/types'

/** Province and territory names: the basemap has no country code, so these mark which regions are Canadian. */
const CANADIAN_REGIONS = ['Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador', 'Northwest Territories', 'Nova Scotia', 'Nunavut', 'Ontario', 'Prince Edward Island', 'Québec', 'Quebec', 'Saskatchewan', 'Yukon']
/** The states and the District of Columbia, marked the same way once a US map is installed. */
const US_REGIONS = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming']
const FAINT_TEXT = 0.45
const DARK_LABEL_LIFT = 0.35
const DARK_HALO = '#141815'
const DARK_HALO_WIDTH = 1.5
const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name']]

/**
 * Builds the map style from installed packs only. Every address in it points at the app's own
 * local map server: tiles, fonts and icons alike.
 */
export function buildStyle(config: MapConfig, dark: boolean): StyleSpecification {
  const flavorName = dark ? 'dark' : 'light'
  const installed = config.regions.filter((region) => region.installed)
  // The overview is drawn first, underneath; province detail goes on top of it.
  const ordered = [...installed.filter((region) => region.overview), ...installed.filter((region) => !region.overview)]
  // The US overview is installed with the first state and never removed, so only a state counts as US coverage.
  const withUs = installed.some((region) => region.country === 'us' && !region.overview)

  const sources: StyleSpecification['sources'] = {}
  const styleLayers: LayerSpecification[] = [{ id: 'background', type: 'background', paint: { 'background-color': dark ? '#1b1f1c' : '#e9e6dd' } }]
  for (const region of ordered) {
    sources[region.id] = {
      type: 'vector',
      url: `pmtiles://${config.serverUrl}/tiles/${encodeURIComponent(region.id)}.pmtiles`,
      attribution: '© OpenStreetMap',
    }
    for (const layer of layers(region.id, namedFlavor(flavorName), { lang: 'en' })) {
      if (layer.type === 'background') continue
      const emphasised = emphasiseCoverage(layer as LayerSpecification, withUs)
      const readable = dark ? liftLabel(emphasised) : emphasised
      styleLayers.push({ ...readable, id: `${region.id}:${layer.id}` } as LayerSpecification)
    }
  }
  return {
    version: 8,
    glyphs: `${config.serverUrl}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${config.serverUrl}/sprites/${flavorName}`,
    sources,
    layers: styleLayers,
  }
}

/**
 * Canadian countries and provinces stay at full strength; other countries and regions are faded. Once
 * a US map is installed, the United States and its states are kept at full strength as well.
 */
function emphasiseCoverage(layer: LayerSpecification, withUs: boolean): LayerSpecification {
  if (layer.id === 'places_country') {
    const countries = withUs ? ['literal', ['Canada', 'United States']] : null
    return withPaint(layer, 'text-opacity', ['case', countries ? ['in', NAME, countries] : ['==', NAME, 'Canada'], 1, FAINT_TEXT])
  }
  if (layer.id === 'places_region') {
    const regions = withUs ? [...CANADIAN_REGIONS, ...US_REGIONS] : CANADIAN_REGIONS
    return withPaint(layer, 'text-opacity', ['case', ['in', NAME, ['literal', regions]], 1, FAINT_TEXT])
  }
  return layer
}

/** Dark mode: labels are lifted off the dark ground and given a dark halo so they stay legible. */
function liftLabel(layer: LayerSpecification): LayerSpecification {
  if (layer.type !== 'symbol') return layer
  const paint: Record<string, unknown> = { ...(layer.paint ?? {}) }
  const colour = paint['text-color']
  const halo = paint['text-halo-width']
  return {
    ...layer,
    paint: {
      ...paint,
      // Icon-only symbol layers have no text colour; adding an undefined one invalidates the whole style.
      ...(colour === undefined ? {} : { 'text-color': typeof colour === 'string' ? lift(colour) : colour }),
      'text-halo-color': DARK_HALO,
      'text-halo-width': typeof halo === 'number' ? Math.max(halo, DARK_HALO_WIDTH) : DARK_HALO_WIDTH,
    },
  } as LayerSpecification
}

function withPaint(layer: LayerSpecification, key: string, value: unknown): LayerSpecification {
  return { ...layer, paint: { ...(layer.paint ?? {}), [key]: value } } as LayerSpecification
}

function lift(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16))
  return `#${channels.map((value) => Math.round(value + (255 - value) * DARK_LABEL_LIFT).toString(16).padStart(2, '0')).join('')}`
}

import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installMaps } from '../src/setup/commands/maps'
import { parseManifest } from '../src/shared/manifest'
import { createHarness, TEST_MANIFEST, type Harness } from './helpers'

const US_OVERVIEW = '  us_overview: {id: us-overview, name: United States overview, bbox: [-179.2, 18.5, -66.9, 71.5], maxzoom: 7, size: 0.0001}\n'
const US_REGION = '    - {id: us-wa, name: Washington, country: us, bbox: [-124.85, 45.54, -116.92, 49.0], maxzoom: 15}\n'
/** TEST_MANIFEST ends with the regions list, so a US region can be appended; the overview goes after the Canadian one. */
const withUs = TEST_MANIFEST.replace(/(  overview: .*\n)/, `$1${US_OVERVIEW}`).trimEnd() + '\n' + US_REGION

describe('US map regions in the manifest', () => {
  it('REQ-US-1 a region may name its country, and the default is Canada', () => {
    const regions = parseManifest(withUs).maps
    expect(regions.map((region) => [region.id, region.country])).toEqual([
      ['canada-overview', 'ca'],
      ['us-overview', 'us'],
      ['on', 'ca'],
      ['pe', 'ca'],
      ['us-wa', 'us'],
    ])
  })

  it('REQ-US-2 the US overview is a second overview, listed right after the Canadian one', () => {
    const manifest = parseManifest(withUs)
    expect(manifest.maps[1]).toMatchObject({ id: 'us-overview', name: 'United States overview', overview: true, country: 'us', maxzoom: 7 })
    expect(manifest.maps.filter((region) => region.overview).map((region) => region.id)).toEqual(['canada-overview', 'us-overview'])
  })

  it('REQ-US-1 a us- id without country us is refused', () => {
    const noCountry = withUs.replace(' country: us,', '')
    expect(() => parseManifest(noCountry)).toThrow(/us-wa/)
    expect(() => parseManifest(withUs.replace('country: us,', 'country: ca,'))).toThrow(/us-wa/)
  })

  it('REQ-US-1 the real manifest lists the 50 states and DC as us-<postal> regions', async () => {
    const manifest = parseManifest(await fs.readFile(path.resolve('content/manifest.yaml'), 'utf8'))
    const states = manifest.maps.filter((region) => region.country === 'us' && !region.overview)
    expect(states).toHaveLength(51)
    expect(states.every((region) => /^us-[a-z]{2}$/.test(region.id))).toBe(true)
    expect(states.map((region) => region.id)).toEqual(expect.arrayContaining(['us-wa', 'us-ak', 'us-hi', 'us-dc']))
    expect(manifest.maps.find((region) => region.id === 'us-overview')).toMatchObject({ overview: true, country: 'us' })
  })
})

describe('installing US maps', () => {
  let h: Harness
  let toolLog: string
  let fakeTool: string
  beforeEach(async () => {
    h = await createHarness()
    toolLog = path.join(h.dataDir, 'tool.log')
    fakeTool = path.join(h.dataDir, 'pmtiles')
    await fs.writeFile(fakeTool, `#!/bin/sh\necho "$@" >> "${toolLog}"\nprintf 'tiles' > "$3"\n`, { mode: 0o755 })
  })
  afterEach(() => h.cleanup())
  const tools = { findBinary: async () => fakeTool, buildUrl: async () => 'https://build.test/20261117.pmtiles' }
  const mapNames = async () => (await fs.readdir(path.join(h.dataDir, 'maps')).catch(() => [])).sort()
  const ctx = () => ({ ...h.ctx, manifest: parseManifest(withUs) })

  it('REQ-US-2 asking for a US state also installs the US overview', async () => {
    expect(await installMaps(ctx(), ['us-wa'], tools)).toBe(0)
    expect(await mapNames()).toEqual(['canada-overview.pmtiles', 'us-overview.pmtiles', 'us-wa.pmtiles'])
    expect((await fs.readFile(toolLog, 'utf8')).trim().split('\n')).toHaveLength(3)
  })

  it('REQ-US-2 asking only for provinces does not install the US overview', async () => {
    expect(await installMaps(ctx(), ['pe'], tools)).toBe(0)
    expect(await mapNames()).toEqual(['canada-overview.pmtiles', 'pe.pmtiles'])
  })

  it('REQ-US-1 an unknown map is reported as a map, not a province, and the US overview cannot be requested', async () => {
    expect(await installMaps(ctx(), ['zz'], tools)).toBe(64)
    expect(await installMaps(ctx(), ['us-overview'], tools)).toBe(64)
    expect(h.logs.join('\n')).toMatch(/Unknown map "zz"\. Use: on pe us-wa/)
  })
})

import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildStyle } from '../src/renderer/src/map/style'
import { EXIT_INCOMPLETE, EXIT_OK, EXIT_USAGE } from '../src/setup/context'
import { finishUsData, installUsDataIfMapped } from '../src/setup/datasets/us'
import { installedCoverage } from '../src/shared/coverage'
import { parseManifest } from '../src/shared/manifest'
import { mapFile } from '../src/shared/mapPacks'
import type { MapConfig } from '../src/shared/types'
import { createHarness, TEST_MANIFEST, type Harness } from './helpers'

const US_OVERVIEW = '  us_overview: {id: us-overview, name: United States overview, bbox: [-179.2, 18.5, -66.9, 71.5], maxzoom: 7, size: 0.0001}\n'
const US_REGION = '    - {id: us-wa, name: Washington, country: us, bbox: [-124.85, 45.54, -116.92, 49.0], maxzoom: 15}\n'
const withUs = parseManifest(TEST_MANIFEST.replace(/(  overview: .*\n)/, `$1${US_OVERVIEW}`).trimEnd() + '\n' + US_REGION)

/** Puts an empty map file on disk, as an installed map has one. */
async function installFakeMap(dataDir: string, regionId: string): Promise<void> {
  await fs.mkdir(path.dirname(mapFile(dataDir, regionId)), { recursive: true })
  await fs.writeFile(mapFile(dataDir, regionId), 'tiles')
}

describe('a US state, not the US overview, makes the coverage US', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())

  it('REQ-US-2 the US overview alone leaves the coverage as Canada', async () => {
    await installFakeMap(h.dataDir, 'us-overview')
    expect(await installedCoverage(h.dataDir, withUs)).toEqual({ name: 'Canada', us: false })
  })

  it('REQ-US-2 an installed US state makes the coverage Canada and the United States', async () => {
    await installFakeMap(h.dataDir, 'us-overview')
    await installFakeMap(h.dataDir, 'us-wa')
    expect(await installedCoverage(h.dataDir, withUs)).toEqual({ name: 'Canada and the United States', us: true })
  })

  it('REQ-US-2 the US overview alone does not change the map style', () => {
    const region = (id: string, name: string, overview: boolean, country: 'ca' | 'us') => ({ id, name, bbox: [-141, 41, -52, 83] as const, maxzoom: 8, overview, installed: true, bytes: 1, country })
    const config: MapConfig = { serverUrl: 'http://127.0.0.1:5000', regions: [region('canada-overview', 'Canada overview', true, 'ca'), region('us-overview', 'United States overview', true, 'us')], placeSearch: false, overlays: [], home: null }
    const paint = JSON.stringify((buildStyle(config, false).layers.find((layer) => layer.id === 'us-overview:places_country') as { paint?: Record<string, unknown> }).paint?.['text-opacity'])
    expect(paint).toBe(JSON.stringify(['case', ['==', ['coalesce', ['get', 'name:en'], ['get', 'name']], 'Canada'], 1, 0.45]))
  })

  it('REQ-US-3 with only the US overview installed, the US data is not downloaded', async () => {
    await installFakeMap(h.dataDir, 'us-overview')
    let downloads = 0
    const ctx = { ...h.ctx, manifest: withUs, fetchImpl: (async () => (downloads += 1, new Response('', { status: 404 }))) as unknown as typeof fetch }
    expect(await installUsDataIfMapped(ctx)).toBeNull()
    expect(downloads).toBe(0)
  })
})

describe('setup exit code when the US data step fails', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())
  const failingCtx = () => ({ ...h.ctx, manifest: withUs, fetchImpl: (async () => new Response('', { status: 404 })) as unknown as typeof fetch })

  it('REQ-US-3 a US state installed and the US data failing makes the run incomplete, and the problem is printed', async () => {
    await installFakeMap(h.dataDir, 'us-wa')
    const ctx = failingCtx()
    expect(await finishUsData(ctx, EXIT_OK)).toBe(EXIT_INCOMPLETE)
    expect(h.logs.join('\n')).toMatch(/US place names: the download answered 404/)
  })

  it('REQ-US-3 a map failure keeps its own exit code', async () => {
    await installFakeMap(h.dataDir, 'us-wa')
    expect(await finishUsData(failingCtx(), EXIT_USAGE)).toBe(EXIT_USAGE)
  })

  it('REQ-US-3 with no US state installed, nothing is downloaded and the exit code is unchanged', async () => {
    let downloads = 0
    const ctx = { ...h.ctx, manifest: withUs, fetchImpl: (async () => (downloads += 1, new Response('', { status: 404 }))) as unknown as typeof fetch }
    expect(await finishUsData(ctx, EXIT_OK)).toBe(EXIT_OK)
    expect(downloads).toBe(0)
  })
})

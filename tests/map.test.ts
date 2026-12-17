import fs from 'node:fs/promises'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startMapServer, parseRange, type MapServer } from '../src/main/map/mapServer'
import { createMapService } from '../src/main/map/mapService'
import { createPinStore } from '../src/main/pins'
import { installMaps, listMaps, removeMapCommand } from '../src/setup/commands/maps'
import { installPlaces } from '../src/setup/datasets/places'
import { formatCoordinates, parseCoordinates } from '../src/shared/coordinates'
import { createCsvParser, parseCsv } from '../src/shared/csv'
import { parseManifest } from '../src/shared/manifest'
import { extractMap, findRegion, installedMaps, latestBuildUrl, mapFile, MapOfflineError } from '../src/shared/mapPacks'
import { openPlaceIndex, placesFromCsv } from '../src/shared/places'
import type { MapInstallEvent } from '../src/shared/types'
import { createHarness, TEST_MANIFEST, type Harness } from './helpers'

const PLACES_CSV = `CGNDB ID,Geographical Name,ISO Language Code,Language,Syllabic Form,Generic Term,Generic Category,Concise Code,Toponymic Feature ID,Latitude,Longitude,Location,Province - Territory,Relevance at Scale,Decision Date,Source
AAAAA,Pine Lake,und,Undetermined,,Lake,Water Feature,LAKE,f1,50.1000000,-90.2000000,Kenora,Ontario,50000,1990-01-01,Ontario
AAAAB,Pine Lake,und,Undetermined,,Town,Populated Place,TOWN,f2,51.5000000,-95.5000000,,Manitoba,250000,1990-01-01,Manitoba
AAAAC,"Pine Portage, Old",und,Undetermined,,Locality,Populated Place,UNP,f3,49.0000000,-88.0000000,,Ontario,50000,1990-01-01,Ontario
AAAAD,Baie-Saint-Élan,fra,French,,Bay,Water Feature,BAY,f4,48.2000000,-66.1000000,,Quebec,1000000,1990-01-01,Quebec
AAAAE,Nowhere,und,Undetermined,,Hill,Terrain Feature,MTN,f5,,,,Ontario,50000,1990-01-01,Ontario
`
const BUILDS = [{ key: '20261116.pmtiles' }, { key: '20261117.pmtiles' }, { key: 'latest.json' }, {}]
const jsonFetch = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
const offlineFetch = (async () => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch

describe('map regions in the manifest', () => {
  it('REQ-MAP-0 lists the overview first, then one pack per province or territory', async () => {
    const manifest = parseManifest(await fs.readFile('content/manifest.yaml', 'utf8'))
    expect(manifest.maps[0]).toMatchObject({ id: 'canada-overview', overview: true, maxzoom: 8 })
    const canadian = manifest.maps.filter((region) => region.country === 'ca')
    expect(canadian.slice(1).map((region) => region.id)).toEqual(['bc', 'ab', 'sk', 'mb', 'on', 'qc', 'nb', 'ns', 'pe', 'nl', 'yt', 'nt', 'nu'])
    expect(canadian.slice(1).every((region) => !region.overview && region.maxzoom === 15 && region.sizeGb !== null)).toBe(true)
    expect(manifest.defaultRegions).toEqual(['on'])
    expect(findRegion(manifest, 'ON')?.name).toBe('Ontario')
  })

  it('REQ-MAP-0 rejects a default province that is not listed, and a duplicated id', () => {
    expect(() => parseManifest(TEST_MANIFEST.replace('default_regions: ["on"]', 'default_regions: ["zz"]'))).toThrow(/default map "zz" is not listed/)
    expect(() => parseManifest(TEST_MANIFEST.replace('id: "pe"', 'id: "on"'))).toThrow(/two maps share an id/)
  })
})

describe('coordinates', () => {
  it('REQ-MAP-2 reads a latitude and longitude typed in the usual ways', () => {
    expect(parseCoordinates('49.8, -86.5')).toEqual({ lat: 49.8, lon: -86.5, assumedWest: false })
    expect(parseCoordinates(' 49.8  -86.5 ')).toEqual({ lat: 49.8, lon: -86.5, assumedWest: false })
    expect(parseCoordinates('49.8 N, 86.5 W')).toEqual({ lat: 49.8, lon: -86.5, assumedWest: false })
    expect(parseCoordinates('86.5°W 49.8°N')).toEqual({ lat: 49.8, lon: -86.5, assumedWest: false })
    expect(formatCoordinates(49.8, -86.5)).toBe('49.80000, -86.50000')
  })

  it('REQ-MAP-2 takes an unsigned longitude inside Canada to be west, and says so', () => {
    expect(parseCoordinates('49.8, 86.5')).toEqual({ lat: 49.8, lon: -86.5, assumedWest: true })
    expect(parseCoordinates('10, 20')).toEqual({ lat: 10, lon: 20, assumedWest: false })
  })

  it('REQ-MAP-2 returns nothing for text that is not a coordinate pair', () => {
    for (const text of ['Thunder Bay', '49.8', '95, 10', '49.8, 200', '', '1 2 3']) expect(parseCoordinates(text), text).toBeNull()
  })
})

describe('place names', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())
  const placesFile = () => path.join(h.dataDir, 'places.db')
  const serveZip = () => h.server.files.set('places.zip', Buffer.from(zipSync({ 'cgn_canada_csv_eng.csv': strToU8(`﻿${PLACES_CSV}`) })))

  it('REQ-MAP-2 reads CSV with quoted commas, doubled quotes and line breaks inside quotes', () => {
    const text = '﻿a,"b,c","d ""e""",\r\n"line\nbreak",x\n\n"",last\n6" Pipe Creek,next\nafter,row'
    // A quote in the middle of a field, as in a name like 6" Pipe Creek, is an ordinary character.
    const expected = [['a', 'b,c', 'd "e"', ''], ['line\nbreak', 'x'], ['', 'last'], ['6" Pipe Creek', 'next'], ['after', 'row']]
    expect(parseCsv(text)).toEqual(expected)
    // The same rows come out however the text is cut into pieces, even mid-quote or mid line ending.
    for (const size of [1, 2, 3, 5, 11]) {
      const rows: string[][] = []
      const parser = createCsvParser((row) => rows.push(row))
      for (let at = 0; at < text.length; at += size) parser.feed(text.slice(at, at + size))
      parser.end()
      expect(rows, `pieces of ${size}`).toEqual(expected)
    }
    expect(placesFromCsv(PLACES_CSV).map((place) => place.name)).toEqual(['Pine Lake', 'Pine Lake', 'Pine Portage, Old', 'Baie-Saint-Élan'])
  })

  it('REQ-MAP-2 setup builds the place index, and search finds towns before other features of the same name', async () => {
    serveZip()
    expect(await installPlaces(h.ctx, h.server.url('places.zip'))).toBeNull()
    const index = openPlaceIndex(placesFile())!
    expect(index.count()).toBe(4)
    expect(index.search('pine lake')).toEqual([
      { name: 'Pine Lake', kind: 'Town', province: 'Manitoba', lat: 51.5, lon: -95.5, country: 'ca' },
      { name: 'Pine Lake', kind: 'Lake', province: 'Ontario', lat: 50.1, lon: -90.2, country: 'ca' },
    ])
    // The last word may be half typed, accents are optional, and punctuation is ignored.
    expect(index.search('pine po').map((place) => place.name)).toEqual(['Pine Portage, Old'])
    expect(index.search('baie saint elan')[0]).toMatchObject({ name: 'Baie-Saint-Élan', province: 'Quebec' })
    expect(index.search('"; DROP TABLE places; --')).toEqual([])
    expect(index.search('   ')).toEqual([])
    index.close()
    expect(h.logs.join('\n')).toMatch(/built {4}place index \(4 places\)/)
  })

  it('REQ-MAP-2 setup does not download the place names again once the index exists', async () => {
    serveZip()
    await installPlaces(h.ctx, h.server.url('places.zip'))
    h.server.requests.length = 0
    expect(await installPlaces(h.ctx, h.server.url('places.zip'))).toBeNull()
    expect(h.server.requests).toEqual([])
  })

  it('REQ-MAP-2 a failed download is reported, and the app sees no index', async () => {
    expect(await installPlaces(h.ctx, h.server.url('missing.zip'))).toMatch(/place names: the download answered 404/)
    expect(openPlaceIndex(placesFile())).toBeNull()
  })
})

describe('pins', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())

  it('REQ-MAP-3 stores a pin with its name, kind and note in a GeoJSON file', async () => {
    const file = path.join(h.dataDir, 'pins.geojson')
    const pins = createPinStore(file, () => new Date('2026-11-18T12:00:00Z'))
    expect(await pins.list()).toEqual([])
    const pin = await pins.add({ name: '  North cache ', kind: 'cache', note: 'Under the spruce', lat: 49.8, lon: -86.5 })
    expect(pin).toMatchObject({ name: 'North cache', kind: 'cache', note: 'Under the spruce', lat: 49.8, lon: -86.5, createdAt: '2026-11-18T12:00:00.000Z' })

    const saved = JSON.parse(await fs.readFile(file, 'utf8'))
    expect(saved).toEqual({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: pin.id, geometry: { type: 'Point', coordinates: [-86.5, 49.8] }, properties: { name: 'North cache', kind: 'cache', note: 'Under the spruce', createdAt: '2026-11-18T12:00:00.000Z' } }],
    })
    const updated = await pins.update(pin.id, { name: 'Emptied cache', kind: 'searched', lat: 49.8, lon: -86.5 })
    expect(updated).toMatchObject({ id: pin.id, name: 'Emptied cache', kind: 'searched', note: '' })
    await pins.remove(pin.id)
    expect(await pins.list()).toEqual([])
  })

  it('REQ-MAP-3 rejects a pin with no name, an unknown kind or impossible coordinates', async () => {
    const pins = createPinStore(path.join(h.dataDir, 'pins.geojson'))
    for (const bad of [{ name: ' ', kind: 'cache', lat: 1, lon: 1 }, { name: 'x', kind: 'treasure', lat: 1, lon: 1 }, { name: 'x', kind: 'cache', lat: 95, lon: 1 }, 'nonsense']) {
      await expect(pins.add(bad)).rejects.toThrow()
    }
    await expect(pins.update('nope', { name: 'x', kind: 'cache', lat: 1, lon: 1 })).rejects.toThrow(/no longer exists/)
    expect(await pins.list()).toEqual([])
  })
})

describe('map packs', () => {
  let h: Harness
  let fakeTool: string
  let toolLog: string
  beforeEach(async () => {
    h = await createHarness()
    toolLog = path.join(h.dataDir, 'tool.log')
    fakeTool = path.join(h.dataDir, 'pmtiles')
    // Stands in for the pmtiles tool: records its arguments, prints progress, and writes the output file.
    await fs.writeFile(fakeTool, `#!/bin/sh\necho "$@" >> "${toolLog}"\nif [ -n "$FAKE_PMTILES_FAIL" ]; then echo "half" > "$3"; echo "fetch error: connection reset" >&2; exit 1; fi\necho "fetching 10 tiles"\nprintf 'tiles for %s' "$4" > "$3"\necho "Completed"\n`, { mode: 0o755 })
    delete process.env.FAKE_PMTILES_FAIL
  })
  afterEach(() => h.cleanup())
  const tools = () => ({ findBinary: async () => fakeTool, buildUrl: async () => 'https://build.test/20261117.pmtiles' })
  const mapNames = async () => (await fs.readdir(path.join(h.dataDir, 'maps')).catch(() => [])).sort()
  const region = (id: string) => findRegion(h.manifest, id)!

  it('REQ-SETUP-9 extracts a region with its bounding box and zoom, and the file appears only when complete', async () => {
    const progress: string[] = []
    const installed = await extractMap({ dataDir: h.dataDir, region: region('pe'), binary: fakeTool, buildUrl: 'https://build.test/x.pmtiles', onProgress: (line) => progress.push(line) })
    expect(installed.bytes).toBeGreaterThan(0)
    expect((await fs.readFile(toolLog, 'utf8')).trim()).toBe(`extract https://build.test/x.pmtiles ${mapFile(h.dataDir, 'pe')}.part --bbox=-64.42,45.95,-61.97,47.06 --maxzoom=15`)
    expect(progress).toEqual(['fetching 10 tiles', 'Completed'])
    expect(await mapNames()).toEqual(['pe.pmtiles'])
  })

  it('REQ-SETUP-9 a failed extract leaves no partial file behind and reports why', async () => {
    process.env.FAKE_PMTILES_FAIL = '1'
    await expect(extractMap({ dataDir: h.dataDir, region: region('pe'), binary: fakeTool, buildUrl: 'u' })).rejects.toThrow(/stopped with code 1\. fetch error: connection reset/)
    expect(await mapNames()).toEqual([])
  })

  it('REQ-SETUP-9 picks the newest daily build, and reports being offline as such', async () => {
    expect(await latestBuildUrl(jsonFetch(BUILDS))).toBe('https://build.protomaps.com/20261117.pmtiles')
    await expect(latestBuildUrl(offlineFetch)).rejects.toBeInstanceOf(MapOfflineError)
    await expect(latestBuildUrl(jsonFetch({}, 503))).rejects.toBeInstanceOf(MapOfflineError)
    await expect(latestBuildUrl(jsonFetch([{ key: 'nope' }]))).rejects.toThrow(/no usable build/)
  })

  it('REQ-SETUP-9 install extracts the overview and the named provinces, and skips what is already there', async () => {
    expect(await installMaps(h.ctx, ['pe'], tools())).toBe(0)
    expect(await mapNames()).toEqual(['canada-overview.pmtiles', 'pe.pmtiles'])
    await fs.rm(toolLog)

    expect(await installMaps(h.ctx, ['pe', 'on'], tools())).toBe(0)
    expect((await fs.readFile(toolLog, 'utf8')).trim().split('\n')).toHaveLength(1)
    expect(await mapNames()).toEqual(['canada-overview.pmtiles', 'on.pmtiles', 'pe.pmtiles'])
    expect(h.logs.join('\n')).toMatch(/ok {7}map pe \(already installed, skipping\)/)
  })

  it('REQ-SETUP-9 without --provinces the manifest default (Ontario) is used', async () => {
    expect(await installMaps(h.ctx, h.manifest.defaultRegions, tools())).toBe(0)
    expect(await mapNames()).toEqual(['canada-overview.pmtiles', 'on.pmtiles'])
  })

  it('REQ-SETUP-9 refuses an unknown province and names the valid ones', async () => {
    expect(await installMaps(h.ctx, ['zz'], tools())).toBe(64)
    expect(await installMaps(h.ctx, ['canada-overview'], tools())).toBe(64)
    expect(h.logs.join('\n')).toMatch(/Unknown map "zz"\. Use: on pe/)
    expect(await mapNames()).toEqual([])
  })

  it('REQ-SETUP-9 says what to do when the tool is missing or the computer is offline', async () => {
    expect(await installMaps(h.ctx, ['pe'], { ...tools(), findBinary: async () => null })).toBe(1)
    expect(h.logs.at(-1)).toBe('The pmtiles tool is not installed. Install it with: brew install pmtiles')
    expect(await installMaps(h.ctx, ['pe'], { ...tools(), buildUrl: () => latestBuildUrl(offlineFetch) })).toBe(1)
    expect(h.logs.at(-1)).toBe('Downloading a map needs an internet connection. Nothing was changed.')
    expect(await mapNames()).toEqual([])
  })

  it('REQ-SETUP-9 map remove deletes one province and map list shows what is installed', async () => {
    await installMaps(h.ctx, ['pe', 'on'], tools())
    expect(await removeMapCommand(h.ctx, 'PE')).toBe(0)
    expect(await mapNames()).toEqual(['canada-overview.pmtiles', 'on.pmtiles'])
    h.logs.length = 0
    await listMaps(h.ctx)
    expect(h.logs.map((line) => line.trim().split(/\s+/).slice(0, 2).join(' '))).toEqual(['installed canada-overview', 'installed on', 'missing pe'])
  })

  it('REQ-MAP-8 the overview is never removed', async () => {
    await installMaps(h.ctx, ['pe'], tools())
    expect(await removeMapCommand(h.ctx, 'canada-overview')).toBe(64)
    expect(h.logs.at(-1)).toBe('The Canada overview map is always kept.')
    expect(await mapNames()).toEqual(['canada-overview.pmtiles', 'pe.pmtiles'])
  })

  describe('from the Map screen', () => {
    const service = (overrides: Partial<Parameters<typeof createMapService>[0]> = {}) => {
      const events: MapInstallEvent[] = []
      return { events, maps: createMapService({ dataDir: h.dataDir, manifest: h.manifest, emit: (event) => events.push(event), ...tools(), ...overrides }) }
    }

    it('REQ-MAP-6 downloads a province with the same extract as setup, reports progress, and lists it as installed', async () => {
      const { maps, events } = service()
      expect((await maps.regions()).map((entry) => [entry.id, entry.installed])).toEqual([['canada-overview', false], ['on', false], ['pe', false]])

      await maps.install('pe')

      expect(events).toEqual([
        { type: 'progress', regionId: 'pe', line: 'fetching 10 tiles' },
        { type: 'progress', regionId: 'pe', line: 'Completed' },
        { type: 'done', regionId: 'pe' },
      ])
      const pe = (await maps.regions()).find((entry) => entry.id === 'pe')!
      expect(pe).toMatchObject({ installed: true, name: 'Prince Edward Island', overview: false, bbox: [-64.42, 45.95, -61.97, 47.06] })
      expect(pe.bytes).toBeGreaterThan(0)
      // An uninstalled region reports its expected size instead.
      expect((await maps.regions()).find((entry) => entry.id === 'on')!.bytes).toBe(200_000)
    })

    it('REQ-MAP-7 offline, it says a connection is needed and changes nothing', async () => {
      const { maps, events } = service({ buildUrl: () => latestBuildUrl(offlineFetch) })
      await maps.install('pe')
      expect(events).toEqual([{ type: 'failed', regionId: 'pe', message: 'Downloading a map needs an internet connection. Nothing was changed.' }])
      expect(await mapNames()).toEqual([])
      expect(await fs.stat(toolLog).catch(() => null)).toBeNull()
    })

    it('REQ-MAP-6 a failed download is reported and can be tried again', async () => {
      process.env.FAKE_PMTILES_FAIL = '1'
      const { maps, events } = service()
      await maps.install('pe')
      expect(events.at(-1)).toMatchObject({ type: 'failed', regionId: 'pe' })
      delete process.env.FAKE_PMTILES_FAIL
      await maps.install('pe')
      expect(events.at(-1)).toEqual({ type: 'done', regionId: 'pe' })
    })

    it('REQ-MAP-8 removes a province and frees its file, refuses the overview, and rejects an unknown id', async () => {
      const { maps } = service()
      await installMaps(h.ctx, ['pe'], tools())
      await maps.remove('pe')
      expect(await mapNames()).toEqual(['canada-overview.pmtiles'])
      await expect(maps.remove('canada-overview')).rejects.toThrow('The Canada overview map is always kept.')
      await expect(maps.remove('zz')).rejects.toThrow('That map is not in the list.')
      await expect(maps.install({ id: 'pe' })).rejects.toThrow('That map is not in the list.')
      expect((await installedMaps(h.dataDir, h.manifest)).map((installed) => installed.region.id)).toEqual(['canada-overview'])
    })
  })
})

describe('map server', () => {
  let h: Harness
  let server: MapServer
  beforeEach(async () => {
    h = await createHarness()
    await fs.mkdir(path.join(h.dataDir, 'maps'), { recursive: true })
    await fs.writeFile(path.join(h.dataDir, 'maps', 'pe.pmtiles'), '0123456789')
    server = await startMapServer(h.dataDir, path.resolve('resources/map'))
  })
  afterEach(async () => {
    await server.close()
    await h.cleanup()
  })
  const get = (route: string, headers: Record<string, string> = {}) => fetch(server.baseUrl + route, { headers })

  it('REQ-MAP-1 serves tile files by byte range, on the loopback address', async () => {
    expect(server.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    const part = await get('/tiles/pe.pmtiles', { Range: 'bytes=2-5' })
    expect(part.status).toBe(206)
    expect(await part.text()).toBe('2345')
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(part.headers.get('etag')).toMatch(/^"10-\d+"$/)
    expect(part.headers.get('access-control-allow-origin')).toBe('*')
    expect(await (await get('/tiles/pe.pmtiles', { Range: 'bytes=7-' })).text()).toBe('789')
    expect(await (await get('/tiles/pe.pmtiles')).text()).toBe('0123456789')
    expect((await get('/tiles/pe.pmtiles', { Range: 'bytes=50-60' })).status).toBe(416)
    expect(parseRange('bytes=0-99', 10)).toEqual({ start: 0, end: 9 })
    expect(parseRange('lines=1-2', 10)).toBeNull()
  })

  it('REQ-MAP-1 serves the bundled fonts and sprites, so the map needs no remote asset', async () => {
    const glyphs = await get('/fonts/Noto%20Sans%20Regular/0-255.pbf')
    expect(glyphs.status).toBe(200)
    expect((await glyphs.arrayBuffer()).byteLength).toBeGreaterThan(10_000)
    expect((await (await get('/sprites/light.json')).json()) as object).toBeTypeOf('object')
    expect((await get('/sprites/light@2x.png')).headers.get('content-type')).toBe('image/png')
    // A script that is not bundled gets an empty glyph set rather than an error.
    const missing = await get('/fonts/Noto%20Sans%20Regular/19968-20223.pbf')
    expect([missing.status, (await missing.arrayBuffer()).byteLength]).toEqual([200, 0])
    expect((await get('/fonts/Comic%20Sans/0-255.pbf')).status).toBe(404)
  })

  it('REQ-MAP-1 serves nothing outside its three folders', async () => {
    for (const route of ['/tiles/..%2Fstate.json', '/tiles/%2E%2E/state.json', '/tiles/sub/pe.pmtiles', '/fonts/..%2F..%2Fpackage.json/x', '/state.json', '/tiles/', '/other/pe.pmtiles']) {
      expect((await get(route)).status, route).toBe(404)
    }
    expect((await fetch(`${server.baseUrl}/tiles/pe.pmtiles`, { method: 'DELETE' })).status).toBe(404)
  })
})

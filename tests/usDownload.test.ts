import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs/promises'
import path from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMapService } from '../src/main/map/mapService'
import { installUsPlaces } from '../src/setup/datasets/places'
import { parseManifest } from '../src/shared/manifest'
import { mapFile } from '../src/shared/mapPacks'
import { dataPaths } from '../src/shared/paths'
import { buildPlaceIndex, buildUsPlaces, openPlaceIndex } from '../src/shared/places'
import type { MapInstallEvent } from '../src/shared/types'
import { createHarness, tempDir, TEST_MANIFEST, type Harness } from './helpers'

const US_OVERVIEW = '  us_overview: {id: us-overview, name: United States overview, bbox: [-179.2, 18.5, -66.9, 71.5], maxzoom: 7, size: 0.0001}\n'
const US_REGION = '    - {id: us-wa, name: Washington, country: us, bbox: [-124.85, 45.54, -116.92, 49.0], maxzoom: 15}\n'
const manifest = parseManifest(TEST_MANIFEST.replace(/(  overview: .*\n)/, `$1${US_OVERVIEW}`).trimEnd() + '\n' + US_REGION)

const HEADER = 'feature_id|feature_name|feature_class|state_name|state_numeric|county_name|county_numeric|map_name|date_created|date_edited|bgn_type|bgn_authority|bgn_date|prim_lat_dms|prim_long_dms|prim_lat_dec|prim_long_dec|source_lat_dms|source_long_dms|source_lat_dec|source_long_dec'
const gnisRow = (id: number, name: string, cls: string, state: string, lat: string, lon: string): string =>
  [id, name, cls, state, '53', 'Spokane', '063', 'Spokane NW', '02/08/1980', '', '', '', '', '', '', lat, lon, '', '', '', ''].join('|')
const GNIS = [HEADER, gnisRow(1, 'Spokane', 'Populated Place', 'Washington', '47.6587802', '-117.4260466'), gnisRow(2, 'Spokane River', 'Stream', 'Washington', '47.7', '-117.5')].join('\n') + '\n'
const CA_CSV = `CGNDB ID,Geographical Name,ISO Language Code,Language,Syllabic Form,Generic Term,Generic Category,Concise Code,Toponymic Feature ID,Latitude,Longitude,Location,Province - Territory,Relevance at Scale,Decision Date,Source
AAAAA,Pine Lake,und,Undetermined,,Town,Populated Place,TOWN,f1,50.1000000,-90.2000000,Kenora,Ontario,250000,1990-01-01,Ontario
`

describe('installing a US state in the app', () => {
  let h: Harness
  let tool: string
  let events: MapInstallEvent[]
  let usCalls: number
  let usProblem: string | null

  beforeEach(async () => {
    h = await createHarness()
    tool = path.join(h.dataDir, 'pmtiles')
    await fs.writeFile(tool, `#!/bin/sh\nprintf 'tiles' > "$3"\n`, { mode: 0o755 })
    events = []
    usCalls = 0
    usProblem = null
  })
  afterEach(() => h.cleanup())

  const service = () =>
    createMapService({
      dataDir: h.dataDir,
      manifest,
      emit: (event) => events.push(event),
      findBinary: async () => tool,
      buildUrl: async () => 'https://build.test/20261117.pmtiles',
      installUsData: async () => ((usCalls += 1), usProblem),
    })
  const maps = async () => (await fs.readdir(path.dirname(mapFile(h.dataDir, 'x')))).sort()

  it('REQ-US-2 installing a US state also extracts the US overview and runs the US data installer', async () => {
    await service().install('us-wa')
    expect(await maps()).toEqual(['us-overview.pmtiles', 'us-wa.pmtiles'])
    expect(usCalls).toBe(1)
    expect(events.at(-1)).toEqual({ type: 'done', regionId: 'us-wa' })
  })

  it('REQ-US-2 installing a province neither extracts the US overview nor runs the US data installer', async () => {
    await service().install('pe')
    expect(await maps()).toEqual(['pe.pmtiles'])
    expect(usCalls).toBe(0)
    expect(events.at(-1)).toEqual({ type: 'done', regionId: 'pe' })
  })

  it('REQ-US-3 a problem with the US data is reported as a failed event with its message', async () => {
    usProblem = 'US place names: the download answered 404. US place search will not work until this succeeds.'
    await service().install('us-wa')
    expect(events.at(-1)).toEqual({ type: 'failed', regionId: 'us-wa', message: usProblem })
  })
})

describe('US place names from the GNIS zip', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())

  it('REQ-US-3 the national place-names text is read, not the first text file in the zip', async () => {
    const other = strToU8([HEADER, gnisRow(9, 'Other Place', 'Summit', 'Idaho', '47.0', '-116.0'), ''].join('\n'))
    const national = strToU8(GNIS)
    h.server.files.set('gnis.zip', Buffer.from(zipSync({ 'Text/Other.txt': other, 'Text/DomesticNames_National.txt': national })))
    expect(await installUsPlaces(h.ctx, h.server.url('gnis.zip'))).toBeNull()
    const index = openPlaceIndex(dataPaths(h.dataDir).places)!
    try {
      expect(index.count('us')).toBe(2)
      expect(index.search('Other Place')).toEqual([])
    } finally {
      index.close()
    }
  })

  it('REQ-US-3 the place index gets a nearest-place index on populated and latitude', async () => {
    const dir = await tempDir()
    const file = path.join(dir, 'places.sqlite')
    buildPlaceIndex(file, CA_CSV)
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'places_nearby'").get()).toEqual({ name: 'places_nearby' })
    } finally {
      db.close()
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('REQ-US-3 US places go into an index built before the country column existed, and Canadian places can be rebuilt over both', async () => {
    const dir = await tempDir()
    const file = path.join(dir, 'places.sqlite')
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE places (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, populated INTEGER NOT NULL, province TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, relevance INTEGER NOT NULL);
      CREATE VIRTUAL TABLE places_fts USING fts5(name, tokenize = 'unicode61 remove_diacritics 2');`)
    const { lastInsertRowid } = old.prepare('INSERT INTO places (name, kind, populated, province, lat, lon, relevance) VALUES (?, ?, ?, ?, ?, ?, ?)').run('Old Town', 'Town', 1, 'Ontario', 50, -90, 0)
    old.prepare('INSERT INTO places_fts (rowid, name) VALUES (?, ?)').run(lastInsertRowid, 'Old Town')
    old.close()
    try {
      expect(buildUsPlaces(file, GNIS)).toBe(2)
      const before = openPlaceIndex(file)!
      expect([before.count('us'), before.count('ca')]).toEqual([2, 1])
      before.close()
      expect(buildPlaceIndex(file, CA_CSV)).toBe(1)
      const after = openPlaceIndex(file)!
      expect([after.count('us'), after.count('ca')]).toEqual([2, 1])
      expect(after.search('Old Town')).toEqual([])
      expect(after.search('Spokane')[0]).toMatchObject({ country: 'us', province: 'Washington' })
      after.close()
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})

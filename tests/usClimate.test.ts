import fs from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installUsClimate } from '../src/setup/datasets/climate'
import { climatePaths, createClimate, describeConditions, openClimate } from '../src/shared/climate/conditions'
import type { Station } from '../src/shared/climate/normals'
import { createHarness, type Harness } from './helpers'

type Column = (month: number) => number | string

/** One NOAA monthly-normals file: quoted columns, values space padded, twelve rows. */
function normalsCsv(station: string, name: string, lat: number, lon: number, elevation: number, columns: Record<string, Column>): string {
  const names = Object.keys(columns)
  const pad = (value: number | string): string => `"${String(value).padStart(8)}"`
  const lines = [['STATION', 'DATE', 'LATITUDE', 'LONGITUDE', 'ELEVATION', 'NAME', ...names].map((title) => `"${title}"`).join(',')]
  for (let month = 0; month < 12; month++) {
    lines.push([`"${station}"`, `"${String(month + 1).padStart(2, '0')}"`, pad(lat), pad(lon), pad(elevation), `"${name}"`, ...names.map((title) => pad(columns[title]!(month)))].join(','))
  }
  return lines.join('\n') + '\n'
}
const january = (value: number | string, rest: number | string): Column => (month) => (month === 0 ? value : rest)
// Spokane January (1991-2020): the figures the tests convert.
const spokane = normalsCsv('USW00024157', 'SPOKANE INTL AP, WA US', 47.6, -117.5, 720.3, {
  'MLY-TAVG-NORMAL': january(29.6, 40),
  'MLY-TMAX-NORMAL': (month) => (month === 0 ? 34.5 : month === 3 ? '' : 50),
  'MLY-TMIN-NORMAL': january(24.7, 30),
  'MLY-PRCP-NORMAL': (month) => (month === 0 ? 1.97 : month === 1 ? -7777 : month === 2 ? -9999 : month === 3 ? -8888 : -6666),
  'MLY-SNOW-NORMAL': (month) => (month === 0 ? 12.3 : month === 2 ? -9999 : 0.5),
  'MLY-TMIN-AVGNDS-LSTH032': january(25.9, 3),
  'MLY-TMAX-AVGNDS-LSTH032': january(11.7, 0),
})
const precipitationOnly = normalsCsv('US1WASP0001', 'SPOKANE 2 N, WA US', 47.7, -117.4, 600, { 'MLY-PRCP-NORMAL': january(1.5, 1) })
const canadian = normalsCsv('CA001000001', 'ALERT, NU CA', 82.5, -62.3, 30, { 'MLY-TAVG-NORMAL': january(-20, 0) })
const puertoRico = normalsCsv('USW00011641', 'SAN JUAN L M MARIN INTL AP, PR US', 18.4, -66, 3, { 'MLY-TAVG-NORMAL': january(77, 80) })

describe('US climate normals', () => {
  async function load() {
    // Imported inside the test so a missing module fails this test alone.
    return (await import('../src/shared/climate/usNormals')).stationsFromUsNormals([spokane, precipitationOnly, canadian, puertoRico])
  }

  it('REQ-US-4 Spokane January is converted to °C, mm and cm', async () => {
    const station = (await load()).find((entry) => entry.name === 'SPOKANE INTL AP')!
    expect(station).toMatchObject({ province: 'WA', country: 'us', lat: 47.6, lon: -117.5, elevation: 720.3, yearly: {} })
    expect(station.monthly.meanTemp![0]).toBe(-1.3)
    expect(station.monthly.maxTemp![0]).toBe(1.4)
    expect(station.monthly.minTemp![0]).toBe(-4.1)
    expect(station.monthly.precipitation![0]).toBe(50)
    expect(station.monthly.snowfall![0]).toBe(31.2)
    expect(station.monthly.daysBelowFreezing![0]).toBe(25.9)
    expect(station.monthly.daysMaxBelowFreezing![0]).toBe(11.7)
    expect(Object.keys(station.monthly).sort()).toEqual(['daysBelowFreezing', 'daysMaxBelowFreezing', 'maxTemp', 'meanTemp', 'minTemp', 'precipitation', 'snowfall'])
    expect(station.monthly.meanTemp).toHaveLength(12)
  })

  it('REQ-US-4 a trace (-7777) is zero, and -9999, -8888, -6666 and blanks are no value', async () => {
    const { monthly } = (await load()).find((entry) => entry.name === 'SPOKANE INTL AP')!
    expect(monthly.precipitation!.slice(1, 5)).toEqual([0, null, null, null])
    expect(monthly.snowfall![2]).toBeNull()
    expect(monthly.maxTemp![3]).toBeNull()
  })

  it('REQ-US-4 stations without a mean temperature, and stations outside the US, are skipped', async () => {
    expect((await load()).map((station) => [station.name, station.province])).toEqual([['SPOKANE INTL AP', 'WA'], ['SAN JUAN L M MARIN INTL AP', 'PR']])
  })

  it('REQ-US-4 the download is a gzipped tar: its CSV entries are read and everything else is ignored', async () => {
    const h: Harness = await createHarness()
    try {
      const archive = gzipSync(tar([['normals/', ''], ['normals/README.txt', 'not a station'], ['normals/USW00024157.csv', spokane], ['normals/US1WASP0001.csv', precipitationOnly]]))
      const ctx = { ...h.ctx, fetchImpl: (async () => new Response(archive)) as unknown as typeof fetch }
      expect(await installUsClimate(ctx, 'https://example.test/us-normals.tar.gz')).toBeNull()
      const written = JSON.parse(await fs.readFile(climatePaths(h.dataDir).stationsUs, 'utf8')) as Station[]
      expect(written.map((station) => station.name)).toEqual(['SPOKANE INTL AP'])
    } finally {
      await h.cleanup()
    }
  })
})

describe('using US stations', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())
  const spokaneStation: Station = { name: 'SPOKANE INTL AP', province: 'WA', country: 'us', lat: 47.6, lon: -117.5, elevation: 720.3, monthly: { meanTemp: Array(12).fill(-1.3) }, yearly: {} }

  it('REQ-US-4 openClimate reads stations-us.json when stations.json does not exist', async () => {
    expect(openClimate(h.dataDir)).toBeNull()
    await fs.mkdir(climatePaths(h.dataDir).dir, { recursive: true })
    await fs.writeFile(climatePaths(h.dataDir).stationsUs, JSON.stringify([spokaneStation]))
    expect(openClimate(h.dataDir)?.nearestStation(47.66, -117.43)?.station.name).toBe('SPOKANE INTL AP')
  })

  it('REQ-US-4 for a US station, the ecozone line says that ecozones cover Canada only', () => {
    const text = describeConditions(createClimate([spokaneStation], []).conditions(47.66, -117.43, new Date('2027-01-15T12:00:00Z')))
    expect(text).toContain('Nearest climate station: SPOKANE INTL AP, WA')
    expect(text).toMatch(/Ecozone:.*cover Canada only/i)
  })
})

/** A ustar archive: a 512-byte header and zero-padded data per entry, then two empty blocks. Names ending in "/" are directories. */
function tar(entries: [string, string][]): Buffer {
  const blocks: Buffer[] = []
  for (const [name, text] of entries) {
    const data = Buffer.from(text)
    const header = Buffer.alloc(512)
    header.write(name, 0, 'utf8')
    header.write('0000644\0', 100)
    header.write('0000000\0', 108)
    header.write('0000000\0', 116)
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write('00000000000\0', 136)
    header.write('        ', 148)
    header.write(name.endsWith('/') ? '5' : '0', 156)
    header.write('ustar\0', 257)
    header.write('00', 263)
    header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148)
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return Buffer.concat(blocks)
}

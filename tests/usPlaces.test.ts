import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildPlaceIndex, buildUsPlaces, openPlaceIndex } from '../src/shared/places'
import { tempDir } from './helpers'

const CA_CSV = `CGNDB ID,Geographical Name,ISO Language Code,Language,Syllabic Form,Generic Term,Generic Category,Concise Code,Toponymic Feature ID,Latitude,Longitude,Location,Province - Territory,Relevance at Scale,Decision Date,Source
AAAAA,Pine Lake,und,Undetermined,,Town,Populated Place,TOWN,f1,50.1000000,-90.2000000,Kenora,Ontario,250000,1990-01-01,Ontario
`
const HEADER = 'feature_id|feature_name|feature_class|state_name|state_numeric|county_name|county_numeric|map_name|date_created|date_edited|bgn_type|bgn_authority|bgn_date|prim_lat_dms|prim_long_dms|prim_lat_dec|prim_long_dec|source_lat_dms|source_long_dms|source_lat_dec|source_long_dec'
const row = (id: number, name: string, cls: string, state: string, lat: string, lon: string): string =>
  [id, name, cls, state, '53', 'Spokane', '063', 'Spokane NW', '02/08/1980', '', '', '', '', '', '', lat, lon, '', '', '', ''].join('|')
const GNIS = [
  HEADER,
  row(1, 'Spokane', 'Populated Place', 'Washington', '47.6587802', '-117.4260466'),
  row(2, 'Spokane River', 'Stream', 'Washington', '47.7', '-117.5'),
  row(3, 'Pine Lake', 'Lake', 'Idaho', '47.0', '-116.5'),
  row(4, '', 'Stream', 'Idaho', '47.0', '-116.0'),
  row(5, 'No Coordinates', 'Summit', 'Idaho', '', ''),
  row(6, 'Null Island', 'Summit', 'Idaho', '0', '0'),
  row(7, 'Not A Number', 'Summit', 'Idaho', 'abc', '-116.0'),
].join('\n') + '\n'
const WITH_BOM = '﻿' + GNIS

describe('US place names', () => {
  let dir: string
  let file: string
  beforeEach(async () => {
    dir = await tempDir()
    file = path.join(dir, 'places.sqlite')
    buildPlaceIndex(file, CA_CSV)
  })
  afterEach(async () => {
    const { rm } = await import('node:fs/promises')
    await rm(dir, { recursive: true, force: true })
  })
  const search = (query: string) => {
    const index = openPlaceIndex(file)!
    try {
      return index.search(query)
    } finally {
      index.close()
    }
  }

  it.each([
    ['text', WITH_BOM],
    ['bytes', new TextEncoder().encode(WITH_BOM)],
  ])('REQ-US-3 a GNIS row becomes a US place with its state (%s)', (_kind, input) => {
    expect(buildUsPlaces(file, input)).toBe(3)
    expect(search('Spokane')[0]).toMatchObject({ name: 'Spokane', kind: 'Populated Place', province: 'Washington', country: 'us', lat: 47.6587802, lon: -117.4260466 })
  })

  it('REQ-US-3 a Canadian place stays in the index and keeps its country', () => {
    buildUsPlaces(file, WITH_BOM)
    const pines = search('Pine Lake')
    expect(pines.map((place) => [place.province, place.country]).sort()).toEqual([['Idaho', 'us'], ['Ontario', 'ca']])
  })

  it('REQ-US-3 rows with no name, no coordinates, bad coordinates or 0,0 are skipped', () => {
    buildUsPlaces(file, WITH_BOM)
    for (const skipped of ['No Coordinates', 'Null Island', 'Not A Number']) expect(search(skipped)).toEqual([])
    const index = openPlaceIndex(file)!
    expect([index.count('us'), index.count('ca')]).toEqual([3, 1])
    index.close()
  })

  it('REQ-US-3 building the US places again replaces the earlier ones instead of duplicating them', () => {
    buildUsPlaces(file, WITH_BOM)
    expect(buildUsPlaces(file, WITH_BOM)).toBe(3)
    expect(search('Spokane').filter((place) => place.name === 'Spokane')).toHaveLength(1)
    expect(search('Pine Lake')).toHaveLength(2)
  })

  it('REQ-US-3 rebuilding the Canadian places keeps the US ones', () => {
    buildUsPlaces(file, WITH_BOM)
    expect(buildPlaceIndex(file, CA_CSV)).toBe(1)
    const index = openPlaceIndex(file)!
    expect([index.count('us'), index.count('ca')]).toEqual([3, 1])
    index.close()
  })

  it('REQ-US-3 a Canadian search result carries country ca', () => {
    expect(search('Pine Lake')[0]).toMatchObject({ province: 'Ontario', country: 'ca' })
  })
})

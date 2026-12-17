import fs from 'node:fs/promises'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import { startMapServer } from '../src/main/map/mapServer'
import { createSettingsStore, homeInput } from '../src/main/settings'
import { installClimate } from '../src/setup/datasets/climate'
import { climatePaths, createClimate, describeConditions, ecozonesFromGeoJson, openClimate, seasonFor } from '../src/shared/climate/conditions'
import { distanceKm, inPolygon, simplifyRing } from '../src/shared/climate/geometry'
import { stationsFromNormals } from '../src/shared/climate/normals'
import { daylight } from '../src/shared/climate/sun'
import { buildPlaceIndex, openPlaceIndex } from '../src/shared/places'
import { createHarness, type Harness } from './helpers'

// The shape of the two files in the Canadian Climate Normals download, with made-up stations.
const months = (values: (number | string)[]) => values.map((value) => `"${value}"`).join(',')
const row = (station: string, province: string, period: string, group: string, element: string, values: (number | string)[], year: string | number = '') =>
  `"${station}","${province}","${period}","${group}","${element}",${months(values)},"${year}","A"`
const DATA_CSV = [
  '"LOCATION_NAME","PROVINCE_OR_TERRITORY","PERIOD_OF_RECORD","ELEMENT_GROUP","NORMALS_ELEMENT","Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec","Year","Code"',
  row('NORTHWOOD', 'ON', 'Normal', 'Temperature', 'Daily Average (°C)', [-18.5, -15, -8, 1, 9, 14, 17, 16, 10, 3, -5, -14], 0.8),
  row('NORTHWOOD', 'ON', 'Normal', 'Temperature', 'Daily Minimum (°C)', [-24.7, -22, -15, -5, 2, 7, 10, 9, 4, -2, -9, -19]),
  row('NORTHWOOD', 'ON', 'Long-Term', 'Temperature', 'Extreme Minimum (°C)', [-50.2, -48, -40, -30, -12, -4, 0, -2, -8, -18, -35, -45]),
  row('NORTHWOOD', 'ON', 'Normal', 'Precipitation', 'Snowfall (cm)', [43.4, 30, 28, 12, 2, 0, 0, 0, 1, 9, 35, 44]),
  row('NORTHWOOD', 'ON', 'Normal', 'Precipitation', 'Average Snow Depth (cm)', [42, 55, 50, 15, 0, 0, 0, 0, 0, 1, 10, 28]),
  row('NORTHWOOD', 'ON', 'Normal', 'Wind', 'Most Frequent Wind Direction', ['W', 'W', 'W', 'W', 'W', 'W', 'W', 'W', 'W', 'W', 'W', 'W']),
  row('NORTHWOOD', 'ON', 'Normal', 'Frost-Free', 'Average Date of Last Spring Frost', Array(12).fill(' '), 'May 31'),
  row('NORTHWOOD', 'ON', 'Normal', 'Frost-Free', 'Average Date of First Fall Frost', Array(12).fill(' '), 'Sep 16'),
  row('NORTHWOOD', 'ON', 'Normal', 'Frost-Free', 'Average Length of Frost-Free Period', Array(12).fill(' '), '106 Days'),
  row('COASTVILLE', 'BC', 'Normal', 'Temperature', 'Daily Average (°C)', [4, 5, 7, 10, 13, 16, 19, 19, 15, 10, 6, 4]),
  row('NO COORDS', 'ON', 'Normal', 'Temperature', 'Daily Average (°C)', [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
  row('NO TEMPERATURE', 'ON', 'Normal', 'Precipitation', 'Snowfall (cm)', [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
].join('\n')
const INVENTORY_CSV = [
  '"COMPOSITE_STATION_NAME","NORMALS_CODE","STATION_NAME","CLIMATE_ID","WMO_IDENTIFIER","TC_IDENTIFIER","PROVINCE_OR_TERRITORY","LATITUDE","LONGITUDE","ELEVATION(m)"',
  '"NORTHWOOD","A","NORTHWOOD A","1","","","ONTARIO","49.70","-86.95","348.4"',
  '"NORTHWOOD","A","NORTHWOOD AUT","2","","","ONTARIO","49.71","-86.96","349.0"',
  '"COASTVILLE","A","COASTVILLE","3","","","BRITISH COLUMBIA","49.30","-123.12","2.5"',
  '"NO TEMPERATURE","A","NO TEMPERATURE","4","","","ONTARIO","45.00","-80.00","100"',
].join('\n')
const square = (west: number, south: number, east: number, north: number) => [[[west, south], [east, south], [east, north], [west, north], [west, south]]]
const ECOZONES = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { ECOZONE_NAME_EN: 'Boreal Shield' }, geometry: { type: 'Polygon', coordinates: square(-95, 46, -75, 55) } },
    { type: 'Feature', properties: { ECOZONE_NAME_EN: 'Pacific Maritime' }, geometry: { type: 'MultiPolygon', coordinates: [square(-130, 48, -122, 52), square(-134, 52, -131, 54)] } },
  ],
}
const stations = () => stationsFromNormals(DATA_CSV, INVENTORY_CSV)
const climate = () => createClimate(stations(), ecozonesFromGeoJson(ECOZONES))
const noon = (date: string) => new Date(`${date}T12:00:00Z`)

describe('climate normals', () => {
  it('REQ-MAP-5 reads one record per station, with its position, monthly normals and frost dates', () => {
    const all = stations()
    expect(all.map((station) => station.name)).toEqual(['NORTHWOOD', 'COASTVILLE'])
    const northwood = all[0]!
    expect(northwood).toMatchObject({ province: 'ON', lat: 49.7, lon: -86.95, elevation: 348.4 })
    expect(northwood.monthly.meanTemp![0]).toBe(-18.5)
    expect(northwood.monthly.extremeMin![0]).toBe(-50.2)
    expect(northwood.monthly.snowDepth![1]).toBe(55)
    expect(northwood.yearly).toEqual({ lastSpringFrost: 'May 31', firstFallFrost: 'Sep 16', frostFreeDays: '106 Days' })
    // Elements the app has no use for are left out.
    expect(Object.keys(northwood.monthly).sort()).toEqual(['extremeMin', 'meanTemp', 'minTemp', 'snowDepth', 'snowfall'])
  })

  it('REQ-MAP-5 rejects a file that is not the normals download', () => {
    expect(() => stationsFromNormals('a,b\n1,2', INVENTORY_CSV)).toThrow(/no "LOCATION_NAME" column/)
  })
})

describe('geometry and daylight', () => {
  it('REQ-MAP-5 measures distance, tests a point against a polygon with a hole, and simplifies an outline', () => {
    expect(Math.round(distanceKm(49.8, -86.5, 49.7, -86.95))).toBe(34)
    const withHole = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] as const
    expect([inPolygon(2, 2, withHole), inPolygon(5, 5, withHole), inPolygon(11, 5, withHole)]).toEqual([true, false, false])
    const wiggly = Array.from({ length: 101 }, (_, i): [number, number] => [i / 10, i % 2 === 0 ? 0 : 0.001])
    const ring: [number, number][] = [...wiggly, [10, 10], [0, 10], [0, 0]]
    const simple = simplifyRing(ring, 0.01)
    expect(simple.length).toBeLessThan(8)
    expect([simple[0], simple.at(-1)]).toEqual([[0, 0], [0, 0]])
  })

  it('REQ-AI-6 computes hours of daylight, including polar night and midnight sun', () => {
    expect(daylight(49.8, -86.5, noon('2027-01-15')).hours).toBeCloseTo(8.5, 0)
    expect(daylight(49.8, -86.5, noon('2027-06-21')).hours).toBeCloseTo(16.3, 0)
    expect(daylight(0, 0, noon('2027-03-20')).hours).toBeCloseTo(12.1, 0)
    expect(daylight(82.5, -62.3, noon('2027-06-21'))).toEqual({ hours: 24, sunrise: null, sunset: null })
    expect(daylight(82.5, -62.3, noon('2026-12-21'))).toEqual({ hours: 0, sunrise: null, sunset: null })
    const day = daylight(45.42, -75.7, noon('2027-06-21'))
    // Ottawa at midsummer: sunrise about 05:15 and sunset about 20:55 local daylight time, which is 09:15 and 00:55 UTC.
    expect(day.sunrise!.toISOString().slice(11, 16)).toMatch(/^09:1\d$/)
    expect(day.sunset!.toISOString().slice(11, 16)).toMatch(/^00:5\d$/)
  })
})

describe('local conditions', () => {
  it('REQ-AI-6 gives the month\'s normals at the nearest station, the ecozone, daylight, date and season', () => {
    const conditions = climate().conditions(49.8, -86.5, noon('2027-01-15'), 'Northwood, Ontario')
    expect(conditions).toMatchObject({
      date: '2027-01-15',
      month: 'Jan',
      season: 'winter',
      ecozone: 'Boreal Shield',
      nearestPlace: 'Northwood, Ontario',
      hardinessZone: null,
      station: { name: 'NORTHWOOD', province: 'ON', distanceKm: 34, elevation: 348.4, normals: { meanTemp: -18.5, minTemp: -24.7, extremeMin: -50.2, snowfall: 43.4, snowDepth: 42 } },
    })
    expect(conditions.daylightHours).toBeCloseTo(8.5, 0)
    // Local standard time is taken from the longitude: UTC-6 here.
    expect(conditions.sunrise).toMatch(/^07:[34]\d$/)
    const text = describeConditions(conditions)
    expect(text).toContain('Location: 49.8000, -86.5000 (near Northwood, Ontario).')
    expect(text).toContain('Normals for Jan (1991–2020): mean -18.5 °C, daily low -24.7 °C, record low -50.2 °C, snowfall 43.4 cm, snow on the ground 42 cm.')
    expect(text).toContain('last spring frost about May 31, first fall frost about Sep 16, frost-free period 106 days')
    expect(text).toContain('Plant hardiness zone: not available in this build.')
  })

  it('REQ-AI-6 uses the normals of the month asked about, and the station nearest to the point', () => {
    const july = climate().conditions(49.8, -86.5, noon('2027-07-10'))
    expect(july.station!.normals).toEqual({ meanTemp: 17, minTemp: 10, extremeMin: 0, snowfall: 0, snowDepth: 0 })
    expect(july.season).toBe('summer')
    const coast = climate().conditions(49.26, -123.11, noon('2027-01-15'))
    expect(coast).toMatchObject({ ecozone: 'Pacific Maritime', station: { name: 'COASTVILLE', normals: { meanTemp: 4 } } })
    // The second, separate part of a zone counts too, and the open sea belongs to none.
    expect(climate().ecozoneAt(53, -132)).toBe('Pacific Maritime')
    expect(climate().ecozoneAt(40, -40)).toBeNull()
  })

  it('REQ-AI-6 says when the nearest station is too far away to trust, and names winter conditions outside winter', () => {
    const far = describeConditions(climate().conditions(60, -100, noon('2027-04-15')))
    expect(far).toMatch(/\d{3,} km away/)
    expect(far).toContain('The station is far away, so treat these figures as rough.')
    expect(seasonFor(3, -9)).toBe('spring by the calendar, but winter conditions (normal mean -9 °C)')
    expect(seasonFor(6, -1)).toBe('summer by the calendar, with freezing temperatures normal (mean -1 °C)')
    expect(seasonFor(0, -20)).toBe('winter')
    expect(seasonFor(9, undefined)).toBe('autumn')
  })

  it('REQ-AI-6 without climate data it still gives daylight and season, and says the rest is missing', () => {
    const text = describeConditions(createClimate([], []).conditions(49.8, -86.5, noon('2027-01-15')))
    expect(text).toContain('Daylight: 8.')
    expect(text).toContain('Climate normals are not installed.')
    expect(text).toContain('Ecozone: unknown')
  })
})

describe('climate setup', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
    h.server.files.set('normals.zip', Buffer.from(zipSync({ '1991-2020_Canadian_Climate_Normals_CANADA_Data.csv': strToU8(`﻿${DATA_CSV}`), '1991_2020_Canadian_Climate_Normals_CANADA_station_inventory.csv': strToU8(INVENTORY_CSV) })))
    h.server.files.set('ecozones.geojson', Buffer.from(JSON.stringify(ECOZONES)))
  })
  afterEach(() => h.cleanup())
  const urls = () => ({ normals: h.server.url('normals.zip'), ecozones: h.server.url('ecozones.geojson') })

  it('REQ-MAP-4 REQ-MAP-5 setup builds the climate stations and ecozones, and the app can open them', async () => {
    expect(await installClimate(h.ctx, urls())).toBeNull()
    expect(h.logs.join('\n')).toMatch(/built {4}climate normals \(2 stations\)[\s\S]*built {4}ecozones \(2 zones\)/)

    const opened = openClimate(h.dataDir)!
    expect(opened.stations).toHaveLength(2)
    expect(opened.conditions(49.8, -86.5, noon('2027-01-15'))).toMatchObject({ ecozone: 'Boreal Shield', station: { name: 'NORTHWOOD' } })
    // The overlay files for the map: stations as points, zones as named outlines.
    const points = JSON.parse(await fs.readFile(climatePaths(h.dataDir).stationsGeoJson, 'utf8'))
    expect(points.features[0]).toEqual({ type: 'Feature', properties: { name: 'NORTHWOOD', province: 'ON' }, geometry: { type: 'Point', coordinates: [-86.95, 49.7] } })
    const zones = JSON.parse(await fs.readFile(climatePaths(h.dataDir).ecozones, 'utf8'))
    expect(zones.features.map((feature: { properties: { name: string } }) => feature.properties.name)).toEqual(['Boreal Shield', 'Pacific Maritime'])
  })

  it('REQ-MAP-5 setup does not download climate data that is already built, and one failed part does not stop the other', async () => {
    await installClimate(h.ctx, urls())
    h.server.requests.length = 0
    await installClimate(h.ctx, urls())
    expect(h.server.requests).toEqual([])

    const fresh = await createHarness()
    fresh.server.files.set('ecozones.geojson', Buffer.from(JSON.stringify(ECOZONES)))
    const problem = await installClimate(fresh.ctx, { normals: fresh.server.url('missing.zip'), ecozones: fresh.server.url('ecozones.geojson') })
    expect(problem).toMatch(/^climate normals: the download answered 404\./)
    expect(await fs.stat(climatePaths(fresh.dataDir).ecozones).then(() => true)).toBe(true)
    expect(openClimate(fresh.dataDir)).toBeNull()
    await fresh.cleanup()
  })

  it('REQ-MAP-4 the map server serves the overlay layers from the climate folder only', async () => {
    await installClimate(h.ctx, urls())
    const server = await startMapServer(h.dataDir, path.resolve('resources/map'))
    try {
      const response = await fetch(`${server.baseUrl}/climate/ecozones.geojson`)
      expect([response.status, response.headers.get('content-type')]).toEqual([200, 'application/geo+json'])
      expect(((await response.json()) as { features: unknown[] }).features).toHaveLength(2)
      expect((await fetch(`${server.baseUrl}/climate/stations.geojson`)).status).toBe(200)
      expect((await fetch(`${server.baseUrl}/climate/..%2Fstate.json`)).status).toBe(404)
    } finally {
      await server.close()
    }
  })
})

describe('home location', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())

  it('REQ-MAP-5 stores the home with its nearest climate station and ecozone, and can clear it', async () => {
    const settings = createSettingsStore(path.join(h.dataDir, 'settings.json'))
    expect(await settings.read()).toMatchObject({ home: null })
    const place = homeInput.parse({ name: ' Camp ', lat: 49.8, lon: -86.5 })
    const data = climate()
    const home = { ...place, station: data.nearestStation(place.lat, place.lon)!.station.name, ecozone: data.ecozoneAt(place.lat, place.lon) }
    await settings.setHome(home)
    expect(JSON.parse(await fs.readFile(path.join(h.dataDir, 'settings.json'), 'utf8'))).toMatchObject({ home: { name: 'Camp', lat: 49.8, lon: -86.5, station: 'NORTHWOOD', ecozone: 'Boreal Shield' } })
    expect((await createSettingsStore(path.join(h.dataDir, 'settings.json')).read()).home?.station).toBe('NORTHWOOD')
    expect(await settings.setHome(null)).toMatchObject({ home: null })
    expect(() => homeInput.parse({ name: 'x', lat: 95, lon: 0 })).toThrow()
  })

  it('REQ-MAP-5 finds the nearest populated place to a point', () => {
    const file = path.join(h.dataDir, 'places.db')
    buildPlaceIndex(file, `Geographical Name,Generic Term,Generic Category,Latitude,Longitude,Province - Territory,Relevance at Scale\nNorthwood,Town,Populated Place,49.70,-86.95,Ontario,250000\nFar Town,Town,Populated Place,45.00,-75.00,Ontario,250000\nClose Lake,Lake,Water Feature,49.80,-86.50,Ontario,50000\n`)
    const index = openPlaceIndex(file)!
    expect(index.nearestPopulated(49.8, -86.5)).toBe('Northwood, Ontario')
    expect(index.nearestPopulated(60, -110)).toBeNull()
    index.close()
  })
})

describe('assistant and location', () => {
  const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })
  const conditions = (lat: number, lon: number, date: Date) => describeConditions(climate().conditions(lat, lon, date))
  async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], home: { name: string; lat: number; lon: number } | null, withClimate = true) {
    const requests: ChatRequest[] = []
    const chat: Chat = async (request) => {
      if (request.format) throw new Error('not scripted')
      requests.push(structuredClone({ ...request }))
      const step = steps[requests.length - 1]!
      return { content: step.content ?? '', toolCalls: step.toolCalls ?? [] }
    }
    const conversation = createConversation({ chat, library: null, conditions: withClimate ? conditions : null, home: () => home, model: 'm', now: () => noon('2027-01-15') })
    const activity: string[] = []
    const answer = await conversation.send('When can I plant potatoes?', (event) => event.type === 'activity' && activity.push(event.text), new AbortController().signal)
    const toolResults = requests.at(-1)!.messages.filter((message) => message.role === 'tool').map((message) => message.content)
    return { answer, requests, toolResults, activity }
  }

  it('REQ-AI-6 with a home set, the instructions carry its ecozone, station normals, daylight, date and season', async () => {
    const { requests } = await ask([{ content: 'After the last frost.' }], { name: 'Camp', lat: 49.8, lon: -86.5 })
    const system = requests[0]!.messages[0]!.content
    expect(system).toContain("The person's home location and its conditions right now. Adapt your advice to them")
    expect(system).toContain('Camp\nLocation: 49.8000, -86.5000.')
    expect(system).toContain('Date: 2027-01-15. Season: winter.')
    expect(system).toContain('Ecozone: Boreal Shield.')
    expect(system).toContain('Nearest climate station: NORTHWOOD, ON, 34 km away')
    expect(system).toContain('last spring frost about May 31')
    expect(system).toMatch(/Daylight: 8\.\d hours/)
  })

  it('REQ-AI-6 with no home set, the model is told to ask or to look the conditions up', async () => {
    const { requests } = await ask([{ content: 'Where are you?' }], null)
    expect(requests[0]!.messages[0]!.content).toContain('No home location is set.')
    expect(requests[0]!.tools?.map((tool) => tool.function.name)).toContain('get_local_conditions')
  })

  it('REQ-AI-6 coordinates given in the conversation are looked up for the date asked about', async () => {
    const { toolResults, activity, answer } = await ask([{ toolCalls: [call('get_local_conditions', { lat: 49.26, lon: -123.11, date: '2027-07-10' })] }, { content: 'Any time now.' }], null)
    expect(toolResults[0]).toContain('Location: 49.2600, -123.1100.')
    expect(toolResults[0]).toContain('Date: 2027-07-10. Season: summer.')
    expect(toolResults[0]).toContain('Nearest climate station: COASTVILLE, BC')
    expect(toolResults[0]).toContain('Normals for Jul (1991–2020): mean 19 °C.')
    expect(activity).toEqual(['Checked conditions at 49.26, -123.11 for 2027-07-10'])
    expect(answer.grounded).toBe(true)
  })

  it('REQ-AI-6 with no arguments the tool uses the home location, and explains itself when there is none', async () => {
    const home = await ask([{ toolCalls: [call('get_local_conditions', {})] }, { content: 'x' }], { name: 'Camp', lat: 49.8, lon: -86.5 })
    expect(home.toolResults[0]).toContain('Nearest climate station: NORTHWOOD')
    expect(home.activity[0]).toMatch(/^Checked conditions at Camp for \d{4}-\d{2}-\d{2}$/)
    const none = await ask([{ toolCalls: [call('get_local_conditions', {}), call('get_local_conditions', { lat: 49, lon: -86, date: 'next week' })] }, { content: 'x' }], null)
    expect(none.toolResults[0]).toMatch(/No coordinates were given and no home location is set/)
    expect(none.toolResults[1]).toMatch(/The call failed:.*YYYY-MM-DD/s)
  })

  it('REQ-AI-6 without climate data the tool says so instead of guessing', async () => {
    const { requests } = await ask([{ content: 'x' }], { name: 'Camp', lat: 49.8, lon: -86.5 }, false)
    expect(requests[0]!.tools).toBeUndefined()
    expect(requests[0]!.messages[0]!.content).toContain('Camp (49.8000, -86.5000)')
  })
})

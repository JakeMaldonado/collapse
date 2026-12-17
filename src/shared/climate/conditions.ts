import fs from 'node:fs'
import path from 'node:path'
import { dataPaths } from '../paths'
import { boxOf, distanceKm, inPolygon, type Box, type Polygon } from './geometry'
import { MONTHS, type MonthlyKey, type Station, type YearlyKey } from './normals'
import { daylight } from './sun'
import { distance, elevation, rainfall, snow, speed, temperature, type Units } from '../units'

export const climatePaths = (dataDir: string) => {
  const dir = path.join(dataPaths(dataDir).root, 'climate')
  return {
    dir,
    stations: path.join(dir, 'stations.json'),
    stationsUs: path.join(dir, 'stations-us.json'),
    stationsGeoJson: path.join(dir, 'stations.geojson'),
    ecozones: path.join(dir, 'ecozones.geojson'),
  }
}

export interface Ecozone {
  readonly name: string
  readonly box: Box
  readonly polygons: readonly Polygon[]
}

export interface LocalConditions {
  readonly lat: number
  readonly lon: number
  /** The date the conditions are for, as YYYY-MM-DD. */
  readonly date: string
  readonly month: string
  readonly season: string
  readonly ecozone: string | null
  readonly daylightHours: number
  /** Sunrise and sunset as approximate local standard time ("HH:MM"), or null under polar night or midnight sun. */
  readonly sunrise: string | null
  readonly sunset: string | null
  /** The nearest climate station, or null when the climate data is not installed. */
  readonly station: {
    readonly name: string
    readonly province: string
    readonly country: 'ca' | 'us'
    readonly distanceKm: number
    readonly elevation: number | null
    /** Normals for the month, 1991 to 2020. */
    readonly normals: Partial<Record<MonthlyKey, number>>
    readonly yearly: Partial<Record<YearlyKey, string>>
  } | null
  /** Nearest named populated place, when the place index is installed. */
  readonly nearestPlace: string | null
  /** Plant hardiness zones are not installed in this build. */
  readonly hardinessZone: null
}

export interface Climate {
  readonly stations: readonly Station[]
  readonly ecozones: readonly Ecozone[]
  nearestStation(lat: number, lon: number): { station: Station; distanceKm: number } | null
  ecozoneAt(lat: number, lon: number): string | null
  conditions(lat: number, lon: number, date: Date, nearestPlace?: string | null): LocalConditions
}

interface EcozoneFeature {
  properties?: { ECOZONE_NAME_EN?: string; name?: string }
  geometry?: { type: string; coordinates: unknown }
}

export function ecozonesFromGeoJson(geojson: { features?: EcozoneFeature[] }): Ecozone[] {
  return (geojson.features ?? []).flatMap((feature): Ecozone[] => {
    const name = feature.properties?.ECOZONE_NAME_EN ?? feature.properties?.name
    const geometry = feature.geometry
    if (!name || !geometry) return []
    const polygons = (geometry.type === 'MultiPolygon' ? geometry.coordinates : geometry.type === 'Polygon' ? [geometry.coordinates] : []) as Polygon[]
    return polygons.length > 0 ? [{ name, polygons, box: boxOf(polygons) }] : []
  })
}

/**
 * Clock time at the place, taking its time zone from its longitude (15 degrees per hour). That is
 * standard time to within the hour or so that zone borders and daylight saving shift it.
 */
const localClock = (date: Date | null, lon: number): string | null => (date ? new Date(date.getTime() + Math.round(lon / 15) * 3_600_000).toISOString().slice(11, 16) : null)

/** The season as people there would experience it: from the calendar, corrected by the month's normal temperature. */
export function seasonFor(monthIndex: number, meanTemp: number | undefined, units: Units = 'metric'): string {
  const calendar = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][monthIndex]!
  if (meanTemp === undefined) return calendar
  if (meanTemp <= -5 && calendar !== 'winter') return `${calendar} by the calendar, but winter conditions (normal mean ${temperature(meanTemp, units)})`
  if (meanTemp < 0 && calendar === 'summer') return `summer by the calendar, with freezing temperatures normal (mean ${temperature(meanTemp, units)})`
  return calendar
}

export function createClimate(stations: readonly Station[], ecozones: readonly Ecozone[]): Climate {
  const nearestStation: Climate['nearestStation'] = (lat, lon) => {
    let best: { station: Station; distanceKm: number } | null = null
    for (const station of stations) {
      const distance = distanceKm(lat, lon, station.lat, station.lon)
      if (!best || distance < best.distanceKm) best = { station, distanceKm: distance }
    }
    return best
  }
  const ecozoneAt: Climate['ecozoneAt'] = (lat, lon) => {
    for (const zone of ecozones) {
      if (lon < zone.box.west || lon > zone.box.east || lat < zone.box.south || lat > zone.box.north) continue
      if (zone.polygons.some((polygon) => inPolygon(lon, lat, polygon))) return zone.name
    }
    return null
  }
  return {
    stations,
    ecozones,
    nearestStation,
    ecozoneAt,
    conditions(lat, lon, date, nearestPlace = null) {
      const monthIndex = date.getUTCMonth()
      const nearest = nearestStation(lat, lon)
      const normals: Partial<Record<MonthlyKey, number>> = {}
      if (nearest) {
        for (const [key, values] of Object.entries(nearest.station.monthly) as [MonthlyKey, (number | null)[]][]) {
          const value = values[monthIndex]
          if (value !== null && value !== undefined) normals[key] = value
        }
      }
      const sun = daylight(lat, lon, date)
      return {
        lat,
        lon,
        date: date.toISOString().slice(0, 10),
        month: MONTHS[monthIndex]!,
        season: seasonFor(monthIndex, normals.meanTemp),
        ecozone: ecozoneAt(lat, lon),
        daylightHours: sun.hours,
        sunrise: localClock(sun.sunrise, lon),
        sunset: localClock(sun.sunset, lon),
        station: nearest
          ? { name: nearest.station.name, province: nearest.station.province, country: nearest.station.country ?? 'ca', distanceKm: Math.round(nearest.distanceKm), elevation: nearest.station.elevation, normals, yearly: nearest.station.yearly }
          : null,
        nearestPlace,
        hardinessZone: null,
      }
    },
  }
}

/** A JSON file the setup built, or null when it is missing or unreadable. */
function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

/** Loads the climate data that setup built (Canadian and US stations, and the ecozones), or returns null when no stations are installed. */
export function openClimate(dataDir: string): Climate | null {
  const paths = climatePaths(dataDir)
  const stationLists = [readJson<Station[]>(paths.stations), readJson<Station[]>(paths.stationsUs)].filter((list): list is Station[] => list !== null)
  if (stationLists.length === 0) return null
  const ecozones = readJson<Parameters<typeof ecozonesFromGeoJson>[0]>(paths.ecozones)
  return createClimate(stationLists.flat(), ecozones ? ecozonesFromGeoJson(ecozones) : [])
}

/** The ecozone line: Canadian ecozones do not cover the United States, so a US point says so. */
function ecozoneLine(conditions: LocalConditions): string {
  if (conditions.ecozone) return `Ecozone: ${conditions.ecozone}.`
  if (conditions.station?.country === 'us') return 'Ecozone: unknown; ecozones cover Canada only, and this point is in the United States.'
  return 'Ecozone: unknown (outside the mapped ecozones, or the data is not installed).'
}

/** Every monthly normal the station has, in the units asked for. */
function monthlyFigures(normals: Partial<Record<MonthlyKey, number>>, units: Units): string[] {
  const figure = (label: string, key: MonthlyKey, format: (value: number) => string = String): string | null => {
    const value = normals[key]
    return value === undefined ? null : `${label} ${format(value)}`
  }
  const temp = (value: number): string => temperature(value, units)
  return [
    figure('mean', 'meanTemp', temp), figure('daily high', 'maxTemp', temp), figure('daily low', 'minTemp', temp), figure('record low', 'extremeMin', temp),
    figure('snowfall', 'snowfall', (value) => snow(value, units)), figure('rain', 'rain', (value) => rainfall(value, units)), figure('snow on the ground', 'snowDepth', (value) => snow(value, units)),
    figure('days with frost', 'daysBelowFreezing'), figure(`days below ${temperature(-20, units)}`, 'daysBelowMinus20'), figure('mean wind', 'windSpeed', (value) => speed(value, units)),
  ].filter((text): text is string => text !== null)
}

/** A few lines of plain text that put the conditions in front of the model. */
export function describeConditions(conditions: LocalConditions, units: Units = 'metric'): string {
  const station = conditions.station
  const normals = station?.normals ?? {}
  const monthly = monthlyFigures(normals, units)
  const yearly = station?.yearly ?? {}
  const frost = [
    yearly.lastSpringFrost ? `last spring frost about ${yearly.lastSpringFrost}` : null,
    yearly.firstFallFrost ? `first fall frost about ${yearly.firstFallFrost}` : null,
    yearly.frostFreeDays ? `frost-free period ${yearly.frostFreeDays.toLowerCase()}` : null,
    yearly.firstSnowfall ? `first snowfall about ${yearly.firstSnowfall}` : null,
  ].filter(Boolean)
  const measure = (km: number): string => (units === 'metric' ? `${km} km` : distance(km, units))
  const season = units === 'metric' ? conditions.season : seasonFor((MONTHS as readonly string[]).indexOf(conditions.month), normals.meanTemp, units)
  const stationLine = station
    ? `Nearest climate station: ${station.name}, ${station.province}, ${measure(station.distanceKm)} away${station.elevation !== null ? `, elevation ${elevation(station.elevation, units)}` : ''}. Normals for ${conditions.month} (1991–2020): ${monthly.join(', ') || 'none recorded'}.${frost.length > 0 ? ` Through the year: ${frost.join(', ')}.` : ''}${station.distanceKm > 150 ? ' The station is far away, so treat these figures as rough.' : ''}`
    : 'Climate normals are not installed.'
  return [
    `Location: ${conditions.lat.toFixed(4)}, ${conditions.lon.toFixed(4)}${conditions.nearestPlace ? ` (near ${conditions.nearestPlace})` : ''}.`,
    `Date: ${conditions.date}. Season: ${season}.`,
    ecozoneLine(conditions),
    `Daylight: ${conditions.daylightHours} hours${conditions.sunrise ? ` (sunrise about ${conditions.sunrise}, sunset about ${conditions.sunset}, local standard time)` : conditions.daylightHours === 0 ? ' (polar night)' : ' (midnight sun)'}.`,
    stationLine,
    'Plant hardiness zone: not available in this build.',
  ].join('\n')
}

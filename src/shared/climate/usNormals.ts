import { rowsOf, type MonthlyKey, type Station } from './normals'

/*
 * NOAA NCEI U.S. Climate Normals 1991–2020 (monthly, by station). A US federal work in the public
 * domain. Values are imperial; they are converted here so the app stays metric.
 */
const TRACE = -7777
const NO_VALUE = new Set([-9999, -8888, -6666])
const MONTHS = 12
/** "SPOKANE INTL AP, WA US": the name, then the state or territory code. Canadian stations end in CA. */
const US_NAME = /^(.*), ([A-Z]{2}) US$/

const round1 = (value: number): number => Math.round(value * 10) / 10
const fahrenheitToCelsius = (value: number): number => round1(((value - 32) * 5) / 9)
const inchesToMillimetres = (value: number): number => round1(value * 25.4)
const inchesToCentimetres = (value: number): number => round1(value * 2.54)
const unchanged = (value: number): number => value

const US_ELEMENTS: readonly (readonly [MonthlyKey, string, (value: number) => number])[] = [
  ['meanTemp', 'MLY-TAVG-NORMAL', fahrenheitToCelsius],
  ['maxTemp', 'MLY-TMAX-NORMAL', fahrenheitToCelsius],
  ['minTemp', 'MLY-TMIN-NORMAL', fahrenheitToCelsius],
  ['precipitation', 'MLY-PRCP-NORMAL', inchesToMillimetres],
  ['snowfall', 'MLY-SNOW-NORMAL', inchesToCentimetres],
  ['daysBelowFreezing', 'MLY-TMIN-AVGNDS-LSTH032', unchanged],
  ['daysMaxBelowFreezing', 'MLY-TMAX-AVGNDS-LSTH032', unchanged],
]

/** A figure as written in the file: a trace is zero, and the codes for no value are null. */
function readNormal(text: string | undefined): number | null {
  const trimmed = (text ?? '').trim()
  const value = Number(trimmed)
  if (trimmed === '' || !Number.isFinite(value) || NO_VALUE.has(value)) return null
  return value === TRACE ? 0 : value
}

/** Twelve months of one element, January first, converted to metric. */
function monthlyValues(rows: readonly string[][], dateAt: number, column: number, convert: (value: number) => number): (number | null)[] {
  return Array.from({ length: MONTHS }, (_, index) => {
    const row = rows.find((candidate) => Number(candidate[dateAt]) === index + 1)
    const value = readNormal(row?.[column])
    return value === null ? null : convert(value)
  })
}

/** One station's monthly file, or null for a station outside the US or with no mean temperature. */
export function stationFromUsNormals(csv: string): Station | null {
  const [header, ...rows] = rowsOf(csv)
  const first = rows[0]
  if (!header || !first) return null
  const at = (title: string): number => header.indexOf(title)
  const place = US_NAME.exec(first[at('NAME')] ?? '')
  const lat = readNormal(first[at('LATITUDE')])
  const lon = readNormal(first[at('LONGITUDE')])
  if (!place || lat === null || lon === null) return null
  const monthly: Station['monthly'] = Object.fromEntries(
    US_ELEMENTS.flatMap(([key, title, convert]) => (at(title) < 0 ? [] : [[key, monthlyValues(rows, at('DATE'), at(title), convert)]])),
  )
  if (!monthly.meanTemp?.some((value) => value !== null)) return null
  return { name: place[1]!, province: place[2]!, country: 'us', lat, lon, elevation: readNormal(first[at('ELEVATION')]), monthly, yearly: {} }
}

/** Every US station with a mean temperature in the given files. Each file is read as it comes, so the texts are not all held at once. */
export function stationsFromUsNormals(csvs: Iterable<string>): Station[] {
  return Array.from(csvs, stationFromUsNormals).filter((station): station is Station => station !== null)
}

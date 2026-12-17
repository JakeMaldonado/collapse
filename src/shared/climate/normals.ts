import { createCsvParser } from '../csv'

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** The normals worth carrying, by a short key. Each maps to the element's name in the ECCC file. */
export const MONTHLY_ELEMENTS = {
  meanTemp: 'Daily Average (°C)',
  maxTemp: 'Daily Maximum (°C)',
  minTemp: 'Daily Minimum (°C)',
  extremeMax: 'Extreme Maximum (°C)',
  extremeMin: 'Extreme Minimum (°C)',
  rain: 'Rainfall (mm)',
  snowfall: 'Snowfall (cm)',
  precipitation: 'Precipitation (mm)',
  snowDepth: 'Average Snow Depth (cm)',
  snowDepthMonthEnd: 'Snow Depth at Month-end (cm)',
  daysBelowFreezing: 'Days with Minimum Temperature <= 0 °C',
  daysBelowMinus20: 'Days with Minimum Temperature < -20 °C',
  daysMaxBelowFreezing: 'Days with Maximum Temperature <= 0 °C',
  daysAbove30: 'Days with Maximum Temperature > 30 °C',
  windSpeed: 'Wind Speed (km/h)',
  extremeWindChill: 'Extreme Wind Chill',
  daysWindChillBelowMinus30: 'Days with Wind Chill < -30',
} as const
export type MonthlyKey = keyof typeof MONTHLY_ELEMENTS

/** Values given once for the year, as text ("Jun 19", "64 Days"). */
export const YEARLY_ELEMENTS = {
  lastSpringFrost: 'Average Date of Last Spring Frost',
  firstFallFrost: 'Average Date of First Fall Frost',
  frostFreeDays: 'Average Length of Frost-Free Period',
  firstSnowfall: 'Average Date of First Fall Snowfall',
  lastSnowfall: 'Average Date of Last Spring Snowfall',
} as const
export type YearlyKey = keyof typeof YEARLY_ELEMENTS

export interface Station {
  readonly name: string
  readonly province: string
  readonly lat: number
  readonly lon: number
  readonly elevation: number | null
  /** Twelve values per element, January first; null where the station has no figure. */
  readonly monthly: Partial<Record<MonthlyKey, (number | null)[]>>
  readonly yearly: Partial<Record<YearlyKey, string>>
  /** Absent for Canadian stations. */
  readonly country?: 'us'
}

const monthlyByName = new Map<string, MonthlyKey>(Object.entries(MONTHLY_ELEMENTS).map(([key, name]) => [name, key as MonthlyKey]))
const yearlyByName = new Map<string, YearlyKey>(Object.entries(YEARLY_ELEMENTS).map(([key, name]) => [name, key as YearlyKey]))
const number = (text: string | undefined): number | null => {
  const trimmed = (text ?? '').trim()
  const value = Number(trimmed)
  return trimmed === '' || !Number.isFinite(value) ? null : value
}

export const rowsOf = (csv: string): string[][] => {
  const rows: string[][] = []
  const parser = createCsvParser((row) => rows.push(row))
  parser.feed(csv)
  parser.end()
  return rows
}

/**
 * Combines the two files of the Canadian Climate Normals download (the data and the station
 * inventory) into one record per station that has coordinates and at least a mean temperature.
 */
export function stationsFromNormals(dataCsv: string, inventoryCsv: string): Station[] {
  const [inventoryHeader, ...inventory] = rowsOf(inventoryCsv)
  const column = (header: string[] | undefined, title: string): number => {
    const index = header?.indexOf(title) ?? -1
    if (index < 0) throw new Error(`The climate normals file has no "${title}" column.`)
    return index
  }
  const nameAt = column(inventoryHeader, 'COMPOSITE_STATION_NAME')
  const latAt = column(inventoryHeader, 'LATITUDE')
  const lonAt = column(inventoryHeader, 'LONGITUDE')
  const elevationAt = column(inventoryHeader, 'ELEVATION(m)')
  const where = new Map<string, { lat: number; lon: number; elevation: number | null }>()
  for (const row of inventory) {
    const lat = number(row[latAt])
    const lon = number(row[lonAt])
    // A composite station lists each instrument site; the first is used for its position.
    if (lat !== null && lon !== null && !where.has(row[nameAt]!)) where.set(row[nameAt]!, { lat, lon, elevation: number(row[elevationAt]) })
  }

  const [header, ...rows] = rowsOf(dataCsv)
  const stationAt = column(header, 'LOCATION_NAME')
  const provinceAt = column(header, 'PROVINCE_OR_TERRITORY')
  const periodAt = column(header, 'PERIOD_OF_RECORD')
  const elementAt = column(header, 'NORMALS_ELEMENT')
  const monthAt = MONTHS.map((month) => column(header, month))
  const yearAt = column(header, 'Year')

  const stations = new Map<string, { province: string; monthly: Station['monthly']; yearly: Station['yearly'] }>()
  for (const row of rows) {
    const name = row[stationAt]!
    const element = row[elementAt]!
    const station = stations.get(name) ?? { province: row[provinceAt] ?? '', monthly: {}, yearly: {} }
    stations.set(name, station)
    const preferred = row[periodAt] === 'Normal'
    const monthly = monthlyByName.get(element)
    if (monthly && (preferred || !station.monthly[monthly])) station.monthly[monthly] = monthAt.map((at) => number(row[at]))
    const yearly = yearlyByName.get(element)
    const text = (row[yearAt] ?? '').trim()
    if (yearly && text !== '' && (preferred || !station.yearly[yearly])) station.yearly[yearly] = text
  }
  return [...stations.entries()].flatMap(([name, station]): Station[] => {
    const position = where.get(name)
    return position && station.monthly.meanTemp ? [{ name, ...station, ...position }] : []
  })
}

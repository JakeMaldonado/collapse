export interface Daylight {
  /** Hours of daylight, 0 in polar night and 24 under the midnight sun. */
  readonly hours: number
  /** Sunrise and sunset as UTC instants; null when the sun does not rise or does not set that day. */
  readonly sunrise: Date | null
  readonly sunset: Date | null
}

const RAD = Math.PI / 180
const DAY_MS = 86_400_000
/** The sun counts as risen when its centre is 0.833 degrees below the horizon (refraction plus its radius). */
const HORIZON = -0.833

const dayOfYear = (date: Date): number => Math.floor((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - Date.UTC(date.getUTCFullYear(), 0, 0)) / DAY_MS)

/**
 * Sunrise, sunset and day length for a place and date, from the standard NOAA approximation.
 * Good to a few minutes, which is enough for planning by daylight.
 */
export function daylight(lat: number, lon: number, date: Date): Daylight {
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear(date) - 1)
  const equationOfTime =
    229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma))
  const declination =
    0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma)
  const cosHourAngle = (Math.sin(HORIZON * RAD) - Math.sin(lat * RAD) * Math.sin(declination)) / (Math.cos(lat * RAD) * Math.cos(declination))
  if (cosHourAngle >= 1) return { hours: 0, sunrise: null, sunset: null }
  if (cosHourAngle <= -1) return { hours: 24, sunrise: null, sunset: null }
  const hourAngle = Math.acos(cosHourAngle) / RAD
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  const solarNoonMinutes = 720 - 4 * lon - equationOfTime
  return {
    hours: Math.round(((2 * hourAngle) / 15) * 10) / 10,
    sunrise: new Date(midnight + (solarNoonMinutes - 4 * hourAngle) * 60_000),
    sunset: new Date(midnight + (solarNoonMinutes + 4 * hourAngle) * 60_000),
  }
}

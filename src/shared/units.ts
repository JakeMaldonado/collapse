export type Units = 'metric' | 'imperial'
export const UNITS = ['metric', 'imperial'] as const

const KM_PER_MILE = 1.609344
const MM_PER_INCH = 25.4
const CM_PER_INCH = 2.54
const FEET_PER_METRE = 3.28084
const FEET_PER_MILE = 5280
const SHORT_DISTANCE_MILES = 0.1
const FEET_STEP = 10

/** Metric prints the figure as stored; imperial converts and rounds it. */
export const temperature = (celsius: number, units: Units): string => (units === 'metric' ? `${celsius} °C` : `${Math.round((celsius * 9) / 5 + 32)} °F`)

export const rainfall = (mm: number, units: Units): string => (units === 'metric' ? `${mm} mm` : `${(mm / MM_PER_INCH).toFixed(1)} in`)

export const snow = (cm: number, units: Units): string => (units === 'metric' ? `${cm} cm` : `${(cm / CM_PER_INCH).toFixed(1)} in`)

export const speed = (kmh: number, units: Units): string => (units === 'metric' ? `${kmh} km/h` : `${Math.round(kmh / KM_PER_MILE)} mph`)

export const elevation = (metres: number, units: Units): string => (units === 'metric' ? `${metres} m` : `${Math.round(metres * FEET_PER_METRE)} ft`)

/** Metric is km to one decimal; imperial is miles to one decimal, or feet to the nearest ten under a tenth of a mile. */
export const distance = (km: number, units: Units): string => {
  if (units === 'metric') return `${km.toFixed(1)} km`
  const miles = km / KM_PER_MILE
  if (miles >= SHORT_DISTANCE_MILES) return `${miles.toFixed(1)} mi`
  return `${Math.round((miles * FEET_PER_MILE) / FEET_STEP) * FEET_STEP} ft`
}

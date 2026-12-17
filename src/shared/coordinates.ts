export interface Coordinates {
  readonly lat: number
  readonly lon: number
  /** True when a longitude typed without a sign or W was taken to be west, as it always is in Canada and the United States. */
  readonly assumedWest: boolean
}

const NUMBER = String.raw`(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([NSEW])?`
const PAIR = new RegExp(String.raw`^\s*${NUMBER}\s*[,;\s]\s*${NUMBER}\s*$`, 'i')

/** Canada, with a little room around it. Unsigned longitudes are taken as west only inside this box. */
const CANADA_BOX: Box = { south: 41, north: 84, west: 52, east: 142 }
/** Canada and the United States, Alaska and Hawaii included. Used only once a US state is installed. */
const US_BOX: Box = { south: 18, north: 84, west: 52, east: 180 }

interface Box {
  readonly south: number
  readonly north: number
  readonly west: number
  readonly east: number
}

/** `us: true` widens the unsigned-west rule to the United States. Without it, behaviour is Canada's. */
export interface CoordinateOptions {
  readonly us?: boolean
}

const inBox = (lat: number, lon: number, box: Box): boolean => lat >= box.south && lat <= box.north && lon >= box.west && lon <= box.east

/**
 * Reads a latitude and longitude typed as two decimal numbers, such as "49.8, -86.5" or
 * "49.8 N 86.5 W". Returns null for anything else.
 */
export function parseCoordinates(text: string, options: CoordinateOptions = {}): Coordinates | null {
  const match = PAIR.exec(text)
  if (!match) return null
  const [, first, firstHemisphere, second, secondHemisphere] = match
  const signed = (value: string, hemisphere: string | undefined): number => {
    const number = Number(value)
    return hemisphere && /[SW]/i.test(hemisphere) ? -Math.abs(number) : number
  }
  let lat = signed(first!, firstHemisphere)
  let lon = signed(second!, secondHemisphere)
  // "86.5 W, 49.8 N": the letters say which is which.
  if (firstHemisphere && /[EW]/i.test(firstHemisphere) && (!secondHemisphere || /[NS]/i.test(secondHemisphere))) [lat, lon] = [lon, lat]
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const unsigned = !secondHemisphere && !firstHemisphere && lon > 0
  const assumedWest = unsigned && inBox(lat, lon, options.us ? US_BOX : CANADA_BOX)
  return { lat, lon: assumedWest ? -lon : lon, assumedWest }
}

export const formatCoordinates = (lat: number, lon: number): string => `${lat.toFixed(5)}, ${lon.toFixed(5)}`

const IN_TEXT = /(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;]?\s+(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?/gi

/**
 * A pair found in free text is kept when it is west and inside Canada, whether or not its sign is
 * written. Outside Canada (the US, with `us: true`) it must also carry a minus sign or a W, so that
 * ordinary numbers such as a temperature and a pulse are not read as a position.
 */
function acceptedInText(found: Coordinates, whole: string, options: CoordinateOptions): boolean {
  if (found.lon >= 0) return false
  const west = -found.lon
  if (inBox(found.lat, west, CANADA_BOX)) return true
  return options.us === true && inBox(found.lat, west, US_BOX) && /[-W]/i.test(whole)
}

/**
 * Finds a latitude and longitude written inside a sentence, such as "I'm at 49.8, -86.5 and it is
 * winter". To avoid reading ordinary numbers as a position, the pair must be precise (a decimal point
 * or a compass letter) and lie in the covered area.
 */
export function findCoordinates(text: string, options: CoordinateOptions = {}): Coordinates | null {
  for (const match of text.matchAll(IN_TEXT)) {
    const [whole, first, , second] = match
    const precise = /[.]/.test(first!) || /[.]/.test(second!) || /[NSEW]/i.test(whole.replace(/[\d.,;\s°-]/g, ''))
    const found = precise ? parseCoordinates(whole.trim(), options) : null
    if (found && acceptedInText(found, whole, options)) return found
  }
  return null
}

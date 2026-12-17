const BYTES_PER_GB = 1e9

export const gb = (bytes: number): string => {
  const value = bytes / BYTES_PER_GB
  return `${value.toFixed(value < 1 ? 2 : 1)} GB`
}

const MINUTE_MS = 60 * 1000
const AGO_UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 24 * 60 * MINUTE_MS],
  ['hour', 60 * MINUTE_MS],
  ['minute', MINUTE_MS],
]

/** "2 hours ago", or "just now" for less than a minute (and for times that are not in the past). */
export const timeAgo = (iso: string, now: number = Date.now()): string => {
  const elapsed = now - Date.parse(iso)
  if (!(elapsed >= MINUTE_MS)) return 'just now'
  const [unit, size] = AGO_UNITS.find(([, ms]) => elapsed >= ms) ?? AGO_UNITS[AGO_UNITS.length - 1]!
  const count = Math.floor(elapsed / size)
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`
}

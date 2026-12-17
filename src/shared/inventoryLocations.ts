/** Human-readable location labels travel with the existing inventory record. */
const UNAVAILABLE = 'Unavailable · '
const SUFFIX = / \[([a-zA-Z0-9_-]{1,80})\]$/
type Place = { readonly id: string; readonly name: string }

export const inaccessible = (location: string): boolean => location === UNAVAILABLE.trim() || location.startsWith(UNAVAILABLE)
export const accessibleLabel = (location: string): string => inaccessible(location) ? location.slice(UNAVAILABLE.length) : location
export const pinLabel = (pin: Place): string => `${pin.name} [${pin.id}]`
export const accessLabel = (location: string, reachable: boolean): string => reachable ? accessibleLabel(location) : UNAVAILABLE + accessibleLabel(location)
export const linkedPin = (location: string, pins: readonly Place[]): string | null => {
  const text = accessibleLabel(location).trim()
  if (!text) return null
  const id = text.match(SUFFIX)?.[1]
  const candidates = pins.filter(pin => id ? pin.id === id : pin.name.trim().toLowerCase() === text.toLowerCase())
  return candidates.length === 1 ? candidates[0]!.id : null
}

export function displayPlace(location: string, pins: readonly Place[]): string {
  const label = accessibleLabel(location)
  const id = linkedPin(location, pins)
  const pin = pins.find(candidate => candidate.id === id)
  if (pin) return pin.name
  if (SUFFIX.test(label)) return label.replace(SUFFIX, '') + ' · check missing map pin'
  if (pins.filter(place => place.name.trim().toLowerCase() === label.toLowerCase()).length > 1) return label + ' · choose a map pin'
  return label
}

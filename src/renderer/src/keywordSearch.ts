/** Direct matches remain available before the optional full-text index opens. */
export function containsAll(query: string, ...values: readonly string[]): boolean {
  const fold = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  const text = fold(values.join(' '))
  return fold(query).trim().split(/\s+/).every(word => text.includes(word))
}

/** One-shot handoff from a guide reference. It is a search, never a promise that a pack is installed. */
let requested = ''
export function requestReference(label: string): void {
  requested = label.slice(label.indexOf(':') + 1).trim() || label
}
export function takeReference(): string {
  const query = requested
  requested = ''
  return query
}

/** No control characters: a form feed, for one, would end a CSS string in the printed card. */
export const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/
/** No invisible format characters either: U+202E, for one, would make a name read backwards. */
export const NO_FORMAT = /^[^\p{Cf}]*$/u

export const DEVICE_NAME_MAX = 60

// The renderer can check a label without loading the schema compiler.
export function validDeviceName(value: string): boolean {
  const text = value.trim()
  return text.length > 0 && text.length <= DEVICE_NAME_MAX && NO_CONTROL.test(text) && NO_FORMAT.test(text)
}

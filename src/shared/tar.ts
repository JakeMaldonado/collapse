// shortcut: GNU long-name ('L') and pax ('x') headers are skipped, not applied, so a file whose name is over 100 characters comes out under its cut-off name. The NOAA archive uses short names. Upgrade when a source archive uses long names.
/** A tar archive is a run of 512-byte blocks: a header, then the file's data padded to whole blocks. */
const BLOCK_BYTES = 512
const NAME_AT = 0
const NAME_BYTES = 100
const SIZE_AT = 124
const SIZE_BYTES = 12
const TYPE_AT = 156
const PREFIX_AT = 345
const PREFIX_BYTES = 155
const REGULAR_FILE_TYPES = ['0', '\0']

export interface TarFile {
  readonly name: string
  readonly data: Uint8Array
}

const cString = (bytes: Uint8Array): string => {
  const end = bytes.indexOf(0)
  return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end))
}

/** The file size is written in octal text; an empty field is an empty file. */
function sizeOf(header: Uint8Array): number {
  const text = cString(header.subarray(SIZE_AT, SIZE_AT + SIZE_BYTES)).trim()
  if (text === '') return 0
  if (!/^[0-7]+$/.test(text)) throw new Error('the archive has a damaged file size')
  return parseInt(text, 8)
}

/** The name, with the ustar prefix in front of it when there is one. */
function nameOf(header: Uint8Array): string {
  const name = cString(header.subarray(NAME_AT, NAME_AT + NAME_BYTES))
  const prefix = cString(header.subarray(PREFIX_AT, PREFIX_AT + PREFIX_BYTES))
  return prefix ? `${prefix}/${name}` : name
}

/** Yields each regular file in the archive. Directories and other entries are skipped. */
export function* tarFiles(archive: Uint8Array): Generator<TarFile> {
  let at = 0
  while (at + BLOCK_BYTES <= archive.length) {
    const header = archive.subarray(at, at + BLOCK_BYTES)
    if (header.every((byte) => byte === 0)) return
    const size = sizeOf(header)
    const dataStart = at + BLOCK_BYTES
    if (dataStart + size > archive.length) throw new Error('the archive is cut short')
    if (REGULAR_FILE_TYPES.includes(String.fromCharCode(header[TYPE_AT]!))) yield { name: nameOf(header), data: archive.subarray(dataStart, dataStart + size) }
    at = dataStart + Math.ceil(size / BLOCK_BYTES) * BLOCK_BYTES
  }
}

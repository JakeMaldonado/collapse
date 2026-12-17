export interface CsvParser {
  feed(text: string): void
  end(): void
}

/**
 * A streaming CSV parser (RFC 4180: quoted fields, doubled quotes, line breaks inside quotes).
 * Text is fed in pieces of any size and each completed row is handed to `onRow`, so a very large
 * file never has to be held in memory as rows.
 */
export function createCsvParser(onRow: (row: string[]) => void): CsvParser {
  let row: string[] = []
  /** Parts of the field being read; joined once when the field ends. */
  let parts: string[] = []
  let quoted = false
  /** A quote was seen at the end of a chunk while inside quotes: it may close the field or be half of "". */
  let pendingQuote = false
  let sawCarriageReturn = false
  let started = false

  const endField = (): void => {
    row.push(parts.length === 1 ? parts[0]! : parts.join(''))
    parts = []
  }
  const endRow = (): void => {
    endField()
    if (row.length > 1 || row[0] !== '') onRow(row)
    row = []
  }

  const feed = (input: string): void => {
    let text = input
    if (!started) {
      started = true
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
    }
    let from = 0
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index)
      if (pendingQuote) {
        pendingQuote = false
        if (code === 34) {
          // "" inside quotes is one literal quote.
          parts.push('"')
          from = index + 1
          continue
        }
        quoted = false
      }
      if (quoted) {
        if (code !== 34) continue
        parts.push(text.slice(from, index))
        from = index + 1
        if (index + 1 === text.length) pendingQuote = true
        else if (text.charCodeAt(index + 1) === 34) {
          parts.push('"')
          index += 1
          from = index + 1
        } else quoted = false
        continue
      }
      if (sawCarriageReturn) {
        sawCarriageReturn = false
        if (code === 10) {
          from = index + 1
          continue
        }
      }
      if (code === 34 && parts.length === 0 && index === from) {
        // A quote only opens a quoted field at the very start of the field. Anywhere else (an inch
        // mark in a name, say) it is an ordinary character.
        from = index + 1
        quoted = true
      } else if (code === 44) {
        parts.push(text.slice(from, index))
        from = index + 1
        endField()
      } else if (code === 10 || code === 13) {
        parts.push(text.slice(from, index))
        from = index + 1
        sawCarriageReturn = code === 13
        endRow()
      }
    }
    if (from < text.length) parts.push(text.slice(from))
  }

  return {
    feed,
    end() {
      if (parts.length > 0 || row.length > 0) endRow()
    },
  }
}

/** Parses a whole CSV text into rows. For large files use createCsvParser instead. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  const parser = createCsvParser((row) => rows.push(row))
  parser.feed(text)
  parser.end()
  return rows
}

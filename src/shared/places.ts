import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { createCsvParser, parseCsv, type CsvParser } from './csv'
import type { Country } from './types'

export interface Place {
  readonly name: string
  /** What kind of feature it is, e.g. "Town", "Lake", "River". */
  readonly kind: string
  /** The province or state. */
  readonly province: string
  readonly country: Country
  readonly lat: number
  readonly lon: number
}

export interface PlaceIndex {
  search(query: string, limit?: number): Place[]
  /** The closest populated place within about 100 km, as "Name, Province". */
  nearestPopulated(lat: number, lon: number): string | null
  /** Every place, or only those of one country. */
  count(country?: Country): number
  close(): void
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS places (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, populated INTEGER NOT NULL,
    province TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, relevance INTEGER NOT NULL,
    country TEXT NOT NULL DEFAULT 'ca'
  );
  CREATE VIRTUAL TABLE IF NOT EXISTS places_fts USING fts5(name, tokenize = 'unicode61 remove_diacritics 2');
  CREATE INDEX IF NOT EXISTS places_nearby ON places (populated, lat);
`
const COLUMNS = { name: 'Geographical Name', kind: 'Generic Term', category: 'Generic Category', lat: 'Latitude', lon: 'Longitude', province: 'Province - Territory', relevance: 'Relevance at Scale' }
/** USGS Geographic Names Information System, Domestic Names: the pipe-separated text file. */
const GNIS_COLUMNS = { name: 'feature_name', kind: 'feature_class', province: 'state_name', lat: 'prim_lat_dec', lon: 'prim_long_dec' }
const DEFAULT_LIMIT = 8
const DECODE_CHUNK_BYTES = 4 * 1024 * 1024

type IndexedPlace = Omit<Place, 'country'> & { populated: boolean; relevance: number }

/** Turns CSV rows of the Canadian Geographical Names file into places, one at a time. */
function createPlaceReader(onPlace: (place: IndexedPlace) => void): (row: string[]) => void {
  let at: Record<keyof typeof COLUMNS, number> | null = null
  return (row) => {
    if (!at) {
      at = Object.fromEntries(Object.entries(COLUMNS).map(([key, title]) => [key, row.indexOf(title)])) as Record<keyof typeof COLUMNS, number>
      if (at.name < 0 || at.lat < 0 || at.lon < 0) throw new Error('The place-names file does not have the expected columns.')
      return
    }
    const lat = Number(row[at.lat])
    const lon = Number(row[at.lon])
    const name = (row[at.name] ?? '').trim()
    if (!name || (row[at.lat] ?? '') === '' || !Number.isFinite(lat) || !Number.isFinite(lon)) return
    onPlace({
      name,
      kind: (row[at.kind] ?? '').trim(),
      province: (row[at.province] ?? '').trim(),
      lat,
      lon,
      populated: (row[at.category] ?? '').trim() === 'Populated Place',
      relevance: Number(row[at.relevance]) || 0,
    })
  }
}

/** Reads the Canadian Geographical Names CSV into places. For the whole country use buildPlaceIndex, which streams. */
export function placesFromCsv(csv: string): IndexedPlace[] {
  const places: IndexedPlace[] = []
  const read = createPlaceReader((place) => places.push(place))
  parseCsv(csv).forEach(read)
  return places
}

/** The GNIS file has a header line and then one feature per line; rows with no usable position are dropped. */
function createUsPlaceReader(onPlace: (place: IndexedPlace) => void): (row: string[]) => void {
  let at: Record<keyof typeof GNIS_COLUMNS, number> | null = null
  return (row) => {
    if (!at) {
      at = Object.fromEntries(Object.entries(GNIS_COLUMNS).map(([key, title]) => [key, row.indexOf(title)])) as Record<keyof typeof GNIS_COLUMNS, number>
      if (at.name < 0 || at.lat < 0 || at.lon < 0) throw new Error('The GNIS place-names file does not have the expected columns.')
      return
    }
    const name = (row[at.name] ?? '').trim()
    const position = usablePosition(row[at.lat] ?? '', row[at.lon] ?? '')
    if (!name || !position) return
    onPlace({
      name,
      kind: (row[at.kind] ?? '').trim(),
      province: (row[at.province] ?? '').trim(),
      lat: position[0],
      lon: position[1],
      populated: (row[at.kind] ?? '').trim() === 'Populated Place',
      relevance: 0,
    })
  }
}

/** A latitude and longitude from their text, or null when either is missing, not a number, or 0,0. */
function usablePosition(latText: string, lonText: string): [number, number] | null {
  if (latText.trim() === '' || lonText.trim() === '') return null
  const lat = Number(latText)
  const lon = Number(lonText)
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null
  return [lat, lon]
}

/** Splits pipe-separated lines, holding back a partial line until the next piece of text arrives. */
function createPipeParser(onRow: (row: string[]) => void): CsvParser {
  let pending = ''
  const emit = (line: string): void => {
    if (line.trim() !== '') onRow(line.replace(/\r$/, '').split('|'))
  }
  return {
    feed(text) {
      const lines = (pending + text).split('\n')
      pending = lines.pop() ?? ''
      lines.forEach(emit)
    },
    end() {
      emit(pending)
      pending = ''
    },
  }
}

/** Feeds text, or the bytes of a file, to a parser in pieces, so a whole country never sits in memory as text. */
function feedInput(parser: CsvParser, input: string | Uint8Array): void {
  if (typeof input === 'string') {
    parser.feed(input)
    return
  }
  const decoder = new TextDecoder()
  for (let offset = 0; offset < input.length; offset += DECODE_CHUNK_BYTES) {
    parser.feed(decoder.decode(input.subarray(offset, offset + DECODE_CHUNK_BYTES), { stream: true }))
  }
  parser.feed(decoder.decode())
}

/** Writes each place of the input into the index under one country. Returns how many were written. */
function streamPlaces(
  db: DatabaseSync,
  input: string | Uint8Array,
  country: Country,
  parserFor: (onRow: (row: string[]) => void) => CsvParser,
  readerFor: (onPlace: (place: IndexedPlace) => void) => (row: string[]) => void,
): number {
  const insert = db.prepare('INSERT INTO places (name, kind, populated, province, lat, lon, relevance, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  const insertFts = db.prepare('INSERT INTO places_fts (rowid, name) VALUES (?, ?)')
  let count = 0
  const parser = parserFor(
    readerFor((place) => {
      const { lastInsertRowid } = insert.run(place.name, place.kind, place.populated ? 1 : 0, place.province, place.lat, place.lon, place.relevance, country)
      insertFts.run(lastInsertRowid, place.name)
      count += 1
    }),
  )
  feedInput(parser, input)
  parser.end()
  return count
}

/**
 * Writes the Canadian places into the index from the CSV, given as text or as the file's bytes,
 * replacing the Canadian places already there and keeping any US ones. The file is read in pieces
 * and each place goes straight into the index, so memory use stays flat for the whole country.
 * Returns how many places it added.
 */
export function buildPlaceIndex(file: string, csv: string | Uint8Array): number {
  return replaceCountry(file, 'ca', (db) => streamPlaces(db, csv, 'ca', createCsvParser, createPlaceReader))
}

/**
 * Adds the US place names (USGS GNIS, public domain) to the index, replacing any US places already
 * there and leaving the Canadian ones alone. Returns how many US places it added.
 */
export function buildUsPlaces(file: string, gnis: string | Uint8Array): number {
  return replaceCountry(file, 'us', (db) => streamPlaces(db, gnis, 'us', createPipeParser, createUsPlaceReader))
}

function replaceCountry(file: string, country: 'ca' | 'us', insert: (db: DatabaseSync) => number): number {
  const db = new DatabaseSync(file)
  try {
    db.exec(SCHEMA)
    ensureCountryColumn(db)
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM places_fts WHERE rowid IN (SELECT id FROM places WHERE country = ?)').run(country)
      db.prepare('DELETE FROM places WHERE country = ?').run(country)
      const count = insert(db)
      db.exec('COMMIT')
      return count
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.close()
  }
}

/** Indexes built before US places existed have no country column; it is added, and every place in them is Canadian. */
function ensureCountryColumn(db: DatabaseSync): void {
  if (!hasCountryColumn(db)) db.exec("ALTER TABLE places ADD COLUMN country TEXT NOT NULL DEFAULT 'ca'")
}

function hasCountryColumn(db: DatabaseSync): boolean {
  return (db.prepare('PRAGMA table_info(places)').all() as { name: string }[]).some((column) => column.name === 'country')
}

const countOf = (statement: StatementSync, ...params: string[]): number => Number((statement.get(...params) as { n: number }).n)

/** Opens the place index, or returns null when it has not been built. */
export function openPlaceIndex(file: string): PlaceIndex | null {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true })
    db.prepare('SELECT 1 FROM places LIMIT 1').get()
    return preparePlaceIndex(db)
  } catch (error) {
    db?.close()
    if ((error as NodeJS.ErrnoException).code !== 'ERR_SQLITE_ERROR') console.warn('Could not load local place names', error)
    return null
  }
}

function preparePlaceIndex(db: DatabaseSync): PlaceIndex {
  const hasCountry = hasCountryColumn(db)
  // Towns before lakes of the same name, then features shown on smaller-scale maps, then shorter names.
  const find = db.prepare(`
    SELECT p.name, p.kind, p.province, ${hasCountry ? 'p.country' : "'ca'"} AS country, p.lat, p.lon FROM places_fts f JOIN places p ON p.id = f.rowid
    WHERE places_fts MATCH ? ORDER BY (lower(p.name) = ?) DESC, p.populated DESC, p.relevance DESC, length(p.name) LIMIT ?`)
  const NEARBY_DEGREES = 1
  const nearby = db.prepare(`
    SELECT name, province FROM places WHERE populated = 1 AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?
    ORDER BY (lat - ?) * (lat - ?) + (lon - ?) * (lon - ?) * ? LIMIT 1`)
  const total = db.prepare('SELECT COUNT(*) AS n FROM places')
  const byCountry = hasCountry ? db.prepare('SELECT COUNT(*) AS n FROM places WHERE country = ?') : null
  return {
    nearestPopulated(lat, lon) {
      // A degree of longitude shrinks with latitude; the factor keeps "nearest" honest in the north.
      const squash = Math.cos((lat * Math.PI) / 180) ** 2
      const span = NEARBY_DEGREES / Math.max(Math.sqrt(squash), 0.2)
      const row = nearby.get(lat - NEARBY_DEGREES, lat + NEARBY_DEGREES, lon - span, lon + span, lat, lat, lon, lon, squash) as { name: string; province: string } | undefined
      return row ? `${row.name}, ${row.province}` : null
    },
    search(query, limit = DEFAULT_LIMIT) {
      const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
      if (words.length === 0) return []
      // Every word must appear; the last one may still be being typed.
      const match = words.map((word, index) => `"${word}"${index === words.length - 1 ? '*' : ''}`).join(' AND ')
      return find.all(match, query.trim().toLowerCase(), limit) as unknown as Place[]
    },
    count(country) {
      if (!country) return countOf(total)
      if (!byCountry) return country === 'ca' ? countOf(total) : 0
      return countOf(byCountry, country)
    },
    close: () => db.close(),
  }
}

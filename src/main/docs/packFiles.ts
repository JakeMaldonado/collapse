import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Book, HelperReport } from '../../shared/types'
import { chunkPages } from './chunk'
import type { Embedder } from './embedder'
import { extractDocument, MAX_DOCUMENT_BYTES } from './extract'
import type { DocumentRecord, DocumentStore } from './store'

export const PACK_PREFIX = 'pack:'
export const PACK_REPORT_NAME = 'Pack files'
const DATABASE_TIMEOUT_MS = 30_000
const FILE_TIMEOUT_MS = 10 * 60_000
const MAX_DATABASE_CHARS = 20 * 1024 * 1024
const TEMP_PREFIX = 'lbc-pack-'
const SIMPLE_ESCAPES = new Map([
  ['\\', '\\'],
  ["'", "'"],
  ['"', '"'],
  ['n', '\n'],
  ['t', '\t'],
  ['r', '\r'],
])
const HEX_ESCAPES = new Map([
  ['x', 2],
  ['u', 4],
  ['U', 8],
])
const DATABASE_START = /^\s*var\s+DATABASE\s*=\s*/
const DATABASE_END = /^;?\s*$/

export interface NautilusEntry {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly author: string
  readonly files: readonly string[]
}

export const isPackDocument = (documentId: string): boolean => documentId.startsWith(PACK_PREFIX)
/** The book a pack document came from, from its id `pack:<book>:<entry>[:<n>]`. */
export const packBookId = (documentId: string): string => documentId.slice(PACK_PREFIX.length).split(':')[0] ?? ''
const packDocumentId = (bookId: string, entryId: string, pdfNumber: number | null): string =>
  `${PACK_PREFIX}${bookId}:${entryId}${pdfNumber === null ? '' : `:${pdfNumber}`}`
/** Where kiwix-serve gives one file of a pack, on the library server. */
export const packFileUrl = (baseUrl: string, bookId: string, file: string): string =>
  `${baseUrl}/content/${encodeURIComponent(bookId)}/files/${encodeURIComponent(file)}`

interface Read<T> {
  readonly value: T
  readonly next: number
}
type Value = string | string[]

function skipSpace(text: string, at: number): number {
  let index = at
  while (index < text.length && /\s/.test(text[index]!)) index += 1
  return index
}

/** Moves past a token, which may follow white space; throws when the text there is something else. */
function expectToken(text: string, at: number, token: string): number {
  const start = skipSpace(text, at)
  if (!text.startsWith(token, start)) throw new Error(`expected "${token}" at position ${start}`)
  return start + token.length
}

function readEscape(text: string, at: number): Read<string> {
  const code = text[at] ?? ''
  const simple = SIMPLE_ESCAPES.get(code)
  if (simple !== undefined) return { value: simple, next: at + 1 }
  const digits = HEX_ESCAPES.get(code)
  if (digits === undefined) throw new Error(`unsupported escape at position ${at}`)
  const hex = text.slice(at + 1, at + 1 + digits)
  const point = /^[0-9a-fA-F]+$/.test(hex) && hex.length === digits ? parseInt(hex, 16) : NaN
  if (!(point <= 0x10ffff)) throw new Error(`invalid escape at position ${at}`)
  return { value: String.fromCodePoint(point), next: at + 1 + digits }
}

/** A string in either quote style, with Python's backslash escapes. Nothing in it is ever run. */
function readString(text: string, at: number): Read<string> {
  const quote = text[at]
  if (quote !== "'" && quote !== '"') throw new Error(`expected a string at position ${at}`)
  let value = ''
  let index = at + 1
  while (index < text.length) {
    const char = text[index]!
    if (char === quote) return { value, next: index + 1 }
    if (char === '\\') {
      const escaped = readEscape(text, index + 1)
      value += escaped.value
      index = escaped.next
    } else {
      value += char
      index += 1
    }
  }
  throw new Error('a string is not closed')
}

/** A bracketed list of items, separated by commas; a trailing comma is allowed. */
function readSequence<T>(text: string, at: number, open: string, close: string, readItem: (text: string, at: number) => Read<T>): Read<T[]> {
  const items: T[] = []
  let index = expectToken(text, at, open)
  while (text[skipSpace(text, index)] !== close) {
    const item = readItem(text, skipSpace(text, index))
    items.push(item.value)
    index = skipSpace(text, item.next)
    if (text[index] === ',') index += 1
    else if (text[index] !== close) throw new Error(`expected "," or "${close}" at position ${index}`)
  }
  return { value: items, next: skipSpace(text, index) + 1 }
}

function readValue(text: string, at: number): Read<Value> {
  const start = skipSpace(text, at)
  const char = text[start]
  if (char === "'" || char === '"') return readString(text, start)
  if (char === '[') return readSequence(text, start, '[', ']', readString)
  throw new Error(`unsupported value at position ${start}`)
}

function readPair(text: string, at: number): Read<[string, Value]> {
  const key = readString(text, at)
  const valueAt = expectToken(text, key.next, ':')
  const value = readValue(text, valueAt)
  return { value: [key.value, value.value], next: value.next }
}

function readDict(text: string, at: number): Read<Map<string, Value>> {
  const pairs = readSequence(text, at, '{', '}', readPair)
  return { value: new Map(pairs.value), next: pairs.next }
}

const textOf = (record: ReadonlyMap<string, Value>, key: string): string => {
  const value = record.get(key)
  return typeof value === 'string' ? value : ''
}

function toEntry(record: ReadonlyMap<string, Value>): NautilusEntry {
  const id = record.get('_id')
  if (typeof id !== 'string' || id === '') throw new Error('an entry has no _id')
  const files = record.get('fp')
  return {
    id,
    title: textOf(record, 'ti'),
    description: textOf(record, 'dsc'),
    author: textOf(record, 'aut'),
    files: Array.isArray(files) ? files : [],
  }
}

/** Reads kiwix-serve's `var DATABASE = [...]` file list. It is parsed as data, never evaluated; anything else throws. */
export function parseNautilusDatabase(source: string): NautilusEntry[] {
  if (source.length > MAX_DATABASE_CHARS) throw new Error('the file list is too large')
  const start = DATABASE_START.exec(source)
  if (!start) throw new Error('the file list does not declare DATABASE')
  const records = readSequence(source, start[0].length, '[', ']', readDict)
  if (!DATABASE_END.test(source.slice(skipSpace(source, records.next)))) throw new Error('unexpected text after the file list')
  return records.value.map(toEntry)
}

interface PackJob {
  readonly id: string
  readonly bookId: string
  readonly file: string
  readonly title: string
  readonly topic: string
}

const isPdf = (name: string): boolean => /\.pdf$/i.test(name)
const fileTitle = (file: string): string => path.basename(file, path.extname(file))

/** One PDF of a pack entry. An entry with several PDFs gets a number in its id and the file name in its title. */
function jobsOf(book: Book, entry: NautilusEntry): PackJob[] {
  const pdfs = entry.files.filter(isPdf)
  const several = pdfs.length > 1
  return pdfs.map((file, index) => ({
    id: packDocumentId(book.id, entry.id, several ? index + 1 : null),
    bookId: book.id,
    file,
    title: several ? `${entry.title.trim() || fileTitle(file)}: ${fileTitle(file)}` : entry.title.trim() || fileTitle(file),
    topic: book.topic,
  }))
}

/** The pack's file list; null for a normal pack, which has none; an error for a list that cannot be read. */
async function readFileList(fetchImpl: typeof fetch, baseUrl: string, bookId: string): Promise<NautilusEntry[] | null | Error> {
  try {
    const response = await fetchImpl(`${baseUrl}/content/${encodeURIComponent(bookId)}/database.js`, { signal: AbortSignal.timeout(DATABASE_TIMEOUT_MS), redirect: 'error' })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`the library server answered ${response.status}`)
    return parseNautilusDatabase(await response.text())
  } catch (error) {
    console.error(`The file list of ${bookId} could not be read: ${(error as Error).message}`)
    return error as Error
  }
}

async function listFilePacks(books: readonly Book[], baseUrl: string, fetchImpl: typeof fetch) {
  const candidates = books.filter((book) => book.kind === 'zim' && !book.hasFullText)
  const found = await Promise.all(candidates.map(async (book) => ({ book, entries: await readFileList(fetchImpl, baseUrl, book.id) })))
  return {
    packs: found.flatMap(({ book, entries }) => (Array.isArray(entries) ? [{ book, entries }] : [])),
    unreadable: found.flatMap(({ book, entries }) => (entries instanceof Error ? [{ file: `${book.id}/database.js`, reason: `its file list could not be read: ${entries.message}` }] : [])),
  }
}

async function download(fetchImpl: typeof fetch, url: string, file: string): Promise<void> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(FILE_TIMEOUT_MS), redirect: 'error' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  if (Number(response.headers.get('content-length')) > MAX_DOCUMENT_BYTES) throw new Error('the file is too large to index')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) throw new Error('the file is too large to index')
  await fs.writeFile(file, bytes)
}

async function storePdf(options: PackIndexOptions, job: PackJob, file: string): Promise<void> {
  const extracted = await extractDocument(file, 'pdf')
  const chunks = chunkPages(extracted.pages)
  const vectors = chunks.length > 0 ? await options.embedder(chunks.map((chunk) => chunk.text), 'document') : null
  const record: Omit<DocumentRecord, 'chunkCount'> = {
    id: job.id,
    file: `files/${job.file}`,
    kind: 'pdf',
    topic: job.topic,
    title: job.title,
    pageCount: extracted.pages.length,
    textFound: chunks.length > 0,
    embeddingModel: vectors ? options.embeddingModel : null,
  }
  options.store.put(record, chunks, vectors, extracted.pages)
}

/** Downloads one PDF into a fresh folder, indexes it, and always removes the folder again. */
async function indexJob(options: PackIndexOptions, fetchImpl: typeof fetch, job: PackJob): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX))
  try {
    const file = path.join(dir, 'document.pdf')
    await download(fetchImpl, packFileUrl(options.baseUrl, job.bookId, job.file), file)
    await storePdf(options, job, file)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

export interface PackFailure {
  readonly file: string
  readonly reason: string
}

export interface PackOutcome {
  readonly indexed: readonly string[]
  readonly failed: readonly PackFailure[]
}

export interface PackIndexResult extends PackOutcome {
  readonly skipped: number
}

export interface PackIndexOptions {
  readonly store: DocumentStore
  readonly embedder: Embedder
  readonly embeddingModel: string
  readonly baseUrl: string
  readonly books: readonly Book[]
  readonly fetchImpl?: typeof fetch
  /** Called after each PDF with how many are done, how many there are, and the outcome so far. */
  readonly onProgress?: (done: number, total: number, outcome: PackOutcome) => void
  /** Aborted when the app quits; the run stops before the next PDF. */
  readonly signal?: AbortSignal
}

async function applyJob(options: PackIndexOptions, fetchImpl: typeof fetch, job: PackJob, result: PackIndexResult): Promise<PackIndexResult> {
  if (options.store.get(job.id)) return { ...result, skipped: result.skipped + 1 }
  try {
    await indexJob(options, fetchImpl, job)
    return { ...result, indexed: [...result.indexed, job.id] }
  } catch (error) {
    const reason = (error as Error).message
    console.error(`Pack file ${job.file} was not indexed: ${reason}`)
    return { ...result, failed: [...result.failed, { file: job.file, reason }] }
  }
}

/** Indexes the PDFs of every installed pack that is a collection of files. One PDF failing does not stop the rest. */
export async function indexPackFiles(options: PackIndexOptions): Promise<PackIndexResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  const { packs, unreadable } = await listFilePacks(options.books, options.baseUrl, fetchImpl)
  const jobs = packs.flatMap(({ book, entries }) => entries.flatMap((entry) => jobsOf(book, entry)))
  let result: PackIndexResult = { indexed: [], failed: unreadable, skipped: 0 }
  for (const [index, job] of jobs.entries()) {
    if (options.signal?.aborted) break
    result = await applyJob(options, fetchImpl, job, result)
    options.onProgress?.(index + 1, jobs.length, result)
  }
  return result
}

export interface PackProgress extends PackOutcome {
  readonly done: number
  readonly total: number
}

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

/** What the Content screen shows for pack file indexing. */
export function packIndexReport(progress: PackProgress | null): HelperReport {
  if (!progress || (progress.total === 0 && !progress.failed.length)) return { name: PACK_REPORT_NAME, state: 'idle', detail: 'No pack files to index.' }
  if (progress.done < progress.total) return { name: PACK_REPORT_NAME, state: 'starting', detail: `Indexing pack files: ${progress.done} of ${progress.total}` }
  if (progress.failed.length > 0) {
    const missed = progress.failed.map((failure) => `${failure.file} (${failure.reason})`).join(', ')
    return { name: PACK_REPORT_NAME, state: 'failed', detail: `Indexed ${count(progress.indexed.length, 'PDF')}; could not index ${missed}.` }
  }
  if (progress.indexed.length === 0) return { name: PACK_REPORT_NAME, state: 'healthy', detail: `All ${count(progress.total, 'pack PDF')} are indexed.` }
  const packs = new Set(progress.indexed.map(packBookId)).size
  return { name: PACK_REPORT_NAME, state: 'healthy', detail: `Indexed ${count(progress.indexed.length, 'PDF')} from ${count(packs, 'pack')}.` }
}

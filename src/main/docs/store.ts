import { DatabaseSync } from 'node:sqlite'
import type { SnippetPart } from '../../shared/types'
import type { Chunk } from './chunk'

export interface DocumentRecord {
  readonly id: string
  /** Path relative to the data directory. */
  readonly file: string
  readonly kind: 'pdf' | 'epub' | 'md'
  readonly topic: string
  readonly title: string
  readonly pageCount: number
  readonly chunkCount: number
  /** False for a scanned document with no text layer. */
  readonly textFound: boolean
  /** The model whose vectors are stored, or null when it is indexed by words only. */
  readonly embeddingModel: string | null
}

export interface PageText {
  readonly page: number
  readonly label: string
  readonly text: string
}

export interface DocumentHit {
  readonly document: DocumentRecord
  readonly page: number
  readonly label: string
  readonly text: string
  readonly snippet: readonly SnippetPart[]
}

export interface DocumentStore {
  /**
   * Stores a document. `pages` is the text of each page as extracted; when it is left out the
   * pages are rebuilt from the chunks.
   */
  put(document: Omit<DocumentRecord, 'chunkCount'>, chunks: readonly Chunk[], vectors: readonly Float32Array[] | null, pages?: readonly PageText[]): void
  remove(id: string): void
  list(): DocumentRecord[]
  get(id: string): DocumentRecord | undefined
  /** Text of the pages from `first` to `last`, joined page by page. */
  pages(id: string, first: number, last: number): { page: number; label: string; text: string }[]
  /** Word search and, when a query vector is given, meaning search, fused into one ranking. */
  search(query: string, queryVector: Float32Array | null, options?: { topic?: string; limit?: number }): DocumentHit[]
  /** Chunks that have no vectors, or whose vectors came from a model other than `model`. */
  missingVectors(model?: string): { documentId: string; chunkIds: number[]; texts: string[] }[]
  setVectors(documentId: string, chunkIds: readonly number[], vectors: readonly Float32Array[], model: string): void
  close(): void
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY, file TEXT NOT NULL, kind TEXT NOT NULL, topic TEXT NOT NULL, title TEXT NOT NULL,
    page_count INTEGER NOT NULL, text_found INTEGER NOT NULL, embedding_model TEXT
  );
  CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY, doc_id TEXT NOT NULL, page INTEGER NOT NULL, label TEXT NOT NULL, text TEXT NOT NULL, embedding BLOB
  );
  CREATE INDEX IF NOT EXISTS chunks_by_doc ON chunks (doc_id, page);
  CREATE TABLE IF NOT EXISTS pages (doc_id TEXT NOT NULL, page INTEGER NOT NULL, label TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (doc_id, page));
  CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, tokenize = 'porter unicode61');
`
const CANDIDATES = 30
const RRF_K = 60
const DEFAULT_LIMIT = 8
/**
 * A passage found by meaning alone must be at least this similar to the question. Measured with
 * embeddinggemma: related passages score about 0.37 to 0.55, unrelated ones below 0.30.
 */
export const MIN_SIMILARITY = 0.35
// Private-use characters mark matches in a snippet, so document text can never be mistaken for markup.
const MARK_OPEN = ''
const MARK_CLOSE = ''

const toBlob = (vector: Float32Array): Uint8Array => new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)
const fromBlob = (blob: Uint8Array): Float32Array => new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength))

// Words too common to say anything about what a question is about.
const STOP_WORDS = new Set(
  'a an and are as at be but by can do does for from had has have how if in into is it its me my no not of on or our should so than that the their them then there these they this to up was we were what when where which who why will with would you your'.split(' '),
)

/** Builds an FTS5 query that matches any of the meaningful words, with nothing of the user's text left as syntax. */
export function ftsQuery(text: string): string | null {
  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])]
  const meaningful = words.filter((word) => !STOP_WORDS.has(word))
  // A question made only of common words is still searched, rather than matching nothing.
  const chosen = meaningful.length > 0 ? meaningful : words
  return chosen.length === 0 ? null : chosen.map((word) => `"${word}"`).join(' OR ')
}

export function parseMarked(snippet: string): SnippetPart[] {
  return snippet
    .split(new RegExp(`(${MARK_OPEN}[^${MARK_CLOSE}]*${MARK_CLOSE})`))
    .filter((part) => part !== '')
    .map((part) => (part.startsWith(MARK_OPEN) ? { text: part.slice(1, -1), match: true } : { text: part, match: false }))
}

interface DocumentRow { id: string; file: string; kind: string; topic: string; title: string; page_count: number; text_found: number; embedding_model: string | null; chunk_count: number }
interface ChunkRow { id: number; doc_id: string; page: number; label: string; text: string }

const toRecord = (row: DocumentRow): DocumentRecord => ({
  id: row.id,
  file: row.file,
  kind: row.kind as DocumentRecord['kind'],
  topic: row.topic,
  title: row.title,
  pageCount: row.page_count,
  chunkCount: row.chunk_count,
  textFound: row.text_found === 1,
  embeddingModel: row.embedding_model,
})

export function openDocumentStore(file: string, allowedDocument: (id: string) => boolean = () => true): DocumentStore {
  const db = new DatabaseSync(file)
  db.exec(SCHEMA)
  // Filter before ranking and LIMIT so quarantined PDFs cannot crowd out healthy hits.
  db.function('document_visible', (id) => typeof id === 'string' && allowedDocument(id) ? 1 : 0)
  const SELECT_DOCUMENTS = 'SELECT d.*, (SELECT COUNT(*) FROM chunks c WHERE c.doc_id = d.id) AS chunk_count FROM documents d'
  /** Vectors are read once and kept until something is written. */
  let vectorCache: { id: number; docId: string; vector: Float32Array }[] | null = null

  const transaction = <T>(run: () => T): T => {
    db.exec('BEGIN')
    try {
      const result = run()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const removeRows = (id: string): void => {
    db.prepare('DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_id = ?)').run(id)
    db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(id)
    db.prepare('DELETE FROM pages WHERE doc_id = ?').run(id)
    db.prepare('DELETE FROM documents WHERE id = ?').run(id)
  }

  const list = (): DocumentRecord[] => (db.prepare(`${SELECT_DOCUMENTS} WHERE document_visible(d.id) ORDER BY d.title`).all() as unknown as DocumentRow[]).map(toRecord)
  const get = (id: string): DocumentRecord | undefined => {
    if (!allowedDocument(id)) return undefined
    const row = db.prepare(`${SELECT_DOCUMENTS} WHERE d.id = ?`).get(id) as unknown as DocumentRow | undefined
    return row ? toRecord(row) : undefined
  }

  const vectors = () => {
    vectorCache ??= (db.prepare('SELECT id, doc_id, embedding FROM chunks WHERE embedding IS NOT NULL').all() as unknown as { id: number; doc_id: string; embedding: Uint8Array }[]).map(
      (row) => ({ id: row.id, docId: row.doc_id, vector: fromBlob(row.embedding) }),
    )
    return vectorCache
  }

  return {
    put(document, chunks, chunkVectors, pageTexts) {
      transaction(() => {
        removeRows(document.id)
        db.prepare('INSERT INTO documents (id, file, kind, topic, title, page_count, text_found, embedding_model) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
          document.id, document.file, document.kind, document.topic, document.title, document.pageCount, document.textFound ? 1 : 0, chunkVectors ? document.embeddingModel : null,
        )
        const insertChunk = db.prepare('INSERT INTO chunks (doc_id, page, label, text, embedding) VALUES (?, ?, ?, ?, ?)')
        const insertFts = db.prepare('INSERT INTO chunks_fts (rowid, text) VALUES (?, ?)')
        chunks.forEach((chunk, index) => {
          const vector = chunkVectors?.[index]
          const { lastInsertRowid } = insertChunk.run(document.id, chunk.page, chunk.label, chunk.text, vector ? toBlob(vector) : null)
          insertFts.run(lastInsertRowid, chunk.label ? `${chunk.label}\n${chunk.text}` : chunk.text)
        })
        // Page text is kept as extracted. Rebuilding it from chunks would repeat the overlap between them.
        const insertPage = db.prepare('INSERT OR REPLACE INTO pages (doc_id, page, label, text) VALUES (?, ?, ?, ?)')
        const rebuilt = new Map<number, PageText>()
        for (const chunk of chunks) {
          const existing = rebuilt.get(chunk.page)
          rebuilt.set(chunk.page, { page: chunk.page, label: chunk.label, text: existing ? `${existing.text}\n${chunk.text}` : chunk.text })
        }
        for (const page of pageTexts ?? rebuilt.values()) {
          if (page.text.trim() !== '') insertPage.run(document.id, page.page, page.label, page.text)
        }
      })
      vectorCache = null
    },
    remove(id) {
      transaction(() => removeRows(id))
      vectorCache = null
    },
    list,
    get,
    pages(id, first, last) {
      if (!allowedDocument(id)) return []
      return db.prepare('SELECT page, label, text FROM pages WHERE doc_id = ? AND page BETWEEN ? AND ? ORDER BY page').all(id, first, last) as unknown as PageText[]
    },
    search(query, queryVector, options = {}) {
      const limit = options.limit ?? DEFAULT_LIMIT
      const topic = options.topic?.trim().toLowerCase() || null
      const allowed = topic ? new Set(list().filter((document) => document.topic.toLowerCase() === topic).map((document) => document.id)) : null
      const scores = new Map<number, number>()
      const snippets = new Map<number, string>()
      const credit = (id: number, rank: number): void => void scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank))

      const match = ftsQuery(query)
      if (match) {
        // The topic is applied inside the query, so matches in other topics cannot crowd these out.
        const rows = db
          .prepare(
            `SELECT f.rowid AS id, snippet(chunks_fts, 0, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 28) AS snippet
             FROM chunks_fts f JOIN chunks c ON c.id = f.rowid JOIN documents d ON d.id = c.doc_id
             WHERE chunks_fts MATCH ? AND document_visible(d.id) AND (? IS NULL OR lower(d.topic) = ?) ORDER BY bm25(chunks_fts) LIMIT ?`,
          )
          .all(match, topic, topic, CANDIDATES) as unknown as { id: number; snippet: string }[]
        rows
          .forEach((row, rank) => {
            credit(row.id, rank)
            snippets.set(row.id, row.snippet)
          })
      }
      if (queryVector) {
        vectors()
          .filter((entry) => allowedDocument(entry.docId) && (!allowed || allowed.has(entry.docId)) && entry.vector.length === queryVector.length)
          .map((entry) => ({ id: entry.id, score: entry.vector.reduce((sum, value, index) => sum + value * queryVector[index]!, 0) }))
          .filter((entry) => entry.score >= MIN_SIMILARITY)
          .sort((a, b) => b.score - a.score)
          .slice(0, CANDIDATES)
          .forEach((entry, rank) => credit(entry.id, rank))
      }

      const top = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
      const chunkById = db.prepare('SELECT id, doc_id, page, label, text FROM chunks WHERE id = ?')
      return top.flatMap(([id]): DocumentHit[] => {
        const row = chunkById.get(id) as unknown as ChunkRow | undefined
        const document = row && get(row.doc_id)
        if (!row || !document) return []
        const marked = snippets.get(id)
        return [{ document, page: row.page, label: row.label, text: row.text, snippet: marked ? parseMarked(marked) : [{ text: row.text.slice(0, 220), match: false }] }]
      })
    },
    missingVectors(model) {
      const rows = db
        .prepare('SELECT c.id, c.doc_id, c.text FROM chunks c JOIN documents d ON d.id = c.doc_id WHERE document_visible(d.id) AND (c.embedding IS NULL OR (? IS NOT NULL AND d.embedding_model IS NOT ?)) ORDER BY c.doc_id, c.id')
        .all(model ?? null, model ?? null) as unknown as ChunkRow[]
      const byDocument = new Map<string, { documentId: string; chunkIds: number[]; texts: string[] }>()
      for (const row of rows) {
        const entry = byDocument.get(row.doc_id) ?? { documentId: row.doc_id, chunkIds: [], texts: [] }
        entry.chunkIds.push(row.id)
        entry.texts.push(row.text)
        byDocument.set(row.doc_id, entry)
      }
      return [...byDocument.values()]
    },
    setVectors(documentId, chunkIds, chunkVectors, model) {
      transaction(() => {
        const update = db.prepare('UPDATE chunks SET embedding = ? WHERE id = ?')
        chunkIds.forEach((id, index) => update.run(toBlob(chunkVectors[index]!), id))
        db.prepare('UPDATE documents SET embedding_model = ? WHERE id = ?').run(model, documentId)
      })
      vectorCache = null
    },
    close: () => db.close(),
  }
}

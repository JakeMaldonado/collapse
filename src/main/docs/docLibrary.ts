import type { Book, Citation, SearchGroup } from '../../shared/types'
import type { DocServer } from './docServer'
import { QUERY_TIMEOUT_MS, type Embedder } from './embedder'
import type { DocumentHit, DocumentRecord, DocumentStore } from './store'
import { isBuiltInText } from './textIndex'
import { isPackDocument, packBookId, packFileUrl } from './packFiles'

export const DOC_PREFIX = 'doc:'
export const isDocumentBook = (bookId: string): boolean => bookId.startsWith(DOC_PREFIX)
const HITS_PER_DOCUMENT = 5

// Query vectors are optional. Keep word matches available even if a provider never resolves.
async function queryVectorFor(embedder: Embedder, query: string): Promise<Float32Array | null> {
  const deadline = AbortSignal.timeout(QUERY_TIMEOUT_MS)
  const expired = new Promise<null>((resolve) => deadline.addEventListener('abort', () => resolve(null), { once: true }))
  try {
    const vectors = await Promise.race([embedder([query], 'query'), expired])
    return vectors?.[0] ?? null
  } catch (error) {
    console.warn('Using word search because query embedding failed', error)
    return null
  }
}

/** The documents the user added, presented to the Library the same way as installed packs. */
export interface DocumentLibrary {
  readonly store: DocumentStore
  books(): Book[]
  search(query: string): Promise<SearchGroup[]>
  /** Word and meaning search over added documents. */
  find(query: string, options?: { topic?: string; limit?: number }): Promise<DocumentHit[]>
  /** Where the reader should go for a citation of a document. */
  url(citation: Citation): string | null
  readonly origin: string
}

export const toBook = (document: DocumentRecord): Book => ({
  id: `${DOC_PREFIX}${document.id}`,
  title: document.title,
  summary: isPackDocument(document.id) ? 'PDF in an installed pack' : document.textFound ? `Added ${document.kind.toUpperCase()} document` : 'No text found; this may be a scan',
  language: '',
  articleCount: document.pageCount,
  hasFullText: document.textFound,
  topic: document.topic,
  kind: 'document',
})

export const hitTitle = (hit: Pick<DocumentHit, 'page' | 'label' | 'document'>): string =>
  hit.label ? `${hit.label} (${hit.document.kind === 'pdf' ? 'page' : 'part'} ${hit.page})` : `Page ${hit.page}`

/** `libraryBaseUrl` is where the installed packs are served; PDFs inside a pack are opened there, not from the document server. */
export function createDocumentLibrary(store: DocumentStore, embedder: Embedder, server: DocServer, libraryBaseUrl: () => string | null = () => null): DocumentLibrary {
  const find: DocumentLibrary['find'] = async (query, options = {}) => {
    const trimmed = query.trim()
    if (trimmed === '') return []
    const hasVectors = store.list().some((document) => document.embeddingModel)
    const queryVector = hasVectors ? await queryVectorFor(embedder, trimmed) : null
    return store.search(trimmed, queryVector, options)
  }

  return {
    store,
    find,
    origin: new URL(server.baseUrl).origin,
    // Notes and Field Guide cards have their own screens; they are found by search but not shelved.
    books: () => store.list().filter((document) => !isBuiltInText(document.id) && !isPackDocument(document.id)).map(toBook),
    async search(query) {
      const hits = await find(query, { limit: 20 })
      const groups = new Map<string, SearchGroup>()
      for (const hit of hits) {
        const book = toBook(hit.document)
        const group = groups.get(book.id) ?? { book, hits: [], total: 0, timedOut: false }
        const next = group.hits.length < HITS_PER_DOCUMENT
          ? [...group.hits, { bookId: book.id, title: hitTitle(hit), path: `page/${hit.page}`, snippet: hit.snippet, kind: 'text' as const, page: hit.page }]
          : group.hits
        groups.set(book.id, { ...group, hits: next, total: group.total + 1 })
      }
      return [...groups.values()]
    },
    url(citation) {
      const document = store.get(citation.book.slice(DOC_PREFIX.length))
      if (!document) return null
      const page = citation.page ?? (Number(/^page\/(\d+)$/.exec(citation.path)?.[1]) || undefined)
      if (isPackDocument(document.id)) {
        const base = libraryBaseUrl()
        if (!base) return null
        return `${packFileUrl(base, packBookId(document.id), document.file.replace(/^files\//, ''))}${page ? `#page=${page}` : ''}`
      }
      return document.kind === 'pdf' ? server.fileUrl(document.id, page) : server.textUrl(document.id, page)
    },
  }
}

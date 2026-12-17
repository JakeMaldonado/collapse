import { chunkPages } from './chunk'
import type { Embedder } from './embedder'
import { pagesOfMarkdown } from './extract'
import type { DocumentStore } from './store'

export const NOTE_PREFIX = 'note:'
export const CARD_PREFIX = 'card:'
/** True for an index entry that is a note or a Field Guide card rather than a document the person added. */
export const isBuiltInText = (documentId: string): boolean => documentId.startsWith(NOTE_PREFIX) || documentId.startsWith(CARD_PREFIX)

export interface TextEntry {
  readonly id: string
  /** Where the text lives, for display only. */
  readonly file: string
  readonly topic: string
  readonly markdown: string
}

/**
 * Puts a piece of markdown (a note or a Field Guide card) into the search index, so that the
 * Library search and the assistant find it. Nothing is done when the indexed text is already the same.
 */
export async function indexText(store: DocumentStore, embedder: Embedder, embeddingModel: string, entry: TextEntry): Promise<'indexed' | 'unchanged'> {
  const { title, pages } = pagesOfMarkdown(entry.markdown, entry.id)
  const existing = store.get(entry.id)
  if (existing && existing.title === title && existing.topic === entry.topic) {
    const stored = store.pages(entry.id, 1, Number.MAX_SAFE_INTEGER)
    const same = stored.length === pages.length && stored.every((page, index) => page.text === pages[index]!.text && page.label === pages[index]!.label)
    // Vectors that are missing or came from another model are filled in by the indexer at the next start.
    if (same) return 'unchanged'
  }
  const chunks = chunkPages(pages)
  // Without an embedding model the text is still found by its words; vectors are filled in later.
  const vectors = chunks.length > 0 ? await embedder(chunks.map((chunk) => chunk.text), 'document').catch(() => null) : null
  store.put({ id: entry.id, file: entry.file, kind: 'md', topic: entry.topic, title, pageCount: pages.length, textFound: chunks.length > 0, embeddingModel }, chunks, vectors, pages)
  return 'indexed'
}

/** Brings one kind of entry (notes, or cards) in the index in step with what exists now. */
export async function syncTexts(store: DocumentStore, embedder: Embedder, embeddingModel: string, prefix: string, entries: readonly TextEntry[]): Promise<void> {
  const wanted = new Set(entries.map((entry) => entry.id))
  for (const document of store.list()) if (document.id.startsWith(prefix) && !wanted.has(document.id)) store.remove(document.id)
  for (const entry of entries) await indexText(store, embedder, embeddingModel, entry)
}
